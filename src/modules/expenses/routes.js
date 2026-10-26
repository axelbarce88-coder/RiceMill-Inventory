'use strict';

const express = require('express');
const svc = require('./expenseService');
const attachments = require('../../services/attachmentService');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const { uploadHandler } = require('../attachments/routes');
const { requirePermission } = require('../../middleware/auth');
const { idempotent } = require('../../middleware/idempotency');
const { sensitiveLimiter } = require('../../middleware/rateLimits');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError } = require('../../utils/errors');
const { today } = require('../../utils/dates');

const router = express.Router();
const C = (...extra) => [['Finance'], ['Expenses', '/expenses'], ...extra];
const METHODS = ['CASH', 'BANK_TRANSFER', 'CHECK', 'GCASH', 'MAYA', 'OTHER'];
router.param('id', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError('Expense'))));

const tz = () => settings.get('locale.timezone', 'Asia/Manila');

router.get('/', requirePermission('expenses.view'), async (req, res) => {
  const { rows, pg, r, total } = await svc.list(req.query, await tz());
  res.page('expenses/index', { title: 'Expenses', crumbs: C(), rows, pg, r, total, categories: await svc.categories() });
});

async function form(res, { e = null, old, errors = {}, status = 200 }) {
  res.status(status).page('expenses/form', {
    title: e ? `Edit ${e.voucher_no}` : 'New expense voucher',
    crumbs: e ? C([e.voucher_no, `/expenses/${e.id}`], ['Edit']) : C(['New']),
    e, old, errors, methods: METHODS, categories: await svc.categories(),
    threshold: await settings.get('approval.expense_threshold', '0'),
  });
}

router.get('/new', requirePermission('expenses.create'), async (req, res) => form(res, { old: { expense_date: today(await tz()), payment_method: 'CASH' } }));

router.post('/', requirePermission('expenses.create'), async (req, res) => {
  try {
    const id = await svc.create(audit.actor(req), req.body);
    res.flashRedirect(`/expenses/${id}`, 'Expense voucher saved as draft. Attach the receipt, then submit it for approval.');
  } catch (err) {
    await form(res, { old: req.body, errors: formErrors(err), status: 422 });
  }
});

router.get('/:id', requirePermission('expenses.view'), async (req, res) => {
  const e = await svc.get(req.params.id);
  res.page('expenses/show', { title: e.voucher_no, crumbs: C([e.voucher_no]), e, files: await attachments.listFor('expense', e.id), todayDate: today(await tz()) });
});

router.get('/:id/edit', requirePermission('expenses.create'), async (req, res) => {
  const e = await svc.get(req.params.id);
  await form(res, { e, old: e });
});

router.post('/:id', requirePermission('expenses.create'), async (req, res) => {
  const e = await svc.get(req.params.id);
  try {
    await svc.update(audit.actor(req), e.id, req.body);
    res.flashRedirect(`/expenses/${e.id}`, 'Expense voucher updated.');
  } catch (err) {
    await form(res, { e, old: req.body, errors: formErrors(err), status: 422 });
  }
});

const transition = (perm, scope, fn, message, ...extra) => [requirePermission(perm), ...extra, idempotent(scope), async (req, res) => {
  try {
    const msg = await fn(req);
    res.flashRedirect(`/expenses/${req.params.id}`, typeof msg === 'string' ? msg : message);
  } catch (err) {
    res.flashRedirect(`/expenses/${req.params.id}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
}];

router.post('/:id/submit', ...transition('expenses.create', 'expense.submit', async (req) => {
  const s = await svc.submit(audit.actor(req), req.params.id);
  return s === 'APPROVED' ? 'Submitted and auto-approved (below the approval threshold).' : 'Submitted for approval.';
}));
router.post('/:id/approve', ...transition('expenses.approve', 'expense.approve', (req) => svc.decide(audit.actor(req), req.params.id, true, req.body.reason), 'Expense approved.'));
router.post('/:id/reject', ...transition('expenses.approve', 'expense.reject', (req) => svc.decide(audit.actor(req), req.params.id, false, req.body.reason), 'Expense rejected.'));
router.post('/:id/pay', ...transition('expenses.pay', 'expense.pay', async (req) => {
  const p = await svc.pay(audit.actor(req), req.params.id, req.body);
  return `Paid. Payment voucher ${p.no} recorded.`;
}, null, sensitiveLimiter));
router.post('/:id/cancel', ...transition('expenses.create', 'expense.cancel', (req) => svc.cancel(audit.actor(req), req.params.id, req.body.reason), 'Expense voucher cancelled.'));
router.post('/:id/attachments', requirePermission('expenses.create'), ...uploadHandler('expense', (req) => svc.get(req.params.id), (req) => `/expenses/${req.params.id}`));

module.exports = router;
