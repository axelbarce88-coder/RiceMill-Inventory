'use strict';

/**
 * Per-table least-privilege grants for the runtime DB user (see scripts/sql/least-privilege.sql).
 * MySQL privileges are additive, so grants are issued per table rather than database-wide; that keeps
 * audit_logs and login_attempts append-only for the application account.
 */
const mysql = require('mysql2/promise');
const config = require('../config');

const RESTRICTED = {
  audit_logs: 'SELECT, INSERT',
  login_attempts: 'SELECT, INSERT',
  schema_migrations: 'SELECT',
};

async function grantStatements(conn, database = config.db.database, hosts = ['localhost', '127.0.0.1']) {
  const [tables] = await conn.query(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY table_name",
    [database]
  );
  const statements = [];
  for (const host of hosts) {
    const who = `${mysql.escape(config.db.user)}@${mysql.escape(host)}`;
    for (const { t } of tables) statements.push(`GRANT ${RESTRICTED[t] || 'SELECT, INSERT, UPDATE, DELETE'} ON \`${database}\`.\`${t}\` TO ${who}`);
  }
  return statements;
}

async function applyGrants(conn, database, hosts) {
  const statements = await grantStatements(conn, database, hosts);
  for (const s of statements) await conn.query(s);
  return statements.length;
}

module.exports = { RESTRICTED, grantStatements, applyGrants };
