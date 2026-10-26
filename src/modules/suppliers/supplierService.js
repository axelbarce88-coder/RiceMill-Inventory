'use strict';

const db = require('../../database/pool');
const { factory } = require('../parties/partyService');
const { D } = require('../../utils/decimal');

const base = factory({
  table: 'suppliers', entity: 'Supplier', typeColumn: 'supplier_type', typeValues: ['FARMER', 'TRADER', 'COOPERATIVE', 'SUPPLIES_VENDOR', 'OTHER'],
});

const BALANCE_SQL = "SELECT COALESCE(SUM(b.amount - b.amount_paid), 0) FROM supplier_bills b WHERE b.supplier_id = p.id AND b.status IN ('OPEN','PARTIALLY_PAID')";

async function summary(id) {
  const [bal] = await db.query(`SELECT (${BALANCE_SQL.replace('p.id', '?')}) AS balance`, [id]);
  const [tot] = await db.query(
    `SELECT COALESCE(SUM(total_accepted_kg), 0) AS kg, COALESCE(SUM(total_amount), 0) AS amount, COUNT(*) AS receipts
     FROM goods_receipts WHERE supplier_id = ? AND status = 'CONFIRMED'`, [id]
  );
  const pos = await db.query('SELECT id, po_no, order_date, status, estimated_total FROM purchase_orders WHERE supplier_id = ? ORDER BY id DESC LIMIT 10', [id]);
  const receipts = await db.query('SELECT id, receipt_no, receipt_date, status, total_accepted_kg, total_amount FROM goods_receipts WHERE supplier_id = ? ORDER BY id DESC LIMIT 10', [id]);
  const bills = await db.query('SELECT id, bill_no, bill_date, due_date, amount, amount_paid, status FROM supplier_bills WHERE supplier_id = ? ORDER BY id DESC LIMIT 10', [id]);
  const payments = await db.query("SELECT id, payment_no, payment_date, method, reference_no, amount, status FROM payments WHERE supplier_id = ? AND payment_type = 'SUPPLIER_PAYMENT' ORDER BY id DESC LIMIT 10", [id]);
  return { balance: bal.balance, totals: tot, pos, receipts, bills, payments };
}

/** Supplier statement: bills (credit to supplier) and payments (debit) with running balance owed. */
async function statement(id, from, to) {
  const [opening] = await db.query(
    `SELECT (SELECT COALESCE(SUM(amount), 0) FROM supplier_bills WHERE supplier_id = ? AND status <> 'VOID' AND bill_date < ?)
          - (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE supplier_id = ? AND payment_type = 'SUPPLIER_PAYMENT' AND status = 'POSTED' AND payment_date < ?) AS bal`,
    [id, from, id, from]
  );
  const lines = await db.query(
    `SELECT * FROM (
       SELECT bill_date AS d, 'BILL' AS kind, bill_no AS doc, CONCAT('Bill', IF(goods_receipt_id IS NULL, '', ' for receiving')) AS description, amount AS charge, 0 AS payment, id
         FROM supplier_bills WHERE supplier_id = ? AND status <> 'VOID' AND bill_date BETWEEN ? AND ?
       UNION ALL
       SELECT payment_date, 'PAYMENT', payment_no, CONCAT('Payment · ', method, IFNULL(CONCAT(' ', reference_no), '')), 0, amount, id
         FROM payments WHERE supplier_id = ? AND payment_type = 'SUPPLIER_PAYMENT' AND status = 'POSTED' AND payment_date BETWEEN ? AND ?
     ) x ORDER BY d, kind, id`,
    [id, from, to, id, from, to]
  );
  let running = D(opening.bal);
  for (const l of lines) {
    running = running.plus(l.charge).minus(l.payment);
    l.balance = running.toFixed(2);
  }
  return { opening: D(opening.bal).toFixed(2), closing: running.toFixed(2), lines };
}

module.exports = { ...base, list: (q) => base.list(q, BALANCE_SQL), summary, statement };
