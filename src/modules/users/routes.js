'use strict';

const express = require('express');
const svc = require('./userService');
const audit = require('../../services/auditService');
const { requirePermission } = require('../../middleware/auth');
const { sensitiveLimiter } = require('../../middleware/rateLimits');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError } = require('../../utils/errors');

const router = express.Router();
const crumbs = (...extra) => [['Users', '/users'], ...extra];

router.param('id', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError('User'))));
router.param('roleId', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError('Role'))));

router.get('/', requirePermission('users.view'), async (req, res) => {
  const { rows, pg } = await svc.list(req.query);
  res.page('users/index', { title: 'Users', crumbs: crumbs(), rows, pg });
});

router.get('/security', requirePermission('users.view'), async (req, res) => {
  res.page('users/security', { title: 'Failed sign-ins', crumbs: crumbs(['Failed sign-ins']), rows: await svc.failedLogins(200) });
});

router.get('/new', requirePermission('users.manage'), async (req, res) => {
  res.page('users/form', { title: 'New user', crumbs: crumbs(['New user']), roles: await svc.roles(), user: null, old: { role_ids: [] } });
});

router.post('/', requirePermission('users.manage'), sensitiveLimiter, async (req, res) => {
  try {
    const id = await svc.create(req.user, audit.actor(req), req.body);
    res.flashRedirect(`/users/${id}`, 'User created. They must change the temporary password at first sign-in.');
  } catch (err) {
    res.status(422).page('users/form', { title: 'New user', crumbs: crumbs(['New user']), roles: await svc.roles(), user: null, errors: formErrors(err), old: { ...req.body, role_ids: [].concat(req.body.role_ids || []) } });
  }
});

// ---------- Roles (declared before /:id) ----------
router.get('/roles', requirePermission('roles.manage'), async (req, res) => {
  res.page('users/roles', { title: 'Roles & permissions', crumbs: crumbs(['Roles']), roles: await svc.roles() });
});

router.post('/roles', requirePermission('roles.manage'), async (req, res) => {
  try {
    const id = await svc.createRole(req.user, audit.actor(req), req.body);
    res.flashRedirect(`/users/roles/${id}`, 'Role created. Select its permissions.');
  } catch (err) {
    res.status(422).page('users/roles', { title: 'Roles & permissions', crumbs: crumbs(['Roles']), roles: await svc.roles(), errors: formErrors(err), old: req.body });
  }
});

router.get('/roles/:roleId', requirePermission('roles.manage'), async (req, res) => {
  const role = await svc.roleWithPermissions(req.params.roleId);
  res.page('users/role', { title: role.name, crumbs: crumbs(['Roles', '/users/roles'], [role.name]), role, permissions: await svc.allPermissions() });
});

router.post('/roles/:roleId', requirePermission('roles.manage'), async (req, res) => {
  try {
    await svc.saveRolePermissions(req.user, audit.actor(req), req.params.roleId, req.body);
    res.flashRedirect(`/users/roles/${req.params.roleId}`, 'Role permissions saved.');
  } catch (err) {
    res.flashRedirect(`/users/roles/${req.params.roleId}`, formErrors(err)._form, 'error');
  }
});

// ---------- Single user ----------
router.get('/:id', requirePermission('users.view'), async (req, res) => {
  const user = await svc.get(req.params.id);
  res.page('users/show', {
    title: user.full_name, crumbs: crumbs([user.full_name]), user, history: await svc.loginHistory(user.id, 25),
    permissions: await svc.allPermissions(), isTargetSuper: svc.isSuperAdmin(user),
  });
});

router.get('/:id/edit', requirePermission('users.manage'), async (req, res) => {
  const user = await svc.get(req.params.id);
  res.page('users/form', { title: `Edit ${user.full_name}`, crumbs: crumbs([user.full_name, `/users/${user.id}`], ['Edit']), roles: await svc.roles(), user, old: { ...user, role_ids: user.roles.map((r) => String(r.id)) } });
});

router.post('/:id', requirePermission('users.manage'), async (req, res) => {
  try {
    const changed = await svc.update(req.user, audit.actor(req), req.params.id, req.body);
    res.flashRedirect(`/users/${req.params.id}`, changed ? 'User updated. Role changes take effect at their next sign-in.' : 'User updated.');
  } catch (err) {
    const user = await svc.get(req.params.id);
    res.status(422).page('users/form', { title: `Edit ${user.full_name}`, crumbs: crumbs([user.full_name, `/users/${user.id}`], ['Edit']), roles: await svc.roles(), user, errors: formErrors(err), old: { ...req.body, role_ids: [].concat(req.body.role_ids || []) } });
  }
});

const action = (fn, message) => async (req, res) => {
  try {
    await fn(req);
    res.flashRedirect(`/users/${req.params.id}`, message);
  } catch (err) {
    res.flashRedirect(`/users/${req.params.id}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
};

router.post('/:id/deactivate', requirePermission('users.manage'), action((req) => svc.setActive(req.user, audit.actor(req), req.params.id, false, req.body.reason), 'Account deactivated and signed out.'));
router.post('/:id/activate', requirePermission('users.manage'), action((req) => svc.setActive(req.user, audit.actor(req), req.params.id, true, req.body.reason), 'Account activated.'));
router.post('/:id/unlock', requirePermission('users.manage'), action((req) => svc.unlock(req.user, audit.actor(req), req.params.id), 'Account unlocked.'));
router.post('/:id/reset-password', requirePermission('users.manage'), sensitiveLimiter, action((req) => svc.adminResetPassword(req.user, audit.actor(req), req.params.id, req.body), 'Temporary password set. The user must change it at next sign-in.'));
router.post('/:id/permissions', requirePermission('roles.manage'), action((req) => svc.setOverrides(req.user, audit.actor(req), req.params.id, req.body), 'Individual permissions saved.'));

module.exports = router;
