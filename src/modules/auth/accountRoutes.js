'use strict';

const express = require('express');
const db = require('../../database/pool');
const auth = require('./authService');
const audit = require('../../services/auditService');
const { sensitiveLimiter } = require('../../middleware/rateLimits');
const { formErrors } = require('../../utils/http');
const { ValidationError } = require('../../utils/errors');

const router = express.Router();

router.get('/', async (req, res) => {
  const history = await db.query(
    'SELECT ip_address, user_agent, success, failure_reason, created_at FROM login_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 15',
    [req.user.id]
  );
  res.page('auth/account', { title: 'My account', crumbs: [['My account']], history });
});

router.get('/password', (req, res) => {
  res.page('auth/password', { title: 'Change password', crumbs: [['My account', '/account'], ['Change password']], forced: Boolean(Number(req.user.must_change_password)) });
});

router.post('/password', sensitiveLimiter, async (req, res) => {
  const forced = Boolean(Number(req.user.must_change_password));
  try {
    const { current_password: current, password, password_confirm: confirm } = req.body || {};
    if (!(await auth.verifyCurrentPassword(req.user.id, current))) throw new ValidationError({ current_password: 'Current password is incorrect.' });
    if (password !== confirm) throw new ValidationError({ password_confirm: 'Passwords do not match.' });
    if (password === current) throw new ValidationError({ password: 'Choose a password different from the current one.' });
    const version = await db.withTransaction(async (tx) => {
      const v = await auth.changePassword(tx, req.user.id, password);
      await audit.log(tx, audit.actor(req), { action: 'auth.password_changed', entityType: 'user', entityId: req.user.id });
      return v;
    });
    // Other sessions are now invalid; keep this one by regenerating it with the new version.
    const userId = req.user.id;
    await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
    req.session.userId = userId;
    req.session.sessionVersion = version;
    req.session.lastSeen = Date.now();
    req.session.flash = { type: 'success', message: 'Password changed. Other sessions have been signed out.' };
    return req.session.save(() => res.redirect(303, '/'));
  } catch (err) {
    res.status(422);
    return res.page('auth/password', { title: 'Change password', crumbs: [['My account', '/account'], ['Change password']], forced, errors: formErrors(err) });
  }
});

module.exports = router;
