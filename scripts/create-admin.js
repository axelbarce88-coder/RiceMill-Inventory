#!/usr/bin/env node
'use strict';

/**
 * One-time creation of the first Super Admin. Refuses to run once any Super Admin exists, so it cannot be
 * used to take over an initialised system. There is no default password: the operator types one (hidden),
 * or supplies it through ADMIN_PASSWORD. Values not given as arguments are read from ADMIN_* in .env.
 * The server also does this automatically at startup when ADMIN_USERNAME and ADMIN_PASSWORD are set.
 *
 *   npm run setup:admin -- --username admin --name "Maria Santos" [--email owner@example.ph]
 */
const readline = require('readline');
const config = require('../src/config');
const db = require('../src/database/pool');
const { superAdminExists, createSuperAdmin } = require('../src/services/adminBootstrap');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

(async () => {
  if (await superAdminExists()) {
    console.error('A Super Admin already exists. This setup command is disabled; manage users in the application (Administration > Users).');
    process.exitCode = 1;
    return;
  }
  const username = arg('username') || config.admin.username || (await ask('Username: '));
  const fullName = arg('name') || config.admin.fullName || (await ask('Full name: '));
  const email = arg('email') || config.admin.email || null;

  let password = config.admin.password;
  if (!password) {
    password = await ask('Password (min. 10 characters, letters and numbers): ', { hidden: true });
    const again = await ask('Confirm password: ', { hidden: true });
    if (password !== again) throw new Error('Passwords do not match.');
  }
  await createSuperAdmin({ username, fullName, email, password });
  console.log(`Super Admin "${username.toLowerCase()}" created. Sign in at the application URL; this command is now disabled.`);
})()
  .catch((e) => {
    console.error('Setup failed:', e.message);
    process.exitCode = 1;
  })
  .finally(() => db.closePool());
