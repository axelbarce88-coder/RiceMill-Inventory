'use strict';

const crypto = require('crypto');
const helmet = require('helmet');
const config = require('../config');

/** Correlation id for logs and audit entries. Accepts a well-formed upstream X-Request-Id. */
function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}

/**
 * Restrictive CSP: scripts, styles, fonts and images only from this origin. No inline scripts or
 * inline style attributes are used by the views; all third-party libraries are self-hosted in /public/vendor.
 */
function securityHeaders() {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(config.isProduction ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'same-origin' },
    hsts: config.isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
  });
}

/** Authenticated pages must never be cached by browsers or proxies. */
function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

module.exports = { requestId, securityHeaders, noStore };
