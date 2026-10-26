'use strict';

const db = require('../../database/pool');
const repo = require('./userRepository');
const auth = require('../auth/authService');
const audit = require('../../services/auditService');
const { ValidationError, ForbiddenError, NotFoundError, ConflictError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');

const userSchema = v.z.object({
  username: v.z.preprocess((x) => (typeof x === 'string' ? x.trim().toLowerCase() : x),
    v.z.string({ error: 'Username is required.' }).regex(/^[a-z0-9._-]{3,50}$/, 'Username: 3-50 lowercase letters, digits, dot, dash or underscore.')),
  full_name: v.str('Full name', 120),
  email: v.email(),
  role_ids: v.z.preprocess((x) => (x === undefined ? [] : Array.isArray(x) ? x : [x]), v.z.array(v.id('Role')).min(1, 'Assign at least one role.')),
});

function isSuperAdmin(user) {
  return user.roles.some((r) => r.code === 'SUPER_ADMIN');
}

async function list(query) {
  const l = parseList(query, { sorts: { name: 'u.full_name', username: 'u.username', last_login: 'u.last_login_at', created: 'u.created_at' }, defaultSort: 'name', defaultDir: 'asc' });
  const where = [];
  const params = [];
  if (l.q) {
    where.push('(u.username LIKE ? OR u.full_name LIKE ? OR u.email LIKE ?)');
    params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q));
  }
  if (query.status === 'active') where.push('u.is_active = 1');
  if (query.status === 'inactive') where.push('u.is_active = 0');
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM users u ${w}`, params);
  const rows = await db.query(
    `SELECT ${repo.SAFE_COLUMNS}, (SELECT GROUP_CONCAT(r.name ORDER BY r.id SEPARATOR ', ') FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id) AS role_names
     FROM users u ${w} ORDER BY ${l.orderBy} ${l.limitSql}`,
    params
  );
  return { rows, pg: pageInfo(l, Number(c)) };
}

async function roles() {
  return db.query('SELECT * FROM roles ORDER BY id');
}

async function assertCanAssign(actor, roleIds, runner = db) {
  if (!roleIds.length) return;
  const rows = await runner.query(`SELECT id, code FROM roles WHERE id IN (${db.placeholders(roleIds.length)})`, roleIds);
  if (rows.length !== new Set(roleIds).size) throw new ValidationError({ role_ids: 'Unknown role selected.' });
  if (rows.some((r) => r.code === 'SUPER_ADMIN') && !isSuperAdmin(actor)) throw new ForbiddenError('Only a Super Admin can assign the Super Admin role.');
}

async function create(actor, ctx, body) {
  const data = v.parse(userSchema, body);
  auth.validatePassword(body.password, data.username);
  if (body.password !== body.password_confirm) throw new ValidationError({ password_confirm: 'Passwords do not match.' });
  await assertCanAssign(actor, data.role_ids);
  const hash = await auth.hashPassword(body.password);
  return db.withTransaction(async (tx) => {
    const r = await tx.query(
      'INSERT INTO users (username, email, full_name, password_hash, must_change_password, created_by, password_changed_at) VALUES (?, ?, ?, ?, 1, ?, UTC_TIMESTAMP())',
      [data.username, data.email || null, data.full_name, hash, actor.id]
    );
    for (const rid of [...new Set(data.role_ids)]) await tx.query('INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES (?, ?, ?)', [r.insertId, rid, actor.id]);
    await audit.log(tx, ctx, { action: 'user.created', entityType: 'user', entityId: r.insertId, after: { username: data.username, full_name: data.full_name, email: data.email, role_ids: data.role_ids } });
    return r.insertId;
  });
}

async function get(id) {
  const user = await repo.findById(id);
  if (!user) throw new NotFoundError('User');
  const { roles: userRoles, permissions } = await repo.permissionsFor(id);
  const overrides = await db.query('SELECT p.code, up.effect FROM user_permissions up JOIN permissions p ON p.id = up.permission_id WHERE up.user_id = ?', [id]);
  return { ...user, roles: userRoles, permissions, overrides };
}

async function assertCanManage(actor, target) {
  if (isSuperAdmin(target) && !isSuperAdmin(actor)) throw new ForbiddenError('Only a Super Admin can modify a Super Admin account.');
}

async function update(actor, ctx, id, body) {
  const target = await get(id);
  await assertCanManage(actor, target);
  const data = v.parse(userSchema.omit({ username: true }), body);
  await assertCanAssign(actor, data.role_ids);
  return db.withTransaction(async (tx) => {
    const beforeRoles = target.roles.map((r) => Number(r.id)).sort();
    const afterRoles = [...new Set(data.role_ids)].sort();
    const rolesChanged = beforeRoles.join(',') !== afterRoles.join(',');
    if (rolesChanged && target.roles.some((r) => r.code === 'SUPER_ADMIN')) {
      const keepsSuper = (await tx.query(`SELECT code FROM roles WHERE id IN (${db.placeholders(afterRoles.length)})`, afterRoles)).some((r) => r.code === 'SUPER_ADMIN');
      if (!keepsSuper && (await repo.countSuperAdmins(tx)) <= 1) throw new ConflictError('Cannot remove the role from the last active Super Admin.');
    }
    await tx.query('UPDATE users SET full_name = ?, email = ? WHERE id = ?', [data.full_name, data.email || null, id]);
    if (rolesChanged) {
      await tx.query('DELETE FROM user_roles WHERE user_id = ?', [id]);
      for (const rid of afterRoles) await tx.query('INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES (?, ?, ?)', [id, rid, actor.id]);
      // Privilege change: invalidate the user's existing sessions so they sign in again with the new rights.
      if (Number(id) !== Number(actor.id)) await tx.query('UPDATE users SET session_version = session_version + 1 WHERE id = ?', [id]);
    }
    await audit.log(tx, ctx, {
      action: rolesChanged ? 'user.roles_changed' : 'user.updated', entityType: 'user', entityId: id,
      before: { full_name: target.full_name, email: target.email, role_ids: beforeRoles }, after: { full_name: data.full_name, email: data.email, role_ids: afterRoles },
    });
    return rolesChanged;
  });
}

async function setActive(actor, ctx, id, active, reason) {
  const target = await get(id);
  await assertCanManage(actor, target);
  if (Number(id) === Number(actor.id) && !active) throw new ConflictError('You cannot deactivate your own account.');
  if (!reason || String(reason).trim().length < 3) throw new ValidationError({ reason: 'A reason is required.' });
  await db.withTransaction(async (tx) => {
    if (!active && target.roles.some((r) => r.code === 'SUPER_ADMIN') && (await repo.countSuperAdmins(tx)) <= 1) throw new ConflictError('Cannot deactivate the last active Super Admin.');
    await tx.query('UPDATE users SET is_active = ?, session_version = session_version + 1 WHERE id = ?', [active ? 1 : 0, id]);
    await audit.log(tx, ctx, { action: active ? 'user.activated' : 'user.deactivated', entityType: 'user', entityId: id, reason });
  });
}

async function adminResetPassword(actor, ctx, id, body) {
  const target = await get(id);
  await assertCanManage(actor, target);
  if (body.password !== body.password_confirm) throw new ValidationError({ password_confirm: 'Passwords do not match.' });
  await db.withTransaction(async (tx) => {
    await auth.changePassword(tx, id, body.password, { mustChange: true });
    await audit.log(tx, ctx, { action: 'user.password_reset_by_admin', entityType: 'user', entityId: id, reason: 'Administrator reset; user must change at next sign-in' });
  });
}

async function unlock(actor, ctx, id) {
  const target = await get(id);
  await assertCanManage(actor, target);
  await db.query('UPDATE users SET locked_until = NULL, failed_login_count = 0 WHERE id = ?', [id]);
  await audit.log(null, ctx, { action: 'user.unlocked', entityType: 'user', entityId: id });
}

/** Individual permission overrides: { code: 'ALLOW' | 'DENY' | 'INHERIT' }. Requires roles.manage. */
async function setOverrides(actor, ctx, id, body) {
  const target = await get(id);
  await assertCanManage(actor, target);
  const perms = await db.query('SELECT id, code FROM permissions');
  const before = Object.fromEntries(target.overrides.map((o) => [o.code, o.effect]));
  const after = {};
  for (const p of perms) {
    const val = body[`perm_${p.code.replace(/\./g, '_')}`];
    if (val === 'ALLOW' || val === 'DENY') after[p.code] = val;
  }
  await db.withTransaction(async (tx) => {
    await tx.query('DELETE FROM user_permissions WHERE user_id = ?', [id]);
    for (const p of perms) {
      if (after[p.code]) await tx.query('INSERT INTO user_permissions (user_id, permission_id, effect, granted_by) VALUES (?, ?, ?, ?)', [id, p.id, after[p.code], actor.id]);
    }
    if (Number(id) !== Number(actor.id)) await tx.query('UPDATE users SET session_version = session_version + 1 WHERE id = ?', [id]);
    await audit.log(tx, ctx, { action: 'user.permissions_changed', entityType: 'user', entityId: id, before, after });
  });
}

async function loginHistory(id, limit = 50) {
  const lim = Math.min(200, Math.max(1, Number(limit) || 50));
  return db.query(`SELECT * FROM login_attempts WHERE user_id = ? ORDER BY id DESC LIMIT ${lim}`, [id]);
}

async function failedLogins(limit = 100) {
  const lim = Math.min(500, Math.max(1, Number(limit) || 100));
  return db.query(`SELECT * FROM login_attempts WHERE success = 0 ORDER BY id DESC LIMIT ${lim}`);
}

// ---------- Roles ----------
async function roleWithPermissions(id) {
  const role = await db.queryOne('SELECT * FROM roles WHERE id = ?', [id]);
  if (!role) throw new NotFoundError('Role');
  const granted = await db.query('SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ?', [id]);
  return { ...role, granted: new Set(granted.map((g) => g.code)) };
}

async function allPermissions() {
  return db.query('SELECT * FROM permissions ORDER BY module, code');
}

async function saveRolePermissions(actor, ctx, id, body) {
  const role = await roleWithPermissions(id);
  if (role.code === 'SUPER_ADMIN') throw new ConflictError('The Super Admin role always has every permission and cannot be edited.');
  const perms = await allPermissions();
  const selected = new Set([].concat(body.permissions || []).filter((c) => typeof c === 'string'));
  const next = perms.filter((p) => selected.has(p.code));
  await db.withTransaction(async (tx) => {
    await tx.query('DELETE FROM role_permissions WHERE role_id = ?', [id]);
    for (const p of next) await tx.query('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)', [id, p.id]);
    await audit.log(tx, ctx, { action: 'role.permissions_changed', entityType: 'role', entityId: id, before: { permissions: [...role.granted].sort() }, after: { permissions: next.map((p) => p.code).sort() } });
  });
}

async function createRole(actor, ctx, body) {
  const data = v.parse(v.z.object({
    code: v.z.preprocess((x) => (typeof x === 'string' ? x.trim().toUpperCase() : x), v.z.string().regex(/^[A-Z][A-Z0-9_]{2,39}$/, 'Code: 3-40 uppercase letters, digits or underscores.')),
    name: v.str('Name', 80),
    description: v.optStr(255),
  }), body);
  const r = await db.query('INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, 0)', [data.code, data.name, data.description || null]);
  await audit.log(null, ctx, { action: 'role.created', entityType: 'role', entityId: r.insertId, after: data });
  return r.insertId;
}

module.exports = { list, roles, create, get, update, setActive, adminResetPassword, unlock, setOverrides, loginHistory, failedLogins, roleWithPermissions, allPermissions, saveRolePermissions, createRole, isSuperAdmin };
