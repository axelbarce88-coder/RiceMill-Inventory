#!/usr/bin/env node
'use strict';

const migrator = require('../src/database/migrator');
const config = require('../src/config');

(async () => {
  const cmd = process.argv[2] || 'up';
  console.log(`Database: ${config.db.database} @ ${config.db.host}:${config.db.port} (user ${config.migrationDb.user})`);
  if (cmd === 'up') {
    const ran = await migrator.up();
    console.log(ran.length ? `Applied ${ran.length} migration(s).` : 'Database is up to date.');
  } else if (cmd === 'down') {
    const name = await migrator.down();
    console.log(name ? `Rolled back ${name}.` : 'Nothing to roll back.');
  } else if (cmd === 'status') {
    for (const m of await migrator.status()) console.log(`  [${m.applied ? 'x' : ' '}] ${m.name}`);
  } else {
    console.error('Usage: node scripts/migrate.js up|down|status');
    process.exitCode = 1;
  }
})().catch((e) => {
  console.error('Migration failed:', e.message);
  process.exitCode = 1;
});
