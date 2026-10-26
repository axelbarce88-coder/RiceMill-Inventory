'use strict';

const db = require('../../database/pool');
const { ALL_PERMISSION_CODES } = require('../../config/permissions');

const SAFE_COLUMNS = `u.id, u.username, u.email, u.full_name, u.is_active, u.must_change_password, u.session_version,
  u.failed_login_count, u.locked_until, u.last_login_at, u.last_login_ip, u.password_changed_at, u.created_at, u.updated_at`;

async function findById(id, runner = db) {
  return runner.queryOne(`SELECT ${SAFE_COLUMNS} FROM users u WHERE u.id = ?`, [id]);
}

/** Includes password_hash: only for authentication code paths. */
async function findForLogin(username) {
  return db.queryOne(`SELECT ${SAFE_COLUMNS}, u.password_hash FROM users u WHERE u.username = ?`, [username]);
}

async function rolesFor(userId, runner = db) {
  return runner.query(
    'SELECT r.id, r.code, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.id',
    [userId]
  );
}

/**
 * Effective permissions = union of role permissions + individual ALLOW grants - individual DENY grants.
 * SUPER_ADMIN always receives every permission (cannot be locked out by a DENY).
 */
async function permissionsFor(userId, runner = db) {
  const roles = await rolesFor(userId, runner);
  if (roles.some((r) => r.code === 'SUPER_ADMIN')) return { roles, permissions: new Set(ALL_PERMISSION_CODES) };
  const rows = await runner.query(
    `SELECT DISTINCT p.code FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
     JOIN permissions p ON p.id = rp.permission_id WHERE ur.user_id = ?`,
    [userId]
  );
  const set = new Set(rows.map((r) => r.code));
  const overrides = await runner.query(
    'SELECT p.code, up.effect FROM user_permissions up JOIN permissions p ON p.id = up.permission_id WHERE up.user_id = ?',
    [userId]
  );
  for (const o of overrides) if (o.effect === 'ALLOW') set.add(o.code);
  for (const o of overrides) if (o.effect === 'DENY') set.delete(o.code);
  return { roles, permissions: set };
}

async function countSuperAdmins(runner = db) {
  const r = await runner.queryOne(
    `SELECT COUNT(*) AS c FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
     WHERE r.code = 'SUPER_ADMIN' AND u.is_active = 1`
  );
  return Number(r.c);
}

module.exports = { findById, findForLogin, rolesFor, permissionsFor, countSuperAdmins, SAFE_COLUMNS };
