'use strict';

/**
 * Payments in (customer receipts) and out (supplier payments, customer refunds, expenses).
 * - Every payment has a unique system number and, when the form supplies one, a unique idempotency key:
 *   resubmitting the same form returns the original payment instead of creating a duplicate.
 * - External references (check / transfer / e-wallet numbers) are unique per direction+method among POSTED payments.
 * - Allocations update invoice/bill paid amounts under row locks. Lock order: invoices/bills first, then customer.
 * - Payments are never deleted: voiding reverses allocations and credit balances, and keeps the record.
 * Bank credentials and card numbers are never collected or stored.
 */
const db = require('../../database/pool');
const sequence = require('../../services/sequenceService');
const audit = require('../../services/auditService');
const notifications = require('../../services/notificationService');
const { refreshInvoice } = require('../sales/salesStatus');
const { invoiceStatus } = require('../sales/salesStatus');
const { D, money, sum } = require('../../utils/decimal');
const { NotFoundError, ValidationError, ConflictError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');

const METHODS = ['CASH', 'BANK_TRANSFER', 'CHECK', 'GCASH', 'MAYA', 'OTHER'];

const baseSchema = {
  payment_date: v.date('Payment date'),
  method: v.enumOf([...METHODS, 'CUSTOMER_CREDIT'], 'Method'),
  reference_no: v.z.preprocess((x) => (typeof x === 'string' ? x.trim() || undefined : x), v.z.string().regex(/^[A-Za-z0-9\-/ ]{2,60}$/, 'Reference: letters, digits, dash or slash (2-60).').optional()),
  amount: v.dec(2, { gt: 0, label: 'Amount' }),
  notes: v.optStr(255),
  _idem: v.z.preprocess((x) => (typeof x === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(x) ? x : undefined), v.z.string().optional()),
};

const allocationsFrom = (body, prefix) => Object.entries(body || {})
  .filter(([k, val]) => k.startsWith(prefix) && String(val).trim() !== '')
  .map(([k, val]) => {
    const amount = String(val).trim();
    if (!/^\d{1,13}(\.\d{1,2})?$/.test(amount)) throw new ValidationError({ [k]: 'Allocation amounts must be numbers with at most 2 decimals.' });
    return { id: Number(k.slice(prefix.length)), amount };
  })
  .filter((a) => Number.isInteger(a.id) && D(a.amount).gt(0));

async function existingByKey(key) {
  if (!key) return null;
  return db.queryOne('SELECT id, payment_no FROM payments WHERE idempotency_key = ?', [key]);
}

function referenceRequired(method, ref) {
  if (['BANK_TRANSFER', 'CHECK', 'GCASH', 'MAYA'].includes(method) && !ref) throw new ValidationError({ reference_no: 'A reference number is required for this payment method.' });
}

async function insertPayment(tx, ctx, p) {
  const no = await sequence.next(tx, p.direction === 'IN' ? 'PR' : 'PV');
  const r = await tx.query(
    `INSERT INTO payments (payment_no, direction, payment_type, customer_id, supplier_id, expense_id, payment_date, method, reference_no, amount, allocated_amount, idempotency_key, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [no, p.direction, p.type, p.customerId || null, p.supplierId || null, p.expenseId || null, p.date, p.method, p.reference || null, p.amount, p.allocated, p.idem || null, p.notes || null, ctx.userId]
  );
  return { id: r.insertId, no };
}

/**
 * Customer receipt. Explicit allocations (alloc_<invoiceId>) or automatic oldest-first allocation.
 * Unallocated money becomes customer credit. Method CUSTOMER_CREDIT spends existing credit instead of cash.
 */
async function receiveInTx(tx, ctx, data, explicit) {
  referenceRequired(data.method, data.reference_no);
  const openInvoices = await tx.query(
    "SELECT * FROM invoices WHERE customer_id = ? AND status IN ('OPEN','PARTIALLY_PAID') ORDER BY due_date, id FOR UPDATE", [data.customer_id]
  );
  const customer = await tx.queryOne('SELECT * FROM customers WHERE id = ? FOR UPDATE', [data.customer_id]);
  if (!customer) throw new ValidationError({ customer_id: 'Choose a customer.' });

  const amount = D(data.amount);
  let plan = [];
  if (explicit.length) {
    for (const a of explicit) {
      const inv = openInvoices.find((i) => Number(i.id) === a.id);
      if (!inv) throw new ValidationError({ [`alloc_${a.id}`]: 'Invoice is not open for this customer.' });
      const bal = D(inv.total_amount).minus(inv.amount_paid).minus(inv.amount_credited);
      if (D(a.amount).gt(bal)) throw new ValidationError({ [`alloc_${a.id}`]: `${inv.invoice_no}: allocation exceeds the balance of ${money(bal)}.` });
      plan.push({ inv, amount: D(a.amount) });
    }
    if (sum(plan.map((p) => p.amount)).gt(amount)) throw new ValidationError({ amount: 'Allocations exceed the payment amount.' });
  } else {
    let left = amount;
    for (const inv of openInvoices) {
      if (left.lte(0)) break;
      const bal = D(inv.total_amount).minus(inv.amount_paid).minus(inv.amount_credited);
      if (bal.lte(0)) continue;
      const take = left.lt(bal) ? left : bal;
      plan.push({ inv, amount: take });
      left = left.minus(take);
    }
  }
  plan = plan.filter((p) => p.amount.gt(0));
  const allocated = sum(plan.map((p) => p.amount));
  const unallocated = amount.minus(allocated);

  if (data.method === 'CUSTOMER_CREDIT') {
    if (amount.gt(customer.credit_balance)) throw new ValidationError({ amount: `The customer's available credit is only ${money(customer.credit_balance)}.` });
    if (unallocated.gt(0)) throw new ValidationError({ amount: 'Credit applications must be fully allocated to invoices.' });
    await tx.query('UPDATE customers SET credit_balance = credit_balance - ? WHERE id = ?', [money(amount), customer.id]);
  } else if (unallocated.gt(0)) {
    await tx.query('UPDATE customers SET credit_balance = credit_balance + ? WHERE id = ?', [money(unallocated), customer.id]);
  }

  const pay = await insertPayment(tx, ctx, { direction: 'IN', type: 'CUSTOMER_RECEIPT', customerId: customer.id, date: data.payment_date, method: data.method,
    reference: data.reference_no, amount: money(amount), allocated: money(allocated), idem: data._idem, notes: data.notes });
  for (const p of plan) {
    await tx.query('INSERT INTO payment_allocations (payment_id, invoice_id, amount) VALUES (?, ?, ?)', [pay.id, p.inv.id, money(p.amount)]);
    await tx.query('UPDATE invoices SET amount_paid = amount_paid + ? WHERE id = ?', [money(p.amount), p.inv.id]);
    await refreshInvoice(tx, p.inv.id);
  }
  await audit.log(tx, ctx, { action: 'payment.received', entityType: 'payment', entityId: pay.id,
    after: { payment_no: pay.no, customer_id: customer.id, amount: money(amount), method: data.method, reference: data.reference_no, allocations: plan.map((p) => ({ invoice: p.inv.invoice_no, amount: money(p.amount) })), to_credit: money(unallocated) } });
  return pay;
}

async function receive(ctx, body) {
  const data = v.parse(v.z.object({ ...baseSchema, customer_id: v.id('Customer') }), body);
  const dup = await existingByKey(data._idem);
  if (dup) return { ...dup, duplicate: true };
  const explicit = allocationsFrom(body, 'alloc_');
  try {
    const pay = await db.withTransaction((tx) => receiveInTx(tx, ctx, data, explicit));
    notifications.scanOverdue().catch(() => {});
    return pay;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY' && /idempotency/.test(err.message)) return { ...(await existingByKey(data._idem)), duplicate: true };
    if (err.code === 'ER_DUP_ENTRY' && /active_reference/.test(err.message)) throw new ValidationError({ reference_no: 'A posted payment with this method and reference number already exists.' });
    throw err;
  }
}

/** Supplier payment: must be fully allocated to open bills (no supplier prepayments are tracked). */
async function disburse(ctx, body) {
  const data = v.parse(v.z.object({ ...baseSchema, supplier_id: v.id('Supplier'), method: v.enumOf(METHODS, 'Method') }), body);
  const dup = await existingByKey(data._idem);
  if (dup) return { ...dup, duplicate: true };
  referenceRequired(data.method, data.reference_no);
  const explicit = allocationsFrom(body, 'bill_');
  try {
    const pay = await db.withTransaction(async (tx) => {
      const bills = await tx.query("SELECT * FROM supplier_bills WHERE supplier_id = ? AND status IN ('OPEN','PARTIALLY_PAID') ORDER BY due_date, id FOR UPDATE", [data.supplier_id]);
      const amount = D(data.amount);
      let plan = [];
      if (explicit.length) {
        for (const a of explicit) {
          const b = bills.find((x) => Number(x.id) === a.id);
          if (!b) throw new ValidationError({ [`bill_${a.id}`]: 'Bill is not open for this supplier.' });
          const bal = D(b.amount).minus(b.amount_paid);
          if (D(a.amount).gt(bal)) throw new ValidationError({ [`bill_${a.id}`]: `${b.bill_no}: allocation exceeds the balance of ${money(bal)}.` });
          plan.push({ b, amount: D(a.amount) });
        }
      } else {
        let left = amount;
        for (const b of bills) {
          if (left.lte(0)) break;
          const bal = D(b.amount).minus(b.amount_paid);
          const take = left.lt(bal) ? left : bal;
          if (take.gt(0)) plan.push({ b, amount: take });
          left = left.minus(take);
        }
      }
      plan = plan.filter((p) => p.amount.gt(0));
      const allocated = sum(plan.map((p) => p.amount));
      if (!allocated.eq(amount)) throw new ValidationError({ amount: `Supplier payments must match open bills exactly. Allocated ${money(allocated)} of ${money(amount)}.` });
      const p = await insertPayment(tx, ctx, { direction: 'OUT', type: 'SUPPLIER_PAYMENT', supplierId: data.supplier_id, date: data.payment_date, method: data.method,
        reference: data.reference_no, amount: money(amount), allocated: money(allocated), idem: data._idem, notes: data.notes });
      for (const x of plan) {
        await tx.query('INSERT INTO payment_allocations (payment_id, supplier_bill_id, amount) VALUES (?, ?, ?)', [p.id, x.b.id, money(x.amount)]);
        const paid = D(x.b.amount_paid).plus(x.amount);
        await tx.query('UPDATE supplier_bills SET amount_paid = ?, status = ? WHERE id = ?', [money(paid), paid.gte(x.b.amount) ? 'PAID' : 'PARTIALLY_PAID', x.b.id]);
      }
      await audit.log(tx, ctx, { action: 'payment.disbursed', entityType: 'payment', entityId: p.id,
        after: { payment_no: p.no, supplier_id: data.supplier_id, amount: money(amount), method: data.method, reference: data.reference_no, bills: plan.map((x) => ({ bill: x.b.bill_no, amount: money(x.amount) })) } });
      return p;
    });
    notifications.scanOverdue().catch(() => {});
    return pay;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY' && /idempotency/.test(err.message)) return { ...(await existingByKey(data._idem)), duplicate: true };
    if (err.code === 'ER_DUP_ENTRY' && /active_reference/.test(err.message)) throw new ValidationError({ reference_no: 'A posted payment with this method and reference number already exists.' });
    throw err;
  }
}

/** Refund of customer credit (e.g. after a return on a paid invoice). */
async function refund(ctx, body) {
  const data = v.parse(v.z.object({ ...baseSchema, customer_id: v.id('Customer'), method: v.enumOf(METHODS, 'Method') }), body);
  const dup = await existingByKey(data._idem);
  if (dup) return { ...dup, duplicate: true };
  referenceRequired(data.method, data.reference_no);
  return db.withTransaction(async (tx) => {
    const c = await tx.queryOne('SELECT * FROM customers WHERE id = ? FOR UPDATE', [data.customer_id]);
    if (!c) throw new ValidationError({ customer_id: 'Choose a customer.' });
    if (D(data.amount).gt(c.credit_balance)) throw new ValidationError({ amount: `Refund exceeds the customer's credit balance of ${money(c.credit_balance)}.` });
    await tx.query('UPDATE customers SET credit_balance = credit_balance - ? WHERE id = ?', [data.amount, c.id]);
    const p = await insertPayment(tx, ctx, { direction: 'OUT', type: 'CUSTOMER_REFUND', customerId: c.id, date: data.payment_date, method: data.method, reference: data.reference_no,
      amount: data.amount, allocated: data.amount, idem: data._idem, notes: data.notes });
    await audit.log(tx, ctx, { action: 'payment.refunded', entityType: 'payment', entityId: p.id, after: { payment_no: p.no, customer_id: c.id, amount: data.amount } });
    return p;
  });
}

/** Pays an approved expense (called from the expense service inside its transaction). */
async function payExpenseInTx(tx, ctx, expense, { date, reference }) {
  return insertPayment(tx, ctx, { direction: 'OUT', type: 'EXPENSE', expenseId: expense.id, date, method: expense.payment_method, reference: reference || expense.reference_no,
    amount: expense.amount, allocated: expense.amount, notes: `Expense ${expense.voucher_no}` });
}

/** Voids a posted payment by reversing its effects. Requires a reason. */
async function voidPayment(ctx, id, reason) {
  if (!reason || String(reason).trim().length < 5) throw new ValidationError({ reason: 'Enter the reason for voiding (min. 5 characters).' });
  await db.withTransaction(async (tx) => {
    const p = await tx.queryOne('SELECT * FROM payments WHERE id = ? FOR UPDATE', [id]);
    if (!p) throw new NotFoundError('Payment');
    if (p.status !== 'POSTED') throw new ConflictError('This payment is already voided.');
    const allocs = await tx.query('SELECT * FROM payment_allocations WHERE payment_id = ? ORDER BY id', [id]);
    for (const a of allocs) {
      if (a.invoice_id) {
        const inv = await tx.queryOne('SELECT * FROM invoices WHERE id = ? FOR UPDATE', [a.invoice_id]);
        const paid = D(inv.amount_paid).minus(a.amount);
        const status = inv.status === 'VOID' ? 'VOID' : invoiceStatus(inv.total_amount, paid, inv.amount_credited);
        await tx.query('UPDATE invoices SET amount_paid = ?, status = ? WHERE id = ?', [money(paid), status, inv.id]);
        // A reopened invoice moves a completed order back to delivered.
        await tx.query("UPDATE sales_orders SET status = 'DELIVERED', completed_at = NULL WHERE id = ? AND status = 'COMPLETED'", [inv.sales_order_id]);
      } else if (a.supplier_bill_id) {
        const b = await tx.queryOne('SELECT * FROM supplier_bills WHERE id = ? FOR UPDATE', [a.supplier_bill_id]);
        const paid = D(b.amount_paid).minus(a.amount);
        await tx.query('UPDATE supplier_bills SET amount_paid = ?, status = ? WHERE id = ?', [money(paid), paid.lte(0) ? 'OPEN' : 'PARTIALLY_PAID', b.id]);
      }
    }
    if (p.customer_id) {
      const c = await tx.queryOne('SELECT credit_balance FROM customers WHERE id = ? FOR UPDATE', [p.customer_id]);
      let delta = D(0);
      if (p.payment_type === 'CUSTOMER_RECEIPT' && p.method === 'CUSTOMER_CREDIT') delta = D(p.amount);
      else if (p.payment_type === 'CUSTOMER_RECEIPT') delta = D(p.allocated_amount).minus(p.amount); // remove unallocated credit
      else if (p.payment_type === 'CUSTOMER_REFUND') delta = D(p.amount);
      if (D(c.credit_balance).plus(delta).lt(0)) throw new ConflictError('The credit created by this payment has already been used or refunded. Void the dependent transactions first.');
      if (!delta.isZero()) await tx.query('UPDATE customers SET credit_balance = credit_balance + ? WHERE id = ?', [money(delta), p.customer_id]);
    }
    if (p.expense_id) await tx.query("UPDATE expenses SET status = 'APPROVED', paid_at = NULL, paid_by = NULL, payment_id = NULL WHERE id = ? AND status = 'PAID'", [p.expense_id]);
    await tx.query("UPDATE payments SET status = 'VOIDED', voided_by = ?, voided_at = UTC_TIMESTAMP(), void_reason = ? WHERE id = ?", [ctx.userId, String(reason).slice(0, 255), id]);
    await audit.log(tx, ctx, { action: 'payment.voided', entityType: 'payment', entityId: id, reason, before: { status: 'POSTED', amount: p.amount }, after: { status: 'VOIDED' } });
  });
  notifications.scanOverdue().catch(() => {});
}

async function get(id) {
  const p = await db.queryOne(
    `SELECT p.*, c.name AS customer_name, s.name AS supplier_name, e.voucher_no, cu.full_name AS created_by_name, vu.full_name AS voided_by_name
     FROM payments p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN expenses e ON e.id = p.expense_id
     JOIN users cu ON cu.id = p.created_by LEFT JOIN users vu ON vu.id = p.voided_by WHERE p.id = ?`, [id]
  );
  if (!p) throw new NotFoundError('Payment');
  p.allocations = await db.query(
    `SELECT a.*, i.invoice_no, b.bill_no FROM payment_allocations a LEFT JOIN invoices i ON i.id = a.invoice_id LEFT JOIN supplier_bills b ON b.id = a.supplier_bill_id WHERE a.payment_id = ? ORDER BY a.id`, [id]
  );
  return p;
}

async function list(query) {
  const l = parseList(query, { sorts: { no: 'p.payment_no', date: 'p.payment_date, p.id', amount: 'p.amount' }, defaultSort: 'date' });
  const where = ['1=1'];
  const params = [];
  if (l.q) { where.push('(p.payment_no LIKE ? OR p.reference_no LIKE ? OR c.name LIKE ? OR s.name LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q), likeParam(l.q)); }
  if (['IN', 'OUT'].includes(query.direction)) { where.push('p.direction = ?'); params.push(query.direction); }
  if (['POSTED', 'VOIDED'].includes(query.status)) { where.push('p.status = ?'); params.push(query.status); }
  const w = `WHERE ${where.join(' AND ')}`;
  const join = 'FROM payments p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN expenses e ON e.id = p.expense_id';
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c ${join} ${w}`, params);
  const rows = await db.query(`SELECT p.*, c.name AS customer_name, s.name AS supplier_name, e.payee AS expense_payee ${join} ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params);
  return { rows, pg: pageInfo(l, Number(c)) };
}

async function openInvoices(customerId) {
  return db.query("SELECT *, (total_amount - amount_paid - amount_credited) AS balance FROM invoices WHERE customer_id = ? AND status IN ('OPEN','PARTIALLY_PAID') ORDER BY due_date, id", [customerId]);
}
async function openBills(supplierId) {
  return db.query("SELECT *, (amount - amount_paid) AS balance FROM supplier_bills WHERE supplier_id = ? AND status IN ('OPEN','PARTIALLY_PAID') ORDER BY due_date, id", [supplierId]);
}

module.exports = { METHODS, receive, receiveInTx, disburse, refund, payExpenseInTx, voidPayment, get, list, openInvoices, openBills, allocationsFrom };
