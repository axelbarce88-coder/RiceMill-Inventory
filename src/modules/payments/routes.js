'use strict';

const express = require('express');
const svc = require('./paymentService');
const customers = require('../customers/customerService');
const suppliers = require('../suppliers/supplierService');
const audit = require('../../services/auditService');
const { requirePermission } = require('../../middleware/auth');
const { idempotent } = require('../../middleware/idempotency');
const { sensitiveLimiter } = require('../../middleware/rateLimits');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError } = require('../../utils/errors');
const { today } = require('../../utils/dates');

const router = express.Router();
const C = (...extra) => [['Payments', '/payments'], ...extra];
router.param('id', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError('Payment'))));

router.get('/', requirePermission('payments.view'), async (req, res) => {
  const { rows, pg } = await svc.list(req.query);
  res.page('payments/index', { title: 'Payments', crumbs: C(), rows, pg });
});

// ---------- Customer receipts ----------
async function receiveForm(req, res, extra = {}) {
  const customerId = intParam((extra.old && extra.old.customer_id) || req.query.customer_id);
  const customer = customerId ? await customers.get(customerId).catch(() => null) : null;
  res.page('payments/receive', {
    title: 'Receive customer payment', crumbs: C(['Receive']), customerOptions: await customers.options(), customer,
    invoices: customer ? await svc.openInvoices(customer.id) : [], methods: svc.METHODS, old: { payment_date: today(), method: 'CASH', customer_id: customer ? customer.id : '' }, ...extra,
  });
}
router.get('/receive', requirePermission('payments.receive'), (req, res) => receiveForm(req, res));
router.post('/receive', requirePermission('payments.receive'), sensitiveLimiter, idempotent('payment.receive'), async (req, res) => {
  try {
    const p = await svc.receive(audit.actor(req), req.body);
    res.flashRedirect(`/payments/${p.id}`, p.duplicate ? `This payment was already recorded as ${p.payment_no}.` : `Payment ${p.no} recorded.`, p.duplicate ? 'info' : 'success');
  } catch (err) {
    res.status(422);
    await receiveForm(req, res, { old: req.body, errors: formErrors(err) });
  }
});

// ---------- Supplier payments ----------
async function disburseForm(req, res, extra = {}) {
  const supplierId = intParam((extra.old && extra.old.supplier_id) || req.query.supplier_id);
  const supplier = supplierId ? await suppliers.get(supplierId).catch(() => null) : null;
  res.page('payments/disburse', {
    title: 'Pay supplier', crumbs: C(['Pay supplier']), supplierOptions: await suppliers.options(), supplier,
    bills: supplier ? await svc.openBills(supplier.id) : [], methods: svc.METHODS, old: { payment_date: today(), method: 'CASH', supplier_id: supplier ? supplier.id : '' }, ...extra,
  });
}
router.get('/disburse', requirePermission('payments.disburse'), (req, res) => disburseForm(req, res));
router.post('/disburse', requirePermission('payments.disburse'), sensitiveLimiter, idempotent('payment.disburse'), async (req, res) => {
  try {
    const p = await svc.disburse(audit.actor(req), req.body);
    res.flashRedirect(`/payments/${p.id}`, p.duplicate ? `This payment was already recorded as ${p.payment_no}.` : `Payment voucher ${p.no} recorded.`, p.duplicate ? 'info' : 'success');
  } catch (err) {
    res.status(422);
    await disburseForm(req, res, { old: req.body, errors: formErrors(err) });
  }
});

// ---------- Customer refunds ----------
async function refundForm(req, res, extra = {}) {
  const customerId = intParam((extra.old && extra.old.customer_id) || req.query.customer_id);
  const customer = customerId ? await customers.get(customerId).catch(() => null) : null;
  res.page('payments/refund', { title: 'Refund customer credit', crumbs: C(['Refund']), customerOptions: await customers.options(), customer, methods: svc.METHODS,
    old: { payment_date: today(), method: 'CASH', customer_id: customer ? customer.id : '' }, ...extra });
}
router.get('/refund', requirePermission('payments.disburse'), (req, res) => refundForm(req, res));
router.post('/refund', requirePermission('payments.disburse'), sensitiveLimiter, idempotent('payment.refund'), async (req, res) => {
  try {
    const p = await svc.refund(audit.actor(req), req.body);
    res.flashRedirect(`/payments/${p.id}`, `Refund ${p.no || p.payment_no} recorded.`);
  } catch (err) {
    res.status(422);
    await refundForm(req, res, { old: req.body, errors: formErrors(err) });
  }
});

router.get('/:id', requirePermission('payments.view'), async (req, res) => {
  const p = await svc.get(req.params.id);
  res.page('payments/show', { title: p.payment_no, crumbs: C([p.payment_no]), p });
});

router.post('/:id/void', requirePermission('payments.void'), sensitiveLimiter, idempotent('payment.void'), async (req, res) => {
  try {
    await svc.voidPayment(audit.actor(req), req.params.id, req.body.reason);
    res.flashRedirect(`/payments/${req.params.id}`, 'Payment voided and its allocations reversed.');
  } catch (err) {
    res.flashRedirect(`/payments/${req.params.id}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
});

module.exports = router;
