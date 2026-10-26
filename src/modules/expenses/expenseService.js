'use strict';

/**
 * Expense vouchers: DRAFT -> PENDING_APPROVAL -> APPROVED -> PAID  (or REJECTED / CANCELLED).
 * Vouchers below approval.expense_threshold are auto-approved on submission (recorded as AUTO_APPROVED).
 * Every decision is written to expense_approvals and the audit trail. Preparers cannot approve their own
 * vouchers unless approval.allow_self_approval is enabled.
 */
const db = require('../../database/pool');
const sequence = require('../../services/sequenceService');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const notifications = require('../../services/notificationService');
const payments = require('../payments/paymentService');
const { D } = require('../../utils/decimal');
const { NotFoundError, ValidationError, ConflictError, ForbiddenError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');
const { resolveRange } = require('../../utils/dates');

const schema = v.z.object({
  expense_date: v.date('Date'),
  category_id: v.id('Category'),
  description: v.str('Description', 255, 3),
  payee: v.str('Payee', 150),
  amount: v.dec(2, { gt: 0, label: 'Amount' }),
  payment_method: v.enumOf(['CASH', 'BANK_TRANSFER', 'CHECK', 'GCASH', 'MAYA', 'OTHER'], 'Payment method'),
  reference_no: v.optStr(60),
});

async function lock(tx, id, allowed) {
  const e = await tx.queryOne('SELECT * FROM expenses WHERE id = ? FOR UPDATE', [id]);
  if (!e) throw new NotFoundError('Expense');
  if (allowed && !allowed.includes(e.status)) throw new ConflictError(`Voucher ${e.voucher_no} is ${e.status.replace(/_/g, ' ').toLowerCase()}; this action is not allowed.`);
  return e;
}

async function checkCategory(tx, id) {
  const c = await tx.queryOne('SELECT is_active FROM expense_categories WHERE id = ?', [id]);
  if (!c || !Number(c.is_active)) throw new ValidationError({ category_id: 'Choose an active category.' });
}

async function create(ctx, body) {
  const data = v.parse(schema, body);
  return db.withTransaction(async (tx) => {
    await checkCategory(tx, data.category_id);
    const no = await sequence.next(tx, 'EV');
    const r = await tx.query(
      'INSERT INTO expenses (voucher_no, expense_date, category_id, description, payee, amount, payment_method, reference_no, prepared_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [no, data.expense_date, data.category_id, data.description, data.payee, data.amount, data.payment_method, data.reference_no || null, ctx.userId]
    );
    await audit.log(tx, ctx, { action: 'expense.created', entityType: 'expense', entityId: r.insertId, after: { voucher_no: no, ...data } });
    return r.insertId;
  });
}

async function update(ctx, id, body) {
  const data = v.parse(schema, body);
  await db.withTransaction(async (tx) => {
    const e = await lock(tx, id, ['DRAFT', 'REJECTED']);
    await checkCategory(tx, data.category_id);
    await tx.query("UPDATE expenses SET expense_date = ?, category_id = ?, description = ?, payee = ?, amount = ?, payment_method = ?, reference_no = ?, status = 'DRAFT' WHERE id = ?",
      [data.expense_date, data.category_id, data.description, data.payee, data.amount, data.payment_method, data.reference_no || null, id]);
    await audit.log(tx, ctx, { action: 'expense.updated', entityType: 'expense', entityId: id, before: e, after: data });
  });
}

async function submit(ctx, id) {
  const status = await db.withTransaction(async (tx) => {
    const e = await lock(tx, id, ['DRAFT']);
    const threshold = await settings.getNumber('approval.expense_threshold', '0');
    if (D(e.amount).lt(threshold)) {
      await tx.query("UPDATE expenses SET status = 'APPROVED', approved_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
      await tx.query("INSERT INTO expense_approvals (expense_id, decision, decided_by, comments) VALUES (?, 'AUTO_APPROVED', ?, ?)", [id, ctx.userId, `Below approval threshold of ${threshold}`]);
      await audit.log(tx, ctx, { action: 'expense.auto_approved', entityType: 'expense', entityId: id, reason: `Amount ${e.amount} below threshold ${threshold}` });
      return 'APPROVED';
    }
    await tx.query("UPDATE expenses SET status = 'PENDING_APPROVAL' WHERE id = ?", [id]);
    await tx.query("INSERT INTO expense_approvals (expense_id, decision, decided_by) VALUES (?, 'SUBMITTED', ?)", [id, ctx.userId]);
    await audit.log(tx, ctx, { action: 'expense.submitted', entityType: 'expense', entityId: id });
    return 'PENDING_APPROVAL';
  });
  notifications.scanPendingApprovals().catch(() => {});
  return status;
}

async function decide(ctx, id, approve, comments) {
  if (!approve && (!comments || String(comments).trim().length < 3)) throw new ValidationError({ reason: 'A reason is required to reject.' });
  await db.withTransaction(async (tx) => {
    const e = await lock(tx, id, ['PENDING_APPROVAL']);
    if (!(await settings.get('approval.allow_self_approval', false)) && Number(e.prepared_by) === Number(ctx.userId)) throw new ForbiddenError('You cannot approve or reject a voucher you prepared.');
    await tx.query(`UPDATE expenses SET status = ?, approved_by = ?, approved_at = UTC_TIMESTAMP() WHERE id = ?`, [approve ? 'APPROVED' : 'REJECTED', ctx.userId, id]);
    await tx.query('INSERT INTO expense_approvals (expense_id, decision, decided_by, comments) VALUES (?, ?, ?, ?)', [id, approve ? 'APPROVED' : 'REJECTED', ctx.userId, comments ? String(comments).slice(0, 255) : null]);
    await audit.log(tx, ctx, { action: approve ? 'expense.approved' : 'expense.rejected', entityType: 'expense', entityId: id, reason: comments || null, approvedBy: ctx.userId, after: { amount: e.amount } });
  });
  notifications.scanPendingApprovals().catch(() => {});
}

async function pay(ctx, id, body) {
  const data = v.parse(v.z.object({ paid_date: v.date('Payment date'), reference_no: v.optStr(60) }), body);
  return db.withTransaction(async (tx) => {
    const e = await lock(tx, id, ['APPROVED']);
    const p = await payments.payExpenseInTx(tx, ctx, e, { date: data.paid_date, reference: data.reference_no });
    await tx.query("UPDATE expenses SET status = 'PAID', paid_by = ?, paid_at = UTC_TIMESTAMP(), payment_id = ? WHERE id = ?", [ctx.userId, p.id, id]);
    await audit.log(tx, ctx, { action: 'expense.paid', entityType: 'expense', entityId: id, after: { payment_no: p.no, amount: e.amount } });
    return p;
  });
}

async function cancel(ctx, id, reason) {
  if (!reason || String(reason).trim().length < 3) throw new ValidationError({ reason: 'A reason is required.' });
  await db.withTransaction(async (tx) => {
    await lock(tx, id, ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED']);
    await tx.query("UPDATE expenses SET status = 'CANCELLED' WHERE id = ?", [id]);
    await tx.query("INSERT INTO expense_approvals (expense_id, decision, decided_by, comments) VALUES (?, 'CANCELLED', ?, ?)", [id, ctx.userId, String(reason).slice(0, 255)]);
    await audit.log(tx, ctx, { action: 'expense.cancelled', entityType: 'expense', entityId: id, reason });
  });
  notifications.scanPendingApprovals().catch(() => {});
}

async function get(id) {
  const e = await db.queryOne(
    `SELECT e.*, c.name AS category_name, pu.full_name AS prepared_by_name, au.full_name AS approved_by_name, xu.full_name AS paid_by_name, p.payment_no
     FROM expenses e JOIN expense_categories c ON c.id = e.category_id JOIN users pu ON pu.id = e.prepared_by LEFT JOIN users au ON au.id = e.approved_by
     LEFT JOIN users xu ON xu.id = e.paid_by LEFT JOIN payments p ON p.id = e.payment_id WHERE e.id = ?`, [id]
  );
  if (!e) throw new NotFoundError('Expense');
  e.approvals = await db.query('SELECT a.*, u.full_name FROM expense_approvals a JOIN users u ON u.id = a.decided_by WHERE a.expense_id = ? ORDER BY a.id', [id]);
  return e;
}

async function list(query, tz) {
  const r = resolveRange(query, tz, 'month');
  const l = parseList(query, { sorts: { no: 'e.voucher_no', date: 'e.expense_date, e.id', amount: 'e.amount' }, defaultSort: 'date' });
  const where = ['e.expense_date BETWEEN ? AND ?'];
  const params = [r.from, r.to];
  if (l.q) { where.push('(e.voucher_no LIKE ? OR e.payee LIKE ? OR e.description LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q)); }
  if (['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED'].includes(query.status)) { where.push('e.status = ?'); params.push(query.status); }
  if (/^\d+$/.test(query.category_id || '')) { where.push('e.category_id = ?'); params.push(Number(query.category_id)); }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c, total }] = await db.query(`SELECT COUNT(*) AS c, COALESCE(SUM(CASE WHEN e.status IN ('APPROVED','PAID') THEN e.amount END), 0) AS total FROM expenses e ${w}`, params);
  const rows = await db.query(`SELECT e.*, c.name AS category_name, u.full_name AS prepared_by_name FROM expenses e JOIN expense_categories c ON c.id = e.category_id
    JOIN users u ON u.id = e.prepared_by ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params);
  return { rows, pg: pageInfo(l, Number(c)), r, total };
}

async function categories() {
  return db.query('SELECT id, name FROM expense_categories WHERE is_active = 1 ORDER BY name');
}

module.exports = { create, update, submit, decide, pay, cancel, get, list, categories };
