'use strict';

const db = require('../../database/pool');
const v = require('../../utils/validation');
const { factory } = require('../parties/partyService');
const { D } = require('../../utils/decimal');

const base = factory({
  table: 'customers', entity: 'Customer', typeColumn: 'customer_type', typeValues: ['WALK_IN', 'RETAIL', 'WHOLESALE', 'DISTRIBUTOR', 'INSTITUTIONAL'],
  extraSchema: { credit_limit: v.optDec(2, { label: 'Credit limit' }) },
  extraColumns: ['credit_limit'],
});

const BALANCE_SQL = "SELECT COALESCE(SUM(i.total_amount - i.amount_paid - i.amount_credited), 0) FROM invoices i WHERE i.customer_id = p.id AND i.status IN ('OPEN','PARTIALLY_PAID')";

async function receivable(id, runner = db) {
  const r = await runner.queryOne(`SELECT (${BALANCE_SQL.replace('p.id', '?')}) AS balance`, [id]);
  return D(r.balance);
}

async function summary(id) {
  const balance = await receivable(id);
  const [tot] = await db.query("SELECT COALESCE(SUM(grand_total), 0) AS sales, COUNT(*) AS orders FROM sales_orders WHERE customer_id = ? AND status NOT IN ('QUOTATION','DRAFT','CANCELLED')", [id]);
  const orders = await db.query('SELECT id, so_no, order_date, status, grand_total FROM sales_orders WHERE customer_id = ? ORDER BY id DESC LIMIT 10', [id]);
  const invoices = await db.query('SELECT id, invoice_no, invoice_date, due_date, total_amount, amount_paid, amount_credited, status FROM invoices WHERE customer_id = ? ORDER BY id DESC LIMIT 10', [id]);
  const payments = await db.query("SELECT id, payment_no, payment_date, payment_type, method, reference_no, amount, status FROM payments WHERE customer_id = ? ORDER BY id DESC LIMIT 10", [id]);
  return { balance: balance.toFixed(2), totals: tot, orders, invoices, payments };
}

/**
 * Customer statement: invoices (charges), credit memos and payments (credits), refunds (charges), with a
 * running balance. A negative balance means the customer holds a credit.
 */
async function statement(id, from, to) {
  const bal = async (op) => {
    const r = await db.queryOne(
      `SELECT (SELECT COALESCE(SUM(total_amount), 0) FROM invoices WHERE customer_id = ? AND status <> 'VOID' AND invoice_date ${op} ?)
            - (SELECT COALESCE(SUM(credit_amount), 0) FROM sales_returns WHERE customer_id = ? AND return_date ${op} ?)
            - (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE customer_id = ? AND payment_type = 'CUSTOMER_RECEIPT' AND method <> 'CUSTOMER_CREDIT' AND status = 'POSTED' AND payment_date ${op} ?)
            + (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE customer_id = ? AND payment_type = 'CUSTOMER_REFUND' AND status = 'POSTED' AND payment_date ${op} ?) AS bal`,
      [id, from, id, from, id, from, id, from]
    );
    return D(r.bal);
  };
  const opening = await bal('<');
  const lines = await db.query(
    `SELECT * FROM (
       SELECT invoice_date AS d, 1 AS seq, invoice_no AS doc, 'Invoice' AS description, total_amount AS charge, 0 AS credit, id FROM invoices
         WHERE customer_id = ? AND status <> 'VOID' AND invoice_date BETWEEN ? AND ?
       UNION ALL
       SELECT return_date, 2, return_no, CONCAT('Credit memo · ', reason), 0, credit_amount, id FROM sales_returns WHERE customer_id = ? AND return_date BETWEEN ? AND ?
       UNION ALL
       SELECT payment_date, 3, payment_no, CONCAT('Payment · ', method, IFNULL(CONCAT(' ', reference_no), '')), 0, amount, id FROM payments
         WHERE customer_id = ? AND payment_type = 'CUSTOMER_RECEIPT' AND method <> 'CUSTOMER_CREDIT' AND status = 'POSTED' AND payment_date BETWEEN ? AND ?
       UNION ALL
       SELECT payment_date, 4, payment_no, CONCAT('Refund · ', method), amount, 0, id FROM payments
         WHERE customer_id = ? AND payment_type = 'CUSTOMER_REFUND' AND status = 'POSTED' AND payment_date BETWEEN ? AND ?
     ) x ORDER BY d, seq, id`,
    [id, from, to, id, from, to, id, from, to, id, from, to]
  );
  let running = opening;
  for (const l of lines) {
    running = running.plus(l.charge).minus(l.credit);
    l.balance = running.toFixed(2);
  }
  return { opening: opening.toFixed(2), closing: running.toFixed(2), lines };
}

async function options() {
  return db.query("SELECT id, code, name, payment_terms_days, credit_limit, customer_type, address FROM customers WHERE archived_at IS NULL AND status = 'ACTIVE' ORDER BY name");
}

module.exports = { ...base, list: (q) => base.list(q, BALANCE_SQL), summary, statement, receivable, options };
