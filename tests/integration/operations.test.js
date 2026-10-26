'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { resetDatabase, createUser, ctx, db } = require('../helpers/db');
const { loadDemo } = require('../../src/database/seeds/demo');
const migrator = require('../../src/database/migrator');
const config = require('../../src/config');
const notifications = require('../../src/services/notificationService');
const stock = require('../../src/modules/inventory/stockService');
const { today } = require('../../src/utils/dates');

const ROOT = path.resolve(__dirname, '../..');
const node = (args, env = {}) => spawnSync(process.execPath, args, { cwd: ROOT, env: { ...process.env, NODE_ENV: 'test', ...env }, encoding: 'utf8', timeout: 120000 });

let demo;
beforeAll(async () => {
  await resetDatabase();
  demo = await loadDemo();
});
afterAll(() => db.closePool());

const snapshot = async () => db.queryOne(`SELECT (SELECT COUNT(*) FROM inventory_movements) AS movements, (SELECT COUNT(*) FROM audit_logs) AS audits,
  (SELECT COALESCE(SUM(quantity), 0) FROM inventory_balances) AS stock, (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'POSTED') AS paid,
  (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM schema_migrations) AS migrations`);

describe('backup and restore', () => {
  test('an encrypted backup restores to an identical database', async () => {
    const { backup } = require('../../scripts/db-backup');
    const { restore } = require('../../scripts/db-restore');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rmp-backup-test-'));
    try {
      const before = await snapshot();
      const b = await backup({ outDir: dir, keep: 2 });
      expect(fs.existsSync(b.file)).toBe(true);
      expect(fs.existsSync(`${b.file}.sha256`)).toBe(true);
      expect(b.encrypted).toBe(Boolean(config.backup.encryptionKey));
      const raw = fs.readFileSync(b.file);
      expect(raw.includes(Buffer.from('INSERT INTO'))).toBe(false);

      await db.closePool();
      await migrator.dropAllTables(config.db.database);
      expect(Number((await db.queryOne("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE()")).n)).toBe(0);

      const r = await restore(b.file, { database: config.db.database });
      expect(r.migrations).toBe(Number(before.migrations));
      await db.closePool();
      expect(await snapshot()).toEqual(before);
      // The append-only triggers are part of the backup.
      await expect(require('../../src/database/migrator').connect().then(async (c) => {
        try { await c.query('DELETE FROM audit_logs WHERE id = 1'); } finally { await c.end(); }
      })).rejects.toThrow(/append-only/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a tampered backup is refused before anything is changed', async () => {
    const { backup } = require('../../scripts/db-backup');
    const { restore } = require('../../scripts/db-restore');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rmp-backup-test-'));
    try {
      const b = await backup({ outDir: dir });
      const buf = fs.readFileSync(b.file);
      buf[buf.length - 40] ^= 0xff;
      fs.writeFileSync(b.file, buf);
      await expect(restore(b.file)).rejects.toThrow(/Checksum mismatch/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('startup and setup commands', () => {
  test('the server refuses to start when MySQL is unreachable', () => {
    const r = node(['src/server.js'], { NODE_ENV: 'development', DB_PORT: '1', PORT: '39999', LOG_LEVEL: 'fatal' });
    expect(r.status).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toMatch(/Cannot connect to MySQL/);
  });

  test('create-admin works once and is then disabled', () => {
    const first = node(['scripts/create-admin.js', '--username', 'owner.admin', '--name', 'First Admin'], { ADMIN_PASSWORD: 'Strong-admin-123' });
    expect(first.status).toBe(0);
    const second = node(['scripts/create-admin.js', '--username', 'second.admin', '--name', 'Second'], { ADMIN_PASSWORD: 'Strong-admin-123' });
    expect(second.status).toBe(1);
    expect(second.stderr).toMatch(/already exists/);
  });

  test('weak administrator passwords are rejected', async () => {
    await db.query("DELETE ur FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'SUPER_ADMIN'");
    const r = node(['scripts/create-admin.js', '--username', 'weak.admin', '--name', 'Weak'], { ADMIN_PASSWORD: 'password' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/at least 10 characters/);
  });

  test('demo seeding refuses a database that already has data', () => {
    const r = node(['scripts/seed.js']);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/already contains/);
  });
});

describe('notifications', () => {
  test('an open condition is raised once and resolved when it clears', async () => {
    const clerk = await createUser('ops.clerk', 'INVENTORY_OFFICER');
    await db.query('UPDATE products SET reorder_level = 999999 WHERE id = ?', [demo.p.sacks]);
    await notifications.scanLowStock();
    await notifications.scanLowStock();
    const key = `low_stock:${demo.p.sacks}`;
    expect(Number((await db.queryOne('SELECT COUNT(*) AS n FROM notifications WHERE dedupe_key = ? AND resolved_at IS NULL', [key])).n)).toBe(1);
    const visible = await notifications.forUser({ id: clerk.id, permissions: new Set(['inventory.view']) });
    expect(visible.some((n) => n.dedupe_key === key)).toBe(true);
    const hidden = await notifications.forUser({ id: clerk.id, permissions: new Set(['sales.view']) });
    expect(hidden.some((n) => n.dedupe_key === key)).toBe(false);
    await db.query('UPDATE products SET reorder_level = 0 WHERE id = ?', [demo.p.sacks]);
    await notifications.scanLowStock();
    expect(Number((await db.queryOne('SELECT COUNT(*) AS n FROM notifications WHERE dedupe_key = ? AND resolved_at IS NULL', [key])).n)).toBe(0);
    await stock.createAdjustment(ctx(clerk), { adjustment_date: today(), warehouse_id: demo.m.wh.supplies, product_id: demo.p.sacks, direction: 'IN', uom_code: 'PCS', quantity: '1',
      reason_code: 'FOUND', reason: 'Notification test' });
  });
});
