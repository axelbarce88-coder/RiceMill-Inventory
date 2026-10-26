'use strict';

const express = require('express');
const svc = require('./purchaseService');
const suppliers = require('../suppliers/supplierService');
const products = require('../inventory/productService');
const stock = require('../inventory/stockService');
const attachments = require('../../services/attachmentService');
const audit = require('../../services/auditService');
const { uploadHandler } = require('../attachments/routes');
const { requirePermission } = require('../../middleware/auth');
const { idempotent } = require('../../middleware/idempotency');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError } = require('../../utils/errors');
const { today } = require('../../utils/dates');
const { toRows } = require('../../utils/validation');

const router = express.Router();
const C = (...extra) => [['Purchasing', '/purchasing'], ...extra];
router.param('id', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError('Purchase order'))));

async function lookups() {
  return {
    supplierOptions: await suppliers.options(),
    warehouses: await stock.warehouses(),
    productOptions: await products.options({ purchasable: true, classes: ['RAW_MATERIAL', 'SUPPLY', 'FINISHED_GOOD', 'BY_PRODUCT'] }),
  };
}

router.get('/', requirePermission('purchasing.view'), async (req, res) => {
  const { rows, pg } = await svc.list(req.query);
  res.page('purchasing/index', { title: 'Purchase orders', crumbs: C(), rows, pg });
});

router.get('/new', requirePermission('purchasing.create'), async (req, res) => {
  res.page('purchasing/form', { title: 'New purchase order', crumbs: C(['New']), po: null, ...(await lookups()),
    old: { order_date: today(), supplier_id: req.query.supplier_id || '', items: [{}] } });
});

router.post('/', requirePermission('purchasing.create'), async (req, res) => {
  try {
    const id = await svc.create(audit.actor(req), req.body);
    res.flashRedirect(`/purchasing/${id}`, 'Purchase order saved as draft.');
  } catch (err) {
    res.status(422).page('purchasing/form', { title: 'New purchase order', crumbs: C(['New']), po: null, ...(await lookups()), old: { ...req.body, items: toRows(req.body.items) }, errors: formErrors(err) });
  }
});

router.get('/:id', requirePermission('purchasing.view'), async (req, res) => {
  const po = await svc.get(req.params.id);
  res.page('purchasing/show', { title: po.po_no, crumbs: C([po.po_no]), po, files: await attachments.listFor('purchase_order', po.id) });
});

router.get('/:id/print', requirePermission('purchasing.view'), async (req, res) => {
  const po = await svc.get(req.params.id);
  res.page('purchasing/print', { title: po.po_no, crumbs: C([po.po_no, `/purchasing/${po.id}`], ['Print']), po });
});

router.get('/:id/edit', requirePermission('purchasing.create'), async (req, res) => {
  const po = await svc.get(req.params.id);
  res.page('purchasing/form', { title: `Edit ${po.po_no}`, crumbs: C([po.po_no, `/purchasing/${po.id}`], ['Edit']), po, ...(await lookups()), old: po });
});

router.post('/:id', requirePermission('purchasing.create'), async (req, res) => {
  const po = await svc.get(req.params.id);
  try {
    await svc.update(audit.actor(req), po.id, req.body);
    res.flashRedirect(`/purchasing/${po.id}`, 'Purchase order updated.');
  } catch (err) {
    res.status(422).page('purchasing/form', { title: `Edit ${po.po_no}`, crumbs: C([po.po_no, `/purchasing/${po.id}`], ['Edit']), po, ...(await lookups()), old: { ...req.body, items: toRows(req.body.items) }, errors: formErrors(err) });
  }
});

const transition = (perm, scope, fn, message) => [requirePermission(perm), idempotent(scope), async (req, res) => {
  try {
    const msg = await fn(req);
    res.flashRedirect(`/purchasing/${req.params.id}`, typeof msg === 'string' ? msg : message);
  } catch (err) {
    res.flashRedirect(`/purchasing/${req.params.id}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
}];

router.post('/:id/submit', ...transition('purchasing.create', 'po.submit', async (req) => {
  const s = await svc.submit(audit.actor(req), req.params.id);
  return s === 'APPROVED' ? 'Submitted and auto-approved (below the approval threshold).' : 'Submitted for approval.';
}));
router.post('/:id/approve', ...transition('purchasing.approve', 'po.approve', (req) => svc.decide(audit.actor(req), req.params.id, true, req.body.reason), 'Purchase order approved.'));
router.post('/:id/reject', ...transition('purchasing.approve', 'po.reject', (req) => svc.decide(audit.actor(req), req.params.id, false, req.body.reason), 'Purchase order rejected.'));
router.post('/:id/close', ...transition('purchasing.close', 'po.close', (req) => svc.close(audit.actor(req), req.params.id, req.body.reason), 'Purchase order closed.'));
router.post('/:id/cancel', ...transition('purchasing.close', 'po.cancel', (req) => svc.cancel(audit.actor(req), req.params.id, req.body.reason), 'Purchase order cancelled.'));
router.post('/:id/attachments', requirePermission('purchasing.create'), ...uploadHandler('purchase_order', (req) => svc.get(req.params.id), (req) => `/purchasing/${req.params.id}`));

module.exports = router;
