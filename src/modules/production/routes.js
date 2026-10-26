'use strict';

const express = require('express');
const svc = require('./productionService');
const stock = require('../inventory/stockService');
const attachments = require('../../services/attachmentService');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const { uploadHandler } = require('../attachments/routes');
const { requirePermission } = require('../../middleware/auth');
const { idempotent } = require('../../middleware/idempotency');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError } = require('../../utils/errors');
const { today } = require('../../utils/dates');
const { toRows } = require('../../utils/validation');

const router = express.Router();
const C = (...extra) => [['Production', '/production'], ...extra];
router.param('id', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError('Production batch'))));

const formData = async () => ({ ...(await svc.lookups()), warehouses: await stock.warehouses(), shifts: svc.SHIFTS });

async function showPage(req, res, extra = {}) {
  const b = await svc.get(req.params.id);
  res.page('production/show', {
    title: b.batch_no, crumbs: C([b.batch_no]), b, files: await attachments.listFor('production_batch', b.id),
    outputProducts: (await svc.lookups()).outputProducts, tolerance: await settings.getNumber('production.loss_tolerance_pct', '2'),
    old: { outputs: b.outputs.length ? b.outputs : [{ output_type: 'MAIN' }, { output_type: 'BROKEN' }, { output_type: 'BY_PRODUCT' }, { output_type: 'BY_PRODUCT' }], output_moisture_pct: b.output_moisture_pct },
    ...extra,
  });
}

router.get('/', requirePermission('production.view'), async (req, res) => {
  const { rows, pg } = await svc.list(req.query);
  res.page('production/index', { title: 'Production batches', crumbs: C(), rows, pg, operators: (await svc.lookups()).operators });
});

router.get('/new', requirePermission('production.manage'), async (req, res) => {
  res.page('production/form', { title: 'Schedule production batch', crumbs: C(['New']), b: null, ...(await formData()), old: { production_date: today(), shift: 'MORNING', operator_id: req.user.id, inputs: [{}] } });
});

router.post('/', requirePermission('production.manage'), async (req, res) => {
  try {
    const id = await svc.schedule(audit.actor(req), req.body);
    res.flashRedirect(`/production/${id}`, 'Batch scheduled. No stock moves until the batch is completed.');
  } catch (err) {
    res.status(422).page('production/form', { title: 'Schedule production batch', crumbs: C(['New']), b: null, ...(await formData()), old: { ...req.body, inputs: toRows(req.body.inputs) }, errors: formErrors(err) });
  }
});

router.get('/:id', requirePermission('production.view'), (req, res) => showPage(req, res));

router.get('/:id/print', requirePermission('production.view'), async (req, res) => {
  const b = await svc.get(req.params.id);
  res.page('production/print', { title: `Batch report ${b.batch_no}`, crumbs: C([b.batch_no, `/production/${b.id}`], ['Report']), b });
});

router.get('/:id/edit', requirePermission('production.manage'), async (req, res) => {
  const b = await svc.get(req.params.id);
  res.page('production/form', { title: `Edit ${b.batch_no}`, crumbs: C([b.batch_no, `/production/${b.id}`], ['Edit']), b, ...(await formData()), old: b });
});

router.post('/:id', requirePermission('production.manage'), async (req, res) => {
  const b = await svc.get(req.params.id);
  try {
    await svc.schedule(audit.actor(req), req.body, b.id);
    res.flashRedirect(`/production/${b.id}`, 'Batch updated.');
  } catch (err) {
    res.status(422).page('production/form', { title: `Edit ${b.batch_no}`, crumbs: C([b.batch_no, `/production/${b.id}`], ['Edit']), b, ...(await formData()), old: { ...req.body, inputs: toRows(req.body.inputs) }, errors: formErrors(err) });
  }
});

router.post('/:id/outputs', requirePermission('production.manage'), async (req, res) => {
  try {
    const bal = await svc.saveOutputs(audit.actor(req), req.params.id, req.body);
    res.flashRedirect(`/production/${req.params.id}`, bal.review_required ? `Outputs saved. Unexplained loss ${bal.unexplained_loss_pct}% exceeds tolerance — manager review will be required.` : 'Outputs saved.', bal.review_required ? 'warning' : 'success');
  } catch (err) {
    await showPage(req, res.status(422), { old: { ...req.body, outputs: toRows(req.body.outputs) }, errors: formErrors(err) });
  }
});

const transition = (perm, scope, fn, message) => [requirePermission(perm), idempotent(scope), async (req, res) => {
  try {
    const out = await fn(req);
    res.flashRedirect(`/production/${req.params.id}`, typeof out === 'string' ? `${message} ${out}`.trim() : message);
  } catch (err) {
    res.flashRedirect(`/production/${req.params.id}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
}];

router.post('/:id/start', ...transition('production.manage', 'production.start', (req) => svc.start(audit.actor(req), req.params.id), 'Batch started.'));
router.post('/:id/inspection', ...transition('production.manage', 'production.inspection', (req) => svc.submitForInspection(audit.actor(req), req.params.id), 'Sent to quality inspection.'));
router.post('/:id/return', ...transition('production.inspect', 'production.return', (req) => svc.returnToProduction(audit.actor(req), req.params.id, req.body.reason), 'Batch returned to production for corrections.'));
router.post('/:id/quality', ...transition('production.inspect', 'production.qc', (req) => svc.addQualityCheck(audit.actor(req), req.params.id, req.body), 'Quality check recorded.'));
router.post('/:id/review', ...transition('production.review', 'production.review', (req) => svc.review(audit.actor(req), req.params.id, req.body.reason), 'Manager review recorded.'));
router.post('/:id/complete', ...transition('production.complete', 'production.complete', async (req) => { await svc.complete(audit.actor(req), req.params.id); return ''; }, 'Batch completed: palay consumed and outputs added to inventory.'));
router.post('/:id/close', ...transition('production.close', 'production.close', (req) => svc.close(audit.actor(req), req.params.id), 'Batch closed.'));
router.post('/:id/cancel', ...transition('production.close', 'production.cancel', (req) => svc.cancel(audit.actor(req), req.params.id, req.body.reason), 'Batch cancelled.'));
router.post('/:id/attachments', requirePermission('production.manage'), ...uploadHandler('production_batch', (req) => svc.get(req.params.id), (req) => `/production/${req.params.id}`));

module.exports = router;
