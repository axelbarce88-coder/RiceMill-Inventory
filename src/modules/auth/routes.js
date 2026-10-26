'use strict';

const express = require('express');
const auth = require('./authService');
const audit = require('../../services/auditService');
const mail = require('../../services/mailService');
const { loginLimiter, passwordResetLimiter } = require('../../middleware/rateLimits');
const { formErrors } = require('../../utils/http');

const router = express.Router();

const safeReturn = (url) => (typeof url === 'string' && /^\/(?!\/)[\w\-./?=&%]*$/.test(url) && !url.startsWith('/logout') ? url : '/');

function regenerate(req) {
  return new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
}
function save(req) {
  return new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
}

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  const notice = req.query.expired ? 'Your session expired. Please sign in again.' : req.query.out ? 'You have been signed out.' : null;
  return res.page('auth/login', { layout: 'layouts/auth', title: 'Sign in', notice, emailRecovery: mail.isConfigured() });
});

router.post('/login', loginLimiter, async (req, res) => {
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  try {
    const user = await auth.authenticate({ username, password: req.body.password, ip: req.ip, userAgent: req.get('user-agent') });
    const returnTo = safeReturn(req.session.returnTo);
    // New session id after authentication (prevents session fixation); also rotates the CSRF token.
    await regenerate(req);
    req.session.userId = user.id;
    req.session.sessionVersion = Number(user.session_version);
    req.session.lastSeen = Date.now();
    await save(req);
    await audit.log(null, { userId: user.id, username: user.username, requestId: req.id, ip: req.ip }, { action: 'auth.login', entityType: 'user', entityId: user.id });
    return res.redirect(303, Number(user.must_change_password) ? '/account/password' : returnTo);
  } catch (err) {
    const errors = formErrors(err);
    await audit.log(null, { userId: null, username: username.slice(0, 60) || null, requestId: req.id, ip: req.ip }, { action: 'auth.login_failed', entityType: 'user' });
    res.status(401);
    return res.page('auth/login', { layout: 'layouts/auth', title: 'Sign in', errors, old: { username }, emailRecovery: mail.isConfigured() });
  }
});

router.post('/logout', async (req, res) => {
  if (req.user) await audit.record(req, { action: 'auth.logout', entityType: 'user', entityId: req.user.id });
  req.session.destroy(() => {
    res.clearCookie(require('../../config').session.cookieName);
    res.redirect(303, '/login?out=1');
  });
});

router.get('/forgot-password', (req, res) => {
  res.page('auth/forgot', { layout: 'layouts/auth', title: 'Forgot password', emailRecovery: mail.isConfigured(), sent: false });
});

router.post('/forgot-password', passwordResetLimiter, async (req, res) => {
  await auth.requestPasswordReset(req.body && req.body.identifier, req.ip);
  // Identical response whether or not the account exists.
  res.page('auth/forgot', { layout: 'layouts/auth', title: 'Forgot password', emailRecovery: mail.isConfigured(), sent: true });
});

router.get('/reset-password/:token', async (req, res) => {
  const valid = Boolean(await auth.findResetToken(req.params.token));
  res.page('auth/reset', { layout: 'layouts/auth', title: 'Choose a new password', token: req.params.token, valid });
});

router.post('/reset-password/:token', passwordResetLimiter, async (req, res) => {
  try {
    if (req.body.password !== req.body.password_confirm) return res.status(422).page('auth/reset', { layout: 'layouts/auth', title: 'Choose a new password', token: req.params.token, valid: true, errors: { password_confirm: 'Passwords do not match.' } });
    await auth.resetWithToken(req.params.token, req.body.password, req.ip);
    req.session.flash = { type: 'success', message: 'Your password was changed. Please sign in.' };
    return res.redirect(303, '/login');
  } catch (err) {
    res.status(422);
    return res.page('auth/reset', { layout: 'layouts/auth', title: 'Choose a new password', token: req.params.token, valid: true, errors: formErrors(err) });
  }
});

module.exports = router;
