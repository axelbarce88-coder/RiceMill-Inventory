'use strict';

const express = require('express');
const svc = require('./dashboardService');
const settings = require('../../services/settingsService');
const { buildNav } = require('../../config/navigation');

const router = express.Router();

router.get('/', async (req, res) => {
  // Users without dashboard access land on the first page they are allowed to open.
  if (!req.user.permissions.has('dashboard.view')) {
    const nav = buildNav(res.locals.can);
    const first = nav.length ? nav[0].href || nav[0].children[0].href : '/account';
    return res.redirect(first === '/' ? '/account' : first);
  }
  const tz = await settings.get('locale.timezone', 'Asia/Manila');
  const d = await svc.summary(req.query, tz, req.user.permissions);
  return res.page('dashboard/index', { title: 'Dashboard', crumbs: [['Dashboard']], d, scripts: ['/public/vendor/chart.umd.js', '/public/js/dashboard.js'] });
});

module.exports = router;
