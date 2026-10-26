'use strict';

const express = require('express');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const { requirePermission } = require('../../middleware/auth');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError } = require('../../utils/errors');
const { resolveRange } = require('../../utils/dates');

/** Routes shared by /suppliers and /customers. `kind` is 'supplier' or 'customer'. */
function partyRoutes({ svc, kind, base, title, viewPerm, managePerm, types }) {
  const router = express.Router();
  const label = kind === 'supplier' ? 'Supplier' : 'Customer';
  const crumbs = (...extra) => [[title, base], ...extra];
  const common = { kind, base, label, title, types };

  router.param('id', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError(label))));

  router.get('/', requirePermission(viewPerm), async (req, res) => {
    const { rows, pg } = await svc.list(req.query);
    res.page('parties/index', { ...common, title, crumbs: crumbs(), rows, pg });
  });

  router.get('/new', requirePermission(managePerm), async (req, res) => {
    const terms = await settings.get('sales.default_terms_days', '30');
    res.page('parties/form', { ...common, title: `New ${label.toLowerCase()}`, crumbs: crumbs([`New ${label.toLowerCase()}`]), record: null,
      old: { status: 'ACTIVE', payment_terms_days: kind === 'customer' ? terms : '0', [`${kind}_type`]: types[0] } });
  });

  router.post('/', requirePermission(managePerm), async (req, res) => {
    try {
      const id = await svc.create(audit.actor(req), req.body);
      res.flashRedirect(`${base}/${id}`, `${label} created.`);
    } catch (err) {
      res.status(422).page('parties/form', { ...common, title: `New ${label.toLowerCase()}`, crumbs: crumbs([`New ${label.toLowerCase()}`]), record: null, old: req.body, errors: formErrors(err) });
    }
  });

  router.get('/:id', requirePermission(viewPerm), async (req, res) => {
    const record = await svc.get(req.params.id);
    res.page('parties/show', { ...common, title: record.name, crumbs: crumbs([record.name]), record, summary: await svc.summary(record.id) });
  });

  router.get('/:id/statement', requirePermission(viewPerm), async (req, res) => {
    const record = await svc.get(req.params.id);
    const r = resolveRange({ range: req.query.range || 'year', from: req.query.from, to: req.query.to }, await settings.get('locale.timezone', 'Asia/Manila'), 'year');
    const st = await svc.statement(record.id, r.from, r.to);
    res.page('parties/statement', { ...common, title: `Statement · ${record.name}`, crumbs: crumbs([record.name, `${base}/${record.id}`], ['Statement']), record, st, r });
  });

  router.get('/:id/edit', requirePermission(managePerm), async (req, res) => {
    const record = await svc.get(req.params.id);
    res.page('parties/form', { ...common, title: `Edit ${record.name}`, crumbs: crumbs([record.name, `${base}/${record.id}`], ['Edit']), record, old: record });
  });

  router.post('/:id', requirePermission(managePerm), async (req, res) => {
    const record = await svc.get(req.params.id);
    try {
      await svc.update(audit.actor(req), record.id, req.body);
      res.flashRedirect(`${base}/${record.id}`, `${label} updated.`);
    } catch (err) {
      res.status(422).page('parties/form', { ...common, title: `Edit ${record.name}`, crumbs: crumbs([record.name, `${base}/${record.id}`], ['Edit']), record, old: req.body, errors: formErrors(err) });
    }
  });

  router.post('/:id/archive', requirePermission(managePerm), async (req, res) => {
    await svc.setArchived(audit.actor(req), req.params.id, true);
    res.flashRedirect(`${base}/${req.params.id}`, `${label} archived. History is preserved.`);
  });

  router.post('/:id/restore', requirePermission(managePerm), async (req, res) => {
    await svc.setArchived(audit.actor(req), req.params.id, false);
    res.flashRedirect(`${base}/${req.params.id}`, `${label} restored.`);
  });

  return router;
}

module.exports = { partyRoutes };
