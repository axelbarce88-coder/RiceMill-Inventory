'use strict';

const path = require('path');
const express = require('express');
const session = require('express-session');
const MySQLStoreFactory = require('express-mysql-session');
const compression = require('compression');
const pinoHttp = require('pino-http');

const config = require('./config');
const logger = require('./utils/logger');
const settings = require('./services/settingsService');
const { requestId, securityHeaders, noStore } = require('./middleware/security');
const { csrfProtection } = require('./middleware/csrf');
const { loadUser, requireAuth } = require('./middleware/auth');
const { viewLocals } = require('./middleware/render');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const MySQLStore = MySQLStoreFactory(session);

function createSessionStore() {
  return new MySQLStore({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    ssl: config.db.ssl,
    createDatabaseTable: false,
    clearExpired: true,
    checkExpirationInterval: 15 * 60 * 1000,
    schema: { tableName: 'sessions', columnNames: { session_id: 'session_id', expires: 'expires', data: 'data' } },
  });
}

function createApp({ sessionStore = createSessionStore() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('view engine', 'ejs');
  app.set('views', path.join(config.root, 'views'));
  if (config.isProduction) app.set('view cache', true);
  app.locals.store = sessionStore;

  app.use(requestId);
  app.use(securityHeaders());
  if (!config.isTest) {
    app.use(pinoHttp({
      logger,
      genReqId: (req) => req.id,
      autoLogging: { ignore: (req) => req.url.startsWith('/public/') },
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url.split('?')[0], remoteAddress: req.remoteAddress }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }));
  }
  app.use(compression());

  // Only /public is served statically. Uploads, backups, logs and .env live outside it.
  app.use('/public', express.static(path.join(config.root, 'public'), { index: false, dotfiles: 'deny', maxAge: config.isProduction ? '7d' : 0 }));

  app.use(express.urlencoded({ extended: true, limit: '200kb', parameterLimit: 2000 }));
  app.use(express.json({ limit: '100kb' }));

  app.use(session({
    name: config.session.cookieName,
    secret: config.session.secret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    unset: 'destroy',
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProduction, maxAge: 30 * 60 * 1000 },
  }));

  // Idle timeout (configurable). Enforced server-side as well as through the cookie lifetime.
  app.use(async (req, res, next) => {
    const minutes = Number(await settings.get('security.session_timeout_minutes', '30')) || 30;
    const ms = minutes * 60 * 1000;
    if (req.session.userId) {
      if (req.session.lastSeen && Date.now() - req.session.lastSeen > ms) {
        await new Promise((r) => req.session.regenerate(() => r()));
        req.sessionExpired = true;
      } else {
        req.session.lastSeen = Date.now();
      }
    }
    req.session.cookie.maxAge = ms;
    next();
  });

  app.use(csrfProtection);
  app.use(loadUser);
  app.use(viewLocals);

  app.get('/health', async (req, res) => {
    try {
      await require('./database/pool').query('SELECT 1');
      res.json({ status: 'ok' });
    } catch (_) {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  // Public routes
  app.use(require('./modules/auth/routes'));
  app.use(require('./modules/settings/publicRoutes'));

  // Everything below requires an authenticated session
  app.use(requireAuth, noStore);
  app.use(require('./modules/dashboard/routes'));
  app.use('/account', require('./modules/auth/accountRoutes'));
  app.use('/users', require('./modules/users/routes'));
  app.use('/audit', require('./modules/audit/routes'));
  app.use('/settings', require('./modules/settings/routes'));
  app.use('/suppliers', require('./modules/suppliers/routes'));
  app.use('/customers', require('./modules/customers/routes'));
  app.use('/inventory', require('./modules/inventory/routes'));
  app.use('/purchasing', require('./modules/purchasing/routes'));
  app.use('/receiving', require('./modules/receiving/routes'));
  app.use('/production', require('./modules/production/routes'));
  app.use('/sales', require('./modules/sales/routes'));
  app.use('/payments', require('./modules/payments/routes'));
  app.use('/finance', require('./modules/payments/financeRoutes'));
  app.use('/expenses', require('./modules/expenses/routes'));
  app.use('/reports', require('./modules/reports/routes'));
  app.use('/notifications', require('./modules/notifications/routes'));
  app.use(require('./modules/search/routes'));
  app.use(require('./modules/attachments/routes'));
  app.use('/api', require('./modules/api/routes'));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp, createSessionStore };
