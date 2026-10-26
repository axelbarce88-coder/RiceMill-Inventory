'use strict';

const { resetDatabase, createUser, db } = require('../helpers/db');
const { makeApp, login } = require('../helpers/http');
const { loadDemo } = require('../../src/database/seeds/demo');
const { REPORTS } = require('../../src/modules/reports/definitions');
const { NAV } = require('../../src/config/navigation');

let app;
const agents = {};

beforeAll(async () => {
  await resetDatabase();
  await loadDemo();
  app = makeApp();
  for (const role of ['SUPER_ADMIN', 'CASHIER', 'INVENTORY_OFFICER', 'ACCOUNTANT', 'AUDITOR', 'PRODUCTION_OPERATOR']) {
    agents[role] = await login(app, await createUser(`t.${role.toLowerCase()}`, role));
  }
});
afterAll(() => db.closePool());

async function firstId(table) {
  const [r] = await db.query(`SELECT MIN(id) AS id FROM ${table}`);
  return r.id;
}

describe('every page renders for an administrator with demo data', () => {
  test('navigation, list, detail, print and report pages return 200', async () => {
    const urls = ['/', '/?range=today', '/?range=year', '/?range=custom&from=2026-01-01&to=2026-12-31', '/search?q=demo', '/search?q=SO', '/notifications', '/reports',
      '/account', '/account/password', '/expenses/new', '/purchasing/new', '/receiving/new', '/production/new', '/sales/new', '/sales/quick', '/payments/receive',
      '/payments/disburse', '/payments/refund', '/finance/payables/new', '/inventory/adjustments/new', '/inventory/transfers/new', '/inventory/products/new',
      '/suppliers/new', '/customers/new', '/users/new', '/finance/receivables?as_of=2026-12-31'];
    for (const item of NAV) for (const h of item.children ? item.children.map((c) => c.href) : [item.href]) urls.push(h);
    for (const r of REPORTS) urls.push(`/reports/${r.key}`, `/reports/${r.key}?range=year`);
    const detail = {
      purchase_orders: ['/purchasing/:id', '/purchasing/:id/print', '/purchasing/:id/edit'], goods_receipts: ['/receiving/:id', '/receiving/:id/print'],
      production_batches: ['/production/:id', '/production/:id/print'], sales_orders: ['/sales/:id', '/sales/:id/print'], invoices: ['/sales/invoices/:id'],
      deliveries: ['/sales/deliveries/:id'], sales_returns: ['/sales/returns/:id'], payments: ['/payments/:id'], expenses: ['/expenses/:id', '/expenses/:id/edit'],
      supplier_bills: ['/finance/payables/:id'], products: ['/inventory/products/:id', '/inventory/products/:id/edit'], inventory_batches: ['/inventory/batches/:id'],
      customers: ['/customers/:id', '/customers/:id/statement', '/customers/:id/edit'], suppliers: ['/suppliers/:id', '/suppliers/:id/statement'],
      users: ['/users/:id'], audit_logs: ['/audit/:id'], stock_adjustments: [],
    };
    for (const [table, paths] of Object.entries(detail)) {
      const id = await firstId(table);
      for (const p of paths) urls.push(p.replace(':id', id));
    }
    const failures = [];
    for (const url of urls) {
      const res = await agents.SUPER_ADMIN.get(url);
      if (res.status !== 200) failures.push(`${url} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  test('report exports produce CSV, Excel and PDF files and are audited', async () => {
    const a = agents.SUPER_ADMIN;
    const csv = await a.get('/reports/sales?range=year&format=csv');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('Invoice');
    const xlsx = await a.get('/reports/inventory-valuation?format=xlsx').buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(xlsx.status).toBe(200);
    expect(xlsx.body.slice(0, 2).toString()).toBe('PK');
    const pdf = await a.get('/reports/profitability?range=year&format=pdf').buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.body.slice(0, 5).toString()).toBe('%PDF-');
    const [n] = await db.query("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'report.exported'");
    expect(Number(n.n)).toBe(3);
  });

  test('dashboard chart API returns series for the selected range', async () => {
    const res = await agents.SUPER_ADMIN.get('/api/dashboard/charts?range=month').set('Accept', 'application/json');
    expect(res.status).toBe(200);
    expect(res.body.labels.length).toBeGreaterThan(0);
    expect(res.body.datasets.sales.length).toBe(res.body.labels.length);
  });

  test('notification feed, open and dismiss (event alerts only)', async () => {
    const notifications = require('../../src/services/notificationService');
    await notifications.raise(null, { type: 'SECURITY', severity: 'CRITICAL', permission: 'users.manage', dedupeKey: 'test:security', title: 'Test lockout', message: 'Account locked (test)' });
    const sec = await db.queryOne("SELECT id FROM notifications WHERE dedupe_key = 'test:security'");
    const condition = await db.queryOne("SELECT id FROM notifications WHERE type <> 'SECURITY' AND resolved_at IS NULL LIMIT 1");
    const a = agents.SUPER_ADMIN;
    const feed = await a.get('/notifications/feed').set('Accept', 'application/json');
    expect(feed.body.items.some((n) => n.id === sec.id)).toBe(true);
    const open = await a.get(`/notifications/${condition.id}/open`);
    expect(open.status).toBe(303);
    expect(open.headers.location).toMatch(/^\/(?!\/)/);
    const t = await a.csrf('/notifications');
    expect((await a.post(`/notifications/${condition.id}/dismiss`).type('form').send({ _csrf: t })).status).toBe(404);
    expect((await agents.CASHIER.post(`/notifications/${sec.id}/dismiss`).type('form').send({ _csrf: await agents.CASHIER.csrf() })).status).toBe(404);
    expect((await a.post(`/notifications/${sec.id}/dismiss`).type('form').send({ _csrf: t })).status).toBe(303);
    expect((await db.queryOne('SELECT resolved_at FROM notifications WHERE id = ?', [sec.id])).resolved_at).not.toBeNull();
  });
});

describe('role-based access control is enforced on the server', () => {
  const forbidden = async (agent, url) => (await agent.get(url)).status;

  test('cashier cannot reach settings, users, audit, financial reports or purchasing', async () => {
    for (const url of ['/settings', '/users', '/audit', '/reports/profitability', '/reports/ar-aging', '/purchasing', '/expenses']) {
      expect([url, await forbidden(agents.CASHIER, url)]).toEqual([url, 403]);
    }
    expect((await agents.CASHIER.get('/sales')).status).toBe(200);
  });

  test('cashier cannot change system settings even with a valid CSRF token', async () => {
    const t = await agents.CASHIER.csrf();
    const res = await agents.CASHIER.post('/settings/company').type('form').send({ _csrf: t, 'company.name': 'Hacked' });
    expect(res.status).toBe(403);
    const [s] = await db.query("SELECT setting_value FROM system_settings WHERE setting_key = 'company.name'");
    expect(s.setting_value).not.toBe('Hacked');
  });

  test('inventory officer can adjust stock but cannot manage users or permissions', async () => {
    expect((await agents.INVENTORY_OFFICER.get('/inventory/adjustments/new')).status).toBe(200);
    expect((await agents.INVENTORY_OFFICER.get('/users')).status).toBe(403);
    expect((await agents.INVENTORY_OFFICER.get('/users/roles')).status).toBe(403);
  });

  test('accountant sees financial reports; auditor is read-only', async () => {
    expect((await agents.ACCOUNTANT.get('/reports/profitability')).status).toBe(200);
    expect((await agents.AUDITOR.get('/reports/user-activity')).status).toBe(200);
    expect((await agents.AUDITOR.get('/audit')).status).toBe(200);
    for (const url of ['/inventory/adjustments/new', '/sales/new', '/payments/receive', '/expenses/new', '/purchasing/new']) {
      expect([url, (await agents.AUDITOR.get(url)).status]).toEqual([url, 403]);
    }
    const t = await agents.AUDITOR.csrf();
    const so = await firstId('sales_orders');
    expect((await agents.AUDITOR.post(`/sales/${so}/cancel`).type('form').send({ _csrf: t, reason: 'auditor attempt' })).status).toBe(403);
  });

  test('exports require the export permission', async () => {
    expect((await agents.PRODUCTION_OPERATOR.get('/reports')).status).toBe(403);
    expect((await agents.CASHIER.get('/reports/sales?format=csv')).status).toBe(403);
  });

  test('search only returns sections the user may view', async () => {
    const res = await agents.PRODUCTION_OPERATOR.get('/search?q=demo');
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('Customers</h2>');
    expect(res.text).not.toContain('Payments</h2>');
  });

  test('per-user DENY override removes a role permission immediately', async () => {
    const user = await createUser('t.cashier.denied', 'CASHIER');
    const agent = await login(app, user);
    expect((await agent.get('/sales/new')).status).toBe(200);
    await db.query("INSERT INTO user_permissions (user_id, permission_id, effect) SELECT ?, id, 'DENY' FROM permissions WHERE code = 'sales.create'", [user.id]);
    expect((await agent.get('/sales/new')).status).toBe(403);
  });
});
