'use strict';

const { resetDatabase, createUser, setSetting, db } = require('../helpers/db');
const { makeApp, login, tokenFrom, request } = require('../helpers/http');

let app;
let admin;

beforeAll(async () => {
  await resetDatabase();
  app = makeApp();
  admin = await createUser('admin.auth', 'SUPER_ADMIN');
});
afterAll(() => db.closePool());

describe('authentication', () => {
  test('unauthenticated pages redirect to login and JSON endpoints return 401', async () => {
    const page = await request(app).get('/inventory');
    expect(page.status).toBe(302);
    expect(page.headers.location).toBe('/login');
    const api = await request(app).get('/api/batches?product_id=1&warehouse_id=1').set('Accept', 'application/json');
    expect(api.status).toBe(401);
  });

  test('valid credentials sign in, record the login and regenerate the session id', async () => {
    const agent = request.agent(app);
    const page = await agent.get('/login');
    const before = page.headers['set-cookie'][0].split(';')[0];
    const res = await agent.post('/login').type('form').send({ _csrf: tokenFrom(page.text), username: admin.username, password: admin.password });
    expect(res.status).toBe(303);
    const after = res.headers['set-cookie'][0].split(';')[0];
    expect(after).not.toBe(before);
    expect(res.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(res.headers['set-cookie'][0]).toMatch(/SameSite=Lax/i);
    const [row] = await db.query("SELECT COUNT(*) AS n FROM login_attempts WHERE user_id = ? AND success = 1", [admin.id]);
    expect(Number(row.n)).toBe(1);
    const [u] = await db.query('SELECT last_login_at FROM users WHERE id = ?', [admin.id]);
    expect(u.last_login_at).not.toBeNull();
  });

  test('wrong password and unknown user get the same generic error', async () => {
    const agent = request.agent(app);
    const t = tokenFrom((await agent.get('/login')).text);
    const a = await agent.post('/login').type('form').send({ _csrf: t, username: admin.username, password: 'wrong-password-1' });
    const t2 = tokenFrom((await agent.get('/login')).text);
    const b = await agent.post('/login').type('form').send({ _csrf: t2, username: 'nobody-here', password: 'wrong-password-1' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    const msg = (html) => /role="alert"[^>]*>[\s\S]*?<span>([^<]+)<\/span>/.exec(html)[1];
    expect(msg(a.text)).toBe(msg(b.text));
    const [f] = await db.query('SELECT COUNT(*) AS n FROM login_attempts WHERE success = 0');
    expect(Number(f.n)).toBe(2);
  });

  test('account is temporarily locked after the configured number of failures', async () => {
    await setSetting('security.max_failed_logins', 3);
    const victim = await createUser('locked.user', 'CASHIER');
    const agent = request.agent(app);
    for (let i = 0; i < 3; i += 1) {
      const t = tokenFrom((await agent.get('/login')).text);
      await agent.post('/login').type('form').send({ _csrf: t, username: victim.username, password: 'bad-password-1' });
    }
    const t = tokenFrom((await agent.get('/login')).text);
    const res = await agent.post('/login').type('form').send({ _csrf: t, username: victim.username, password: victim.password });
    expect(res.status).toBe(401);
    const [u] = await db.query('SELECT locked_until FROM users WHERE id = ?', [victim.id]);
    expect(u.locked_until).not.toBeNull();
  });

  test('deactivated accounts cannot sign in and existing sessions end immediately', async () => {
    const user = await createUser('deact.user', 'CASHIER');
    const agent = await login(app, user);
    expect((await agent.get('/sales')).status).toBe(200);
    await db.query('UPDATE users SET is_active = 0 WHERE id = ?', [user.id]);
    const res = await agent.get('/sales');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/login?expired=1');
    await expect(login(app, user)).rejects.toThrow(/login failed/);
  });

  test('changing the password invalidates other sessions', async () => {
    const user = await createUser('pw.user', 'CASHIER');
    const a = await login(app, user);
    const b = await login(app, user);
    const t = await a.csrf('/account/password');
    const res = await a.post('/account/password').type('form').send({ _csrf: t, current_password: user.password, password: 'New-password-456', password_confirm: 'New-password-456' });
    expect([302, 303]).toContain(res.status);
    expect((await b.get('/sales')).status).toBe(302);
    expect((await a.get('/sales')).status).toBe(200);
  });

  test('users flagged by an administrator reset must change their password first', async () => {
    const user = await createUser('must.change', 'CASHIER', { mustChange: true });
    const agent = await login(app, user);
    const res = await agent.get('/sales');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/account/password');
  });

  test('idle sessions expire after the configured timeout', async () => {
    await setSetting('security.session_timeout_minutes', 1);
    const user = await createUser('idle.user', 'CASHIER');
    const agent = await login(app, user);
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 2 * 60 * 1000;
      const res = await agent.get('/sales');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/login?expired=1');
    } finally {
      Date.now = realNow;
      await setSetting('security.session_timeout_minutes', 30);
    }
  });

  test('logout destroys the session and is audited', async () => {
    const agent = await login(app, admin);
    const t = await agent.csrf();
    const res = await agent.post('/logout').type('form').send({ _csrf: t });
    expect(res.status).toBe(303);
    expect((await agent.get('/')).status).toBe(302);
    const [a] = await db.query("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'auth.logout' AND user_id = ?", [admin.id]);
    expect(Number(a.n)).toBe(1);
  });
});
