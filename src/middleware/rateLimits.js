'use strict';

const rateLimit = require('express-rate-limit');
const config = require('../config');

/*
 * In-memory rate limiting (per process). Behind a load balancer with several instances, configure a shared
 * store (e.g. Redis) or rely on the per-account lockout in the database, which is shared by all instances.
 */
const handler = (req, res) => {
  res.status(429);
  if ((req.get('accept') || '').includes('application/json')) return res.json({ error: 'Too many requests. Please wait and try again.' });
  return res.render('errors/error', { status: 429, title: 'Too many requests', message: 'Too many attempts. Please wait a few minutes and try again.', layout: false });
};

const skip = () => config.isTest && process.env.RATE_LIMIT_IN_TESTS !== '1';

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, handler, skip });
const passwordResetLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false, handler, skip });
const sensitiveLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false, handler, skip });
const exportLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, handler, skip });

module.exports = { loginLimiter, passwordResetLimiter, sensitiveLimiter, exportLimiter };
