'use strict';

/** Receivables / payables views, aging, and manual supplier bills. */
const db = require('../../database/pool');
const sequence = require('../../services/sequenceService');
const audit = require('../../services/auditService');
const { Decimal, D, money } = require('../../utils/decimal');
const { NotFoundError, ValidationError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { addDays, diffDays } = require('../../utils/dates');

const BUCKETS = [['current', 'Current'], ['d1_30', '1–30 days'], ['d31_60', '31–60 days'], ['d61_90', '61–90 days'], ['d90', 'Over 90 days']];

function bucketFor(dueDate, asOf) {
  const days = diffDays(dueDate, asOf);
  if (days <= 0) return 'current';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90';
}

function aging(rows, asOf) {
  const totals = Object.fromEntries(BUCKETS.map(([k]) => [k, D(0)]));
  const byParty = new Map();
  for (const r of rows) {
    const b = bucketFor(r.due_date, asOf);
    r.bucket = b;
    r.days_overdue = Math.max(0, diffDays(r.due_date, asOf));
    totals[b] = totals[b].plus(r.balance);
    const key = r.party_id;
    if (!byParty.has(key)) byParty.set(key, { party_id: key, party_name: r.party_name, total: D(0), ...Object.fromEntries(BUCKETS.map(([k]) => [k, D(0)])) });
    const p = byParty.get(key);
    p[b] = p[b].plus(r.balance);
    p.total = p.total.plus(r.balance);
  }
  const fmt = (o) => Object.fromEntries(Object.entries(o).map(([k, val]) => [k, val instanceof Decimal ? money(val) : val]));
  return {
    rows,
    totals: fmt({ ...totals, total: Object.values(totals).reduce((a, x) => a.plus(x), D(0)) }),
    parties: [...byParty.values()].map(fmt).sort((a, b) => D(b.total).cmp(a.total)),
  };
}

async function receivables(asOf, customerId = null) {
  const rows = await db.query(
    `SELECT i.id, i.invoice_no AS doc_no, i.invoice_date AS doc_date, i.due_date, i.total_amount AS amount, (i.total_amount - i.amount_paid - i.amount_credited) AS balance,
       c.id AS party_id, c.name AS party_name, i.status
     FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.status IN ('OPEN','PARTIALLY_PAID') AND i.invoice_date <= ? ${customerId ? 'AND c.id = ?' : ''} ORDER BY i.due_date, i.id`,
    customerId ? [asOf, customerId] : [asOf]
  );
  return aging(rows, asOf);
}

async function payables(asOf, supplierId = null) {
  const rows = await db.query(
    `SELECT b.id, b.bill_no AS doc_no, b.bill_date AS doc_date, b.due_date, b.amount, (b.amount - b.amount_paid) AS balance, s.id AS party_id, s.name AS party_name, b.status
     FROM supplier_bills b JOIN suppliers s ON s.id = b.supplier_id
     WHERE b.status IN ('OPEN','PARTIALLY_PAID') AND b.bill_date <= ? ${supplierId ? 'AND s.id = ?' : ''} ORDER BY b.due_date, b.id`,
    supplierId ? [asOf, supplierId] : [asOf]
  );
  return aging(rows, asOf);
}

const billSchema = v.z.object({
  supplier_id: v.id('Supplier'),
  supplier_invoice_ref: v.optStr(50),
  bill_date: v.date('Bill date'),
  due_date: v.optDate('Due date'),
  amount: v.dec(2, { gt: 0, label: 'Amount' }),
  notes: v.str('Description', 255, 3),
});

/** Manual bill for non-receipt purchases (e.g. hauling, milling services, supplies on account). */
async function createBill(ctx, body) {
  const data = v.parse(billSchema, body);
  return db.withTransaction(async (tx) => {
    const s = await tx.queryOne('SELECT id, payment_terms_days, status FROM suppliers WHERE id = ?', [data.supplier_id]);
    if (!s || s.status !== 'ACTIVE') throw new ValidationError({ supplier_id: 'Choose an active supplier.' });
    const due = data.due_date || addDays(data.bill_date, Number(s.payment_terms_days || 0));
    if (due < data.bill_date) throw new ValidationError({ due_date: 'Due date cannot be before the bill date.' });
    const no = await sequence.next(tx, 'AP');
    const r = await tx.query('INSERT INTO supplier_bills (bill_no, supplier_id, supplier_invoice_ref, bill_date, due_date, amount, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [no, data.supplier_id, data.supplier_invoice_ref || null, data.bill_date, due, data.amount, data.notes, ctx.userId]);
    await audit.log(tx, ctx, { action: 'bill.created', entityType: 'supplier_bill', entityId: r.insertId, after: { bill_no: no, ...data, due_date: due } });
    return r.insertId;
  });
}

async function getBill(id) {
  const b = await db.queryOne(
    `SELECT b.*, s.name AS supplier_name, s.code AS supplier_code, g.receipt_no, u.full_name AS created_by_name FROM supplier_bills b JOIN suppliers s ON s.id = b.supplier_id
     LEFT JOIN goods_receipts g ON g.id = b.goods_receipt_id JOIN users u ON u.id = b.created_by WHERE b.id = ?`, [id]
  );
  if (!b) throw new NotFoundError('Bill');
  b.payments = await db.query('SELECT p.*, a.amount AS allocated FROM payment_allocations a JOIN payments p ON p.id = a.payment_id WHERE a.supplier_bill_id = ? ORDER BY p.id', [id]);
  return b;
}

module.exports = { BUCKETS, receivables, payables, createBill, getBill, bucketFor };
