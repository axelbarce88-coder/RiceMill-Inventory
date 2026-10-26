#!/usr/bin/env node
'use strict';

/**
 * Restores a backup created by db-backup.js into the configured database (or --database NAME).
 * DESTRUCTIVE: existing tables in the target are replaced. Stop the application first.
 *
 *   npm run db:restore -- ./backups/ricemill_pro-20261026-020000.sql.gz.enc --yes [--database ricemill_restore_check]
 *
 * The .sha256 file (when present) is checked before anything is changed. After the restore the script reports
 * the number of tables and applied migrations so the result can be compared with the source.
 */
const fs = require('fs');
const zlib = require('zlib');
const { Transform } = require('stream');
const mysql = require('mysql2/promise');
const config = require('../src/config');
const { connectionOptions } = require('../src/database/pool');
const { withOptionFile, run, openBackup, sha256 } = require('./lib/backupTools');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

async function restore(file, { database = config.db.database } = {}) {
  if (!fs.existsSync(file)) throw new Error(`Backup file not found: ${file}`);
  if (!/^[A-Za-z0-9_]{1,64}$/.test(database)) throw new Error('Invalid database name.');
  if (fs.existsSync(`${file}.sha256`)) {
    const expected = fs.readFileSync(`${file}.sha256`, 'utf8').split(/\s+/)[0];
    if ((await sha256(file)) !== expected) throw new Error('Checksum mismatch: the backup file is corrupted or was modified.');
  }
  await withOptionFile(async (cnf) => {
    // Triggers are recreated as the restoring account: DEFINER clauses naming the original account are removed
    // so the restore works under a different MySQL user without SET_ANY_DEFINER privileges.
    let carry = '';
    const stripDefiner = new Transform({
      transform(chunk, enc, cb) {
        const text = carry + chunk.toString('utf8');
        const cut = text.lastIndexOf('\n') + 1;
        carry = text.slice(cut);
        cb(null, text.slice(0, cut).replace(/\/\*!50017 DEFINER=`[^`]*`@`[^`]*`\*\/ ?/g, ''));
      },
      flush(cb) { cb(null, carry.replace(/\/\*!50017 DEFINER=`[^`]*`@`[^`]*`\*\/ ?/g, '')); },
    });
    const input = openBackup(file, config.backup.encryptionKey).pipe(zlib.createGunzip()).pipe(stripDefiner);
    await run(config.backup.mysql, [`--defaults-extra-file=${cnf}`, database], { input });
  });
  const conn = await mysql.createConnection(connectionOptions({ user: config.migrationDb.user, password: config.migrationDb.password, database }));
  try {
    const [[t]] = await conn.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'", [database]);
    const [[m]] = await conn.query('SELECT COUNT(*) AS n FROM schema_migrations');
    return { database, tables: Number(t.n), migrations: Number(m.n) };
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  const file = process.argv[2];
  const database = arg('database') || config.db.database;
  if (!file || file.startsWith('--')) {
    console.error('Usage: npm run db:restore -- <backup-file> --yes [--database NAME]');
    process.exitCode = 1;
  } else if (!process.argv.includes('--yes')) {
    console.error(`This replaces the tables in database "${database}" on ${config.db.host}:${config.db.port}. Stop the application, then re-run with --yes.`);
    process.exitCode = 1;
  } else {
    restore(file, { database })
      .then((r) => console.log(`Restore completed into ${r.database}: ${r.tables} tables, ${r.migrations} migrations recorded. Run "npm run db:grants" if the runtime user is new.`))
      .catch((e) => {
        console.error('Restore FAILED:', e.message);
        process.exitCode = 1;
      });
  }
}

module.exports = { restore };
