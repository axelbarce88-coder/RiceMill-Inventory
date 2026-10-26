#!/usr/bin/env node
'use strict';

/**
 * One-time creation of the first Super Admin. Refuses to run once any Super Admin exists, so it cannot be
 * used to take over an initialised system. There is no default password: the operator types one (hidden),
 * or supplies it through ADMIN_PASSWORD for unattended provisioning (unset it afterwards).
 *
 *   npm run setup:admin -- --username admin --name "Maria Santos" [--email owner@example.ph]
 */
const readline = require('readline');
const db = require('../src/database/pool');
const auth = require('../src/modules/auth/authService');
const audit = require('../src/services/auditService');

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
  const [{ n }] = await db.query(
    "SELECT COUNT(*) AS n FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.code = 'SUPER_ADMIN'"
  );
  if (Number(n) > 0) {
    console.error('A Super Admin already exists. This setup command is disabled; manage users in the application (Administration > Users).');
    process.exitCode = 1;
    return;
  }
  const username = (arg('username') || (await ask('Username: '))).toLowerCase();
  const fullName = arg('name') || (await ask('Full name: '));
  const email = arg('email') || null;
  if (!/^[a-z0-9._-]{3,50}$/.test(username)) throw new Error('Username must be 3-50 characters: letters, digits, dot, underscore or hyphen.');
  if (fullName.length < 2 || fullName.length > 120) throw new Error('Full name is required (max 120 characters).');

  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    password = await ask('Password (min. 10 characters, letters and numbers): ', { hidden: true });
    const again = await ask('Confirm password: ', { hidden: true });
    if (password !== again) throw new Error('Passwords do not match.');
  }
  try {
    auth.validatePassword(password, username);
  } catch (e) {
    throw new Error(Object.values(e.fieldErrors || {}).join(' ') || e.message);
  }
  const hash = await auth.hashPassword(password);

  await db.withTransaction(async (tx) => {
    const r = await tx.query(
      'INSERT INTO users (username, email, full_name, password_hash, must_change_password, password_changed_at) VALUES (?, ?, ?, ?, 0, UTC_TIMESTAMP())',
      [username, email, fullName, hash]
    );
    await tx.query("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = 'SUPER_ADMIN'", [r.insertId]);
    await audit.log(tx, { userId: null, username: 'setup:admin' }, { action: 'user.bootstrap_admin', entityType: 'user', entityId: r.insertId, after: { username, full_name: fullName, email } });
  });
  console.log(`Super Admin "${username}" created. Sign in at the application URL; this command is now disabled.`);
})()
  .catch((e) => {
    console.error('Setup failed:', e.code === 'ER_DUP_ENTRY' ? 'That username is already taken.' : e.message);
    process.exitCode = 1;
  })
  .finally(() => db.closePool());
