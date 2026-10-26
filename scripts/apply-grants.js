#!/usr/bin/env node
'use strict';

// Applies per-table least-privilege grants for the runtime DB user. See scripts/sql/least-privilege.sql.
const config = require('../src/config');
const { connect } = require('../src/database/migrator');
const { grantStatements } = require('../src/database/grants');

(async () => {
  const print = process.argv.includes('--print');
  const hosts = (process.env.DB_APP_HOSTS || 'localhost,127.0.0.1').split(',').map((h) => h.trim());
  const db = config.db.database;
  const conn = await connect(db);
  try {
    const statements = await grantStatements(conn, db, hosts);
    if (print) {
      console.log(statements.map((s) => `${s};`).join('\n'));
      return;
    }
    for (const s of statements) await conn.query(s);
    console.log(`Applied ${statements.length} grants for ${config.db.user} on ${db} (hosts: ${hosts.join(', ')}).`);
  } finally {
    await conn.end();
  }
})().catch((e) => {
  console.error('Grant failed:', e.message);
  process.exitCode = 1;
});
