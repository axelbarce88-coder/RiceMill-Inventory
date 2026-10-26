'use strict';

/** Status bookkeeping shared by sales, returns and payments (kept separate to avoid circular imports). */
const { D } = require('../../utils/decimal');

function invoiceStatus(total, paid, credited) {
  const settled = D(paid).plus(credited);
  if (settled.gte(total)) return 'PAID';
  if (settled.gt(0)) return 'PARTIALLY_PAID';
  return 'OPEN';
}

/** Recomputes an invoice's status from its maintained paid/credited amounts. Caller holds the row lock. */
async function refreshInvoice(tx, invoiceId) {
  const inv = await tx.queryOne('SELECT id, sales_order_id, total_amount, amount_paid, amount_credited, status FROM invoices WHERE id = ?', [invoiceId]);
  if (!inv || inv.status === 'VOID') return inv;
  const status = invoiceStatus(inv.total_amount, inv.amount_paid, inv.amount_credited);
  if (status !== inv.status) await tx.query('UPDATE invoices SET status = ? WHERE id = ?', [status, invoiceId]);
  await maybeCompleteOrder(tx, inv.sales_order_id);
  return { ...inv, status };
}

/** A sales order becomes COMPLETED once everything is delivered and its invoice is settled. */
async function maybeCompleteOrder(tx, salesOrderId) {
  const so = await tx.queryOne(
    `SELECT o.status, i.status AS invoice_status FROM sales_orders o LEFT JOIN invoices i ON i.sales_order_id = o.id WHERE o.id = ?`, [salesOrderId]
  );
  if (so && so.status === 'DELIVERED' && so.invoice_status === 'PAID') {
    await tx.query("UPDATE sales_orders SET status = 'COMPLETED', completed_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'DELIVERED'", [salesOrderId]);
  }
}

module.exports = { invoiceStatus, refreshInvoice, maybeCompleteOrder };
