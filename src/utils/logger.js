'use strict';

const pino = require('pino');
const config = require('../config');

// Structured JSON logs. Secrets and session identifiers are redacted; never log request bodies.
const logger = pino({
  level: config.logLevel,
  base: { app: 'ricemill-pro' },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'req.headers.cookie', 'req.headers.authorization', 'req.headers["x-csrf-token"]', 'res.headers["set-cookie"]',
      'password', '*.password', '*.password_hash', '*.token', 'sessionID',
    ],
    censor: '[redacted]',
  },
});

module.exports = logger;
