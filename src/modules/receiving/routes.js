'use strict';

const express = require('express');
const svc = require('./receivingService');
const calc = require('./receivingCalc');
const purchasing = require('../purchasing/purchaseService');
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
const C = (...extra) => [['Palay receiving', '/receiving'], ...extra];
router.param('id', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError('Receipt'))));

async function formData() {
  return {
    supplierOptions: await suppliers.options(),
    warehouses: await stock.warehouses(),
    productOptions: await products.options({ purchasable: true, classes: ['RAW_MATERIAL'] }),
    openPos: await purchasing.openForReceiving(),
    rules: await calc.currentRules(),
  };
}

router.get('/', requirePermission('receiving.view'), async (req, res) => {
  const { rows, pg } = await svc.list(req.query);
  res.page('receiving/index', { title: 'Palay receiving', crumbs: C(), rows, pg });
});

router.get('/new', requirePermission('receiving.create'), async (req, res) => {
  const fromPo = intParam(req.query.po_id) ? await svc.prefillFromPo(Number(req.query.po_id)) : null;
  res.page('receiving/form', { title: 'Receive palay delivery', crumbs: C(['New']), gr: null, ...(await formData()),
    old: { receipt_date: today(), ...(fromPo || { items: [{ tare_kg: '0', rejected_kg: '0' }] }) } });
});

router.post('/', requirePermission('receiving.create'), async (req, res) => {
  try {
    const id = await svc.saveDraft(audit.actor(req), req.body);
    res.flashRedirect(`/receiving/${id}`, 'Receipt saved as draft. Review the deductions, then confirm to post inventory.');
  } catch (err) {
    res.status(422).page('receiving/form', { title: 'Receive palay delivery', crumbs: C(['New']), gr: null, ...(await formData()), old: { ...req.body, items: toRows(req.body.items) }, errors: formErrors(err) });
  }
});

router.get('/:id', requirePermission('receiving.view'), async (req, res) => {
  const gr = await svc.get(req.params.id);
  res.page('receiving/show', { title: gr.receipt_no, crumbs: C([gr.receipt_no]), gr, files: await attachments.listFor('goods_receipt', gr.id) });
});

router.get('/:id/print', requirePermission('receiving.view'), async (req, res) => {
  const gr = await svc.get(req.params.id);
  res.page('receiving/print', { title: `Receiving receipt ${gr.receipt_no}`, crumbs: C([gr.receipt_no, `/receiving/${gr.id}`], ['Print']), gr });
});

router.get('/:id/edit', requirePermission('receiving.create'), async (req, res) => {
  const gr = await svc.get(req.params.id);
  if (gr.status !== 'DRAFT') return res.flashRedirect(`/receiving/${gr.id}`, 'Only draft receipts can be edited.', 'error');
  return res.page('receiving/form', { title: `Edit ${gr.receipt_no}`, crumbs: C([gr.receipt_no, `/receiving/${gr.id}`], ['Edit']), gr, ...(await formData()), old: gr });
});

router.post('/:id', requirePermission('receiving.create'), async (req, res) => {
  const gr = await svc.get(req.params.id);
  try {
    await svc.saveDraft(audit.actor(req), req.body, gr.id);
    res.flashRedirect(`/receiving/${gr.id}`, 'Draft receipt updated.');
  } catch (err) {
    res.status(422).page('receiving/form', { title: `Edit ${gr.receipt_no}`, crumbs: C([gr.receipt_no, `/receiving/${gr.id}`], ['Edit']), gr, ...(await formData()), old: { ...req.body, items: toRows(req.body.items) }, errors: formErrors(err) });
  }
});

router.post('/:id/confirm', requirePermission('receiving.confirm'), idempotent('receipt.confirm'), async (req, res) => {
  try {
    const r = await svc.confirm(audit.actor(req), req.params.id);
    res.flashRedirect(`/receiving/${req.params.id}`, `Receipt ${r.receiptNo} confirmed: stock posted${r.billId ? ' and supplier bill created' : ''}.`);
  } catch (err) {
    res.flashRedirect(`/receiving/${req.params.id}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
});

router.post('/:id/cancel', requirePermission('receiving.create'), async (req, res) => {
  try {
    await svc.cancel(audit.actor(req), req.params.id, req.body.reason);
    res.flashRedirect(`/receiving/${req.params.id}`, 'Draft receipt cancelled.');
  } catch (err) {
    res.flashRedirect(`/receiving/${req.params.id}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
});

router.post('/:id/attachments', requirePermission('receiving.create'), ...uploadHandler('goods_receipt', (req) => svc.get(req.params.id), (req) => `/receiving/${req.params.id}`));

module.exports = router;
