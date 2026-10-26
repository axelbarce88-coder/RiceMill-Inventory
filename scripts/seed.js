#!/usr/bin/env node
'use strict';

/**
 * Loads the DEMO data set (src/database/seeds/demo.js) for evaluation and training databases.
 *
 *   npm run seed                          # refuses on a database that already has products or transactions
 *   npm run seed -- --allow-production    # required when NODE_ENV=production
 *
 * Demo user accounts (one per role) share a random password printed once (or SEED_DEMO_PASSWORD); each must
 * change it at first sign-in.
 */
const config = require('../src/config');
const db = require('../src/database/pool');
const { loadDemo } = require('../src/database/seeds/demo');

(async () => {
  if (config.isProduction && !process.argv.includes('--allow-production')) throw new Error('Refusing to load demo data with NODE_ENV=production (pass --allow-production to override).');
  const [{ n }] = await db.query('SELECT (SELECT COUNT(*) FROM goods_receipts) + (SELECT COUNT(*) FROM sales_orders) + (SELECT COUNT(*) FROM products) AS n');
  if (Number(n) > 0) throw new Error('This database already contains products or transactions. Demo data is only loaded into an empty database.');

  console.log(`Loading DEMO data into ${config.db.database}…`);
  const { users, password } = await loadDemo();
  console.log('\nDemo data loaded. Demo accounts (all must change password at first sign-in):');
  for (const r of Object.values(users)) console.log(`  ${r.username}`);
  console.log(`Temporary password for all demo accounts: ${password}`);
  console.log('Create your own administrator with "npm run setup:admin" if you have not already.');
})()
  .catch((e) => {
    console.error('Seed failed:', e.fieldErrors ? JSON.stringify(e.fieldErrors) : e.message);
    process.exitCode = 1;
  })
  .finally(() => db.closePool());
