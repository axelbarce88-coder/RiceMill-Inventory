'use strict';

const users = require('../modules/users/userRepository');
const { ForbiddenError } = require('../utils/errors');

/**
 * Loads the signed-in user on every request from the database (not from the session), so deactivation,
 * permission changes and password changes take effect immediately. A session whose stored
 * session_version no longer matches the user's is treated as logged out (session invalidation).
 */
async function loadUser(req, res, next) {
  req.user = null;
  const s = req.session;
  if (s && s.userId) {
    const user = await users.findById(s.userId);
    if (!user || !Number(user.is_active) || Number(user.session_version) !== Number(s.sessionVersion)) {
      await new Promise((resolve) => s.regenerate(() => resolve()));
      req.sessionExpired = true;
    } else {
      const { roles, permissions } = await users.permissionsFor(user.id);
      req.user = { ...user, roles, permissions };
    }
  }
  res.locals.currentUser = req.user;
  res.locals.can = (...codes) => Boolean(req.user && codes.some((c) => req.user.permissions.has(c)));
  next();
}

function wantsJson(req) {
  return req.xhr || (req.get('accept') || '').includes('application/json') || req.path.startsWith('/api/');
}

function requireAuth(req, res, next) {
  if (req.user) {
    // Users flagged by an administrator reset must change their password before doing anything else.
    if (Number(req.user.must_change_password) && !['/account/password', '/logout'].includes(req.path)) {
      if (wantsJson(req)) return res.status(403).json({ error: 'Password change required.' });
      return res.redirect('/account/password');
    }
    return next();
  }
  if (wantsJson(req)) return res.status(401).json({ error: 'Authentication required.' });
  if (req.method === 'GET') req.session.returnTo = req.originalUrl.slice(0, 300);
  return res.redirect(req.sessionExpired ? '/login?expired=1' : '/login');
}

/** Server-side permission check. Passes when the user holds ANY of the given permissions. */
function requirePermission(...codes) {
  return (req, res, next) => {
    if (!req.user) return requireAuth(req, res, next);
    if (codes.some((c) => req.user.permissions.has(c))) return next();
    return next(new ForbiddenError());
  };
}

function hasPermission(req, code) {
  return Boolean(req.user && req.user.permissions.has(code));
}

module.exports = { loadUser, requireAuth, requirePermission, hasPermission, wantsJson };
