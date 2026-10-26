'use strict';

const express = require('express');
const fin = require('./financeService');
const suppliers = require('../suppliers/supplierService');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const { requirePermission } = require('../../middleware/auth');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError } = require('../../utils/errors');
const { today, isValidDate } = require('../../utils/dates');

const router = express.Router();
router.param('id', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError('Bill'))));

const asOfDate = async (req) => (isValidDate(req.query.as_of) ? req.query.as_of : today(await settings.get('locale.timezone', 'Asia/Manila')));

router.get('/receivables', requirePermission('finance.view'), async (req, res) => {
  const asOf = await asOfDate(req);
  res.page('finance/aging', { title: 'Accounts receivable', crumbs: [['Finance'], ['Receivables']], kind: 'AR', asOf, buckets: fin.BUCKETS, data: await fin.receivables(asOf) });
});

router.get('/payables', requirePermission('finance.view'), async (req, res) => {
  const asOf = await asOfDate(req);
  res.page('finance/aging', { title: 'Accounts payable', crumbs: [['Finance'], ['Payables']], kind: 'AP', asOf, buckets: fin.BUCKETS, data: await fin.payables(asOf) });
});

router.get('/payables/new', requirePermission('payments.disburse'), async (req, res) => {
  res.page('finance/bill-form', { title: 'New supplier bill', crumbs: [['Finance'], ['Payables', '/finance/payables'], ['New bill']], supplierOptions: await suppliers.options(), old: { bill_date: today(), supplier_id: req.query.supplier_id || '' } });
});

router.post('/payables', requirePermission('payments.disburse'), async (req, res) => {
  try {
    const id = await fin.createBill(audit.actor(req), req.body);
    res.flashRedirect(`/finance/payables/${id}`, 'Supplier bill recorded.');
  } catch (err) {
    res.status(422).page('finance/bill-form', { title: 'New supplier bill', crumbs: [['Finance'], ['Payables', '/finance/payables'], ['New bill']], supplierOptions: await suppliers.options(), old: req.body, errors: formErrors(err) });
  }
});

router.get('/payables/:id', requirePermission('finance.view'), async (req, res) => {
  const b = await fin.getBill(req.params.id);
  res.page('finance/bill', { title: b.bill_no, crumbs: [['Finance'], ['Payables', '/finance/payables'], [b.bill_no]], b });
});

module.exports = router;
