'use strict';

const { resetDatabase, createUser, ctx, db } = require('../helpers/db');
const { makeApp, login, tokenFrom, request } = require('../helpers/http');
const expenses = require('../../src/modules/expenses/expenseService');
const { today } = require('../../src/utils/dates');

let app;
let admin;
let agent;

beforeAll(async () => {
  await resetDatabase();
  app = makeApp();
  admin = await createUser('sec.admin', 'SUPER_ADMIN');
  agent = await login(app, admin);
});
afterAll(() => db.closePool());

describe('CSRF protection', () => {
  test('state-changing requests without a valid token are rejected', async () => {
    const noToken = await agent.post('/customers').type('form').send({ code: 'CSRF-1', name: 'No token', customer_type: 'RETAIL', payment_terms_days: '0', status: 'ACTIVE' });
    expect(noToken.status).toBe(403);
    const badToken = await agent.post('/customers').type('form').send({ _csrf: 'forged', code: 'CSRF-2', name: 'Bad token', customer_type: 'RETAIL', payment_terms_days: '0', status: 'ACTIVE' });
    expect(badToken.status).toBe(403);
    const [r] = await db.query("SELECT COUNT(*) AS n FROM customers WHERE code LIKE 'CSRF-%'");
    expect(Number(r.n)).toBe(0);
  });

  test('a token from another session is not accepted', async () => {
    const other = await login(app, await createUser('sec.other', 'CASHIER'));
    const foreign = await other.csrf();
    const res = await agent.post('/logout').type('form').send({ _csrf: foreign });
    expect(res.status).toBe(403);
  });

  test('the login form itself requires the token', async () => {
    const res = await request(app).post('/login').type('form').send({ username: admin.username, password: admin.password });
    expect(res.status).toBe(403);
  });
});

describe('injection and output encoding', () => {
  test('SQL injection payloads in search, filters and sort parameters are treated as data', async () => {
    const payloads = ["' OR '1'='1", "1; DROP TABLE users; --", "x' UNION SELECT password_hash FROM users -- ", '%_%'];
    for (const p of payloads) {
      const s = await agent.get(`/search?q=${encodeURIComponent(p)}`);
      expect(s.status).toBe(200);
      expect(s.text).not.toMatch(/\$2[aby]\$/);
      expect((await agent.get(`/customers?q=${encodeURIComponent(p)}&sort=${encodeURIComponent(p)}&dir=${encodeURIComponent(p)}`)).status).toBe(200);
      expect((await agent.get(`/reports/sales?customer_id=${encodeURIComponent(p)}&status=${encodeURIComponent(p)}`)).status).toBe(200);
    }
    const [u] = await db.query('SELECT COUNT(*) AS n FROM users');
    expect(Number(u.n)).toBeGreaterThan(0);
  });

  test('user-supplied text is HTML-escaped when rendered', async () => {
    const t = await agent.csrf('/customers/new');
    const res = await agent.post('/customers').type('form').send({ _csrf: t, code: 'XSS-1', name: '<script>alert(1)</script>', customer_type: 'RETAIL', payment_terms_days: '0', status: 'ACTIVE',
      address: '"><img src=x onerror=alert(1)>' });
    expect(res.status).toBe(303);
    const page = await agent.get(res.headers.location);
    expect(page.text).not.toContain('<script>alert(1)</script>');
    expect(page.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page.text).not.toContain('<img src=x onerror');
  });

  test('unknown form fields are ignored (mass assignment)', async () => {
    const t = await agent.csrf('/customers/new');
    await agent.post('/customers').type('form').send({ _csrf: t, code: 'MASS-1', name: 'Mass assign', customer_type: 'RETAIL', payment_terms_days: '0', status: 'ACTIVE',
      credit_balance: '999999', id: '1', archived_at: '2020-01-01' });
    const c = await db.queryOne("SELECT credit_balance, archived_at FROM customers WHERE code = 'MASS-1'");
    expect(c.credit_balance).toBe('0.00');
    expect(c.archived_at).toBeNull();
  });
});

describe('HTTP hardening', () => {
  test('security headers and a restrictive CSP are sent', async () => {
    const res = await request(app).get('/login');
    expect(res.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(res.headers['content-security-policy']).toMatch(/script-src 'self'/);
    expect(res.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect((await agent.get('/')).headers['cache-control']).toBe('no-store');
  });

  test('secrets, uploads, backups and logs are not reachable over HTTP', async () => {
    for (const p of ['/.env', '/public/../.env', '/public/.env', '/storage/uploads/', '/backups/', '/logs/', '/package.json', '/public/%2e%2e/.env', '/src/config/index.js']) {
      const res = await request(app).get(p);
      expect([p, res.status === 200 && /SESSION_SECRET|DB_PASSWORD/.test(res.text)]).toEqual([p, false]);
      expect([p, [301, 302, 400, 403, 404].includes(res.status)]).toEqual([p, true]);
    }
  });

  test('errors never expose stack traces or SQL details', async () => {
    const res = await agent.get('/sales/99999999');
    expect(res.status).toBe(404);
    expect(res.text).not.toMatch(/at .*\.js:\d+|SELECT |ER_/);
    const big = await agent.post('/customers').set('Content-Type', 'application/x-www-form-urlencoded').send(`_csrf=x&name=${'a'.repeat(300 * 1024)}`);
    expect(big.status).toBe(413);
  });

  test('path traversal on attachment ids is rejected', async () => {
    for (const p of ['/attachments/..%2f..%2f.env', '/attachments/1%00', '/attachments/-1', '/attachments/abc']) {
      expect((await agent.get(p)).status).toBe(404);
    }
  });
});

describe('file uploads', () => {
  let expenseId;
  beforeAll(async () => {
    const cat = await db.queryOne("SELECT id FROM expense_categories WHERE code = 'OFFICE'");
    expenseId = await expenses.create(ctx(admin), { expense_date: today(), category_id: cat.id, description: 'Upload test voucher', payee: 'Store', amount: '100', payment_method: 'CASH' });
  });
  const upload = async (name, type, content) => {
    const t = await agent.csrf(`/expenses/${expenseId}`);
    return agent.post(`/expenses/${expenseId}/attachments?_csrf=${encodeURIComponent(t)}`).attach('attachment', Buffer.from(content), { filename: name, contentType: type });
  };

  test('a real PDF is accepted, stored privately and served only to authorised users', async () => {
    const res = await upload('receipt.pdf', 'application/pdf', '%PDF-1.4\n%test\n');
    expect(res.status).toBe(303);
    const a = await db.queryOne('SELECT * FROM attachments WHERE entity_type = ? AND entity_id = ?', ['expense', expenseId]);
    expect(a.stored_name).toMatch(/^[a-f0-9]{32}\.pdf$/);
    const dl = await agent.get(`/attachments/${a.id}`);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toMatch(/^attachment/);
    const op = await login(app, await createUser('sec.operator', 'PRODUCTION_OPERATOR'));
    expect((await op.get(`/attachments/${a.id}`)).status).toBe(403);
  });

  test.each([
    ['script disguised as PDF', 'invoice.pdf', 'application/pdf', '<script>alert(1)</script>'],
    ['executable', 'setup.exe', 'application/octet-stream', 'MZ\x90\x00'],
    ['HTML', 'page.html', 'text/html', '<html></html>'],
    ['extension/MIME mismatch', 'photo.png', 'application/pdf', '%PDF-1.4'],
    ['SVG image', 'logo.svg', 'image/svg+xml', '<svg onload="alert(1)"/>'],
  ])('rejects %s', async (label, name, type, content) => {
    const before = Number((await db.queryOne('SELECT COUNT(*) AS n FROM attachments')).n);
    const res = await upload(name, type, content);
    expect(res.status).toBe(422);
    expect(Number((await db.queryOne('SELECT COUNT(*) AS n FROM attachments')).n)).toBe(before);
  });

  test('files above the size limit are rejected', async () => {
    const res = await upload('big.pdf', 'application/pdf', `%PDF-${'x'.repeat(6 * 1024 * 1024)}`);
    expect(res.status).toBe(422);
  });
});

describe('rate limiting', () => {
  test('repeated login attempts from one client are throttled', async () => {
    jest.resetModules();
    process.env.RATE_LIMIT_IN_TESTS = '1';
    try {
      const { makeApp: fresh } = require('../helpers/http');
      const limited = fresh();
      const a = request.agent(limited);
      let last;
      for (let i = 0; i < 22; i += 1) {
        const t = tokenFrom((await a.get('/login')).text);
        last = await a.post('/login').type('form').send({ _csrf: t, username: 'nobody', password: 'wrong-password-1' });
      }
      expect(last.status).toBe(429);
    } finally {
      delete process.env.RATE_LIMIT_IN_TESTS;
      await require('../../src/database/pool').closePool();
    }
  });
});
