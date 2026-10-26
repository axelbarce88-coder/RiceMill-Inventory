'use strict';

/**
 * Synchronizer-token CSRF protection. One random token per session (rotated when the session is
 * regenerated at login). Every state-changing request must present it in the `_csrf` body field or the
 * X-CSRF-Token header. Multipart forms carry it in the query string because the body is parsed later by
 * multer; the token is session-bound and the Referrer-Policy is same-origin, so it does not leak cross-site.
 */
const crypto = require('crypto');

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

function ensureToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
  return req.session.csrfToken;
}

function tokensMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function csrfProtection(req, res, next) {
  const token = ensureToken(req);
  res.locals.csrfToken = token;
  if (SAFE.has(req.method)) return next();

  const isMultipart = (req.get('content-type') || '').startsWith('multipart/form-data');
  const supplied = (req.body && req.body._csrf) || req.get('x-csrf-token') || (isMultipart ? req.query._csrf : undefined);
  if (!tokensMatch(supplied, token)) {
    const err = new Error('Invalid or missing CSRF token. Reload the page and try again.');
    err.status = 403;
    err.code = 'CSRF_FAILED';
    err.expose = true;
    return next(err);
  }
  return next();
}

module.exports = { csrfProtection, ensureToken };
