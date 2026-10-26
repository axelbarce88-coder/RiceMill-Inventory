'use strict';

const crypto = require('crypto');
const fmt = require('../utils/format');
const settings = require('../services/settingsService');
const notifications = require('../services/notificationService');
const { buildNav } = require('../config/navigation');

/**
 * Shared view locals and res.page(view, locals): renders `view` and wraps it in the application layout.
 * All EJS output uses <%= %> (escaped) except the pre-rendered body/partials; user content is never
 * emitted with <%- %>.
 */
function viewLocals(req, res, next) {
  res.locals.fmt = fmt;
  res.locals.path = req.path;
  res.locals.query = req.query || {};
  res.locals.errors = {};
  res.locals.old = {};
  res.locals.newIdemKey = () => crypto.randomUUID();
  res.locals.flash = req.session ? req.session.flash : null;
  if (req.session) delete req.session.flash;

  res.page = async (view, locals = {}) => {
    const companyName = await settings.get('company.name', 'RiceMill Pro');
    const logo = await settings.get('company.logo', '');
    const tz = await settings.get('locale.timezone', 'Asia/Manila');
    let unread = 0;
    if (req.user) unread = await notifications.unreadCount(req.user);
    const shared = {
      ...locals,
      companyName,
      hasLogo: Boolean(logo),
      tz,
      unreadNotifications: unread,
      nav: req.user ? buildNav(res.locals.can) : [],
      title: locals.title || 'RiceMill Pro',
      crumbs: locals.crumbs || [],
    };
    const body = await new Promise((resolve, reject) => res.render(view, shared, (err, html) => (err ? reject(err) : resolve(html))));
    res.render(locals.layout || 'layouts/app', { ...shared, body });
  };

  /** Flash + redirect (303 so browsers follow with GET after POST). */
  res.flashRedirect = (url, message, type = 'success') => {
    req.session.flash = { type, message };
    res.redirect(303, url);
  };
  next();
}

module.exports = { viewLocals };
