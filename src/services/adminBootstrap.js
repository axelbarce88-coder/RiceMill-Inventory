'use strict';

/**
 * Creation of the first Super Admin, shared by `npm run setup:admin` and server startup (ADMIN_* in .env).
 * It only ever runs while no Super Admin exists, so it cannot be used to take over an initialised system.
 */
const db = require('../database/pool');
const auth = require('../modules/auth/authService');
const audit = require('./auditService');

async function superAdminExists() {
  const [{ n }] = await db.query(
    "SELECT COUNT(*) AS n FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.code = 'SUPER_ADMIN'"
  );
  return Number(n) > 0;
}

function validate({ username, fullName, password }) {
  if (!/^[a-z0-9._-]{3,50}$/.test(username)) throw new Error('Username must be 3-50 characters: letters, digits, dot, underscore or hyphen.');
  if (!fullName || fullName.length < 2 || fullName.length > 120) throw new Error('Full name is required (max 120 characters).');
  try {
    auth.validatePassword(password, username);
  } catch (e) {
    throw new Error(Object.values(e.fieldErrors || {}).join(' ') || e.message);
  }
}

/** Creates the Super Admin and returns its id. Callers check superAdminExists() first. */
async function createSuperAdmin({ username, fullName, email = null, password }, source = 'setup:admin') {
  username = String(username || '').trim().toLowerCase();
  fullName = String(fullName || '').trim();
  validate({ username, fullName, password });
  const hash = await auth.hashPassword(password);
  try {
    return await db.withTransaction(async (tx) => {
      const r = await tx.query(
        'INSERT INTO users (username, email, full_name, password_hash, must_change_password, password_changed_at) VALUES (?, ?, ?, ?, 0, UTC_TIMESTAMP())',
        [username, email || null, fullName, hash]
      );
      await tx.query("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = 'SUPER_ADMIN'", [r.insertId]);
      await audit.log(tx, { userId: null, username: source }, { action: 'user.bootstrap_admin', entityType: 'user', entityId: r.insertId, after: { username, full_name: fullName, email } });
      return r.insertId;
    });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new Error('That username is already taken.');
    throw e;
  }
}

module.exports = { superAdminExists, createSuperAdmin };
