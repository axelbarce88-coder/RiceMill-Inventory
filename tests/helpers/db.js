'use strict';

/**
 * Integration-test database helpers. Every integration suite starts from an empty, freshly migrated
 * TEST_DB_NAME database (never the configured application database).
 */
const bcrypt = require('bcrypt');
const config = require('../../src/config');
const db = require('../../src/database/pool');
const migrator = require('../../src/database/migrator');
const { applyGrants } = require('../../src/database/grants');

const PASSWORD = 'Test-password-123';

async function resetDatabase() {
  if (!config.isTest || config.db.database !== config.testDbName) throw new Error('Refusing to reset a non-test database');
  await db.closePool();
  await migrator.dropAllTables(config.db.database);
  await migrator.up({ log: () => {} });
  const conn = await migrator.connect(config.db.database);
  try {
    await applyGrants(conn, config.db.database);
  } catch (e) {
    // Table-level grants survive DROP TABLE; when the owner lacks GRANT OPTION the existing grants are used.
    if (!/GRANT command denied/.test(e.message)) throw e;
  } finally {
    await conn.end();
  }
  require('../../src/services/settingsService').invalidate();
}

/** Creates an active user with the given role codes; returns { id, username, password }. */
async function createUser(username, roleCodes, { password = PASSWORD, mustChange = false } = {}) {
  const hash = await bcrypt.hash(password, 4);
  const r = await db.query('INSERT INTO users (username, full_name, password_hash, must_change_password, password_changed_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())',
    [username, `${username} (test)`, hash, mustChange ? 1 : 0]);
  for (const code of [].concat(roleCodes)) await db.query('INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = ?', [r.insertId, code]);
  return { id: r.insertId, username, password };
}

const ctx = (user) => ({ userId: user.id, username: user.username, requestId: 'test', ip: '127.0.0.1' });

async function setSetting(key, value) {
  await db.query('UPDATE system_settings SET setting_value = ? WHERE setting_key = ?', [String(value), key]);
  require('../../src/services/settingsService').invalidate();
}

module.exports = { resetDatabase, createUser, ctx, setSetting, PASSWORD, db };
