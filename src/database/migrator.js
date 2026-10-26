'use strict';

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../config');
const { connectionOptions } = require('./pool');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

function listMigrations() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{3}_.+\.js$/.test(f))
    .sort()
    .map((file) => ({ name: file.replace(/\.js$/, ''), module: require(path.join(MIGRATIONS_DIR, file)) }));
}

async function connect(database = config.db.database) {
  const conn = await mysql.createConnection(
    connectionOptions({ user: config.migrationDb.user, password: config.migrationDb.password, database })
  );
  await conn.query("SET time_zone = '+00:00'");
  return conn;
}

async function ensureTable(conn) {
  await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name VARCHAR(120) NOT NULL PRIMARY KEY,
    applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

async function run(conn, step) {
  if (typeof step === 'function') {
    // Data migrations run inside a transaction. (MySQL DDL auto-commits, so DDL arrays cannot.)
    await conn.beginTransaction();
    try {
      await step(conn);
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }
    return;
  }
  for (const sql of step) await conn.query(sql);
}

async function withLock(conn, fn) {
  const [[{ got }]] = await conn.query("SELECT GET_LOCK('ricemill_migrations', 30) AS got");
  if (Number(got) !== 1) throw new Error('Could not acquire migration lock (another migration is running?)');
  try {
    return await fn();
  } finally {
    await conn.query("SELECT RELEASE_LOCK('ricemill_migrations')");
  }
}

async function applied(conn) {
  const [rows] = await conn.query('SELECT name FROM schema_migrations ORDER BY name');
  return new Set(rows.map((r) => r.name));
}

async function up({ database, log = console.log } = {}) {
  const conn = await connect(database);
  try {
    await ensureTable(conn);
    return await withLock(conn, async () => {
      const done = await applied(conn);
      const ran = [];
      for (const m of listMigrations()) {
        if (done.has(m.name)) continue;
        log(`  -> applying ${m.name}`);
        await run(conn, m.module.up);
        await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [m.name]);
        ran.push(m.name);
      }
      return ran;
    });
  } finally {
    await conn.end();
  }
}

async function down({ database, log = console.log } = {}) {
  const conn = await connect(database);
  try {
    await ensureTable(conn);
    return await withLock(conn, async () => {
      const done = await applied(conn);
      const last = listMigrations().filter((m) => done.has(m.name)).pop();
      if (!last) return null;
      log(`  <- rolling back ${last.name}`);
      await run(conn, last.module.down);
      await conn.query('DELETE FROM schema_migrations WHERE name = ?', [last.name]);
      return last.name;
    });
  } finally {
    await conn.end();
  }
}

async function status({ database } = {}) {
  const conn = await connect(database);
  try {
    await ensureTable(conn);
    const done = await applied(conn);
    return listMigrations().map((m) => ({ name: m.name, applied: done.has(m.name) }));
  } finally {
    await conn.end();
  }
}

/** Drops every table in the target database. Refuses to touch anything but the configured test database. */
async function dropAllTables(database) {
  if (database !== config.testDbName) throw new Error(`Refusing to drop tables outside the test database (${config.testDbName})`);
  const conn = await connect(database);
  try {
    const [tables] = await conn.query(
      "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
      [database]
    );
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const { t } of tables) await conn.query(`DROP TABLE IF EXISTS \`${t}\``);
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    await conn.end();
  }
}

module.exports = { up, down, status, dropAllTables, connect };
