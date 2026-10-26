'use strict';

/**
 * Financial measures shared by the dashboard and the financial reports. The rules are documented in
 * docs/BUSINESS_RULES.md ("Profitability") and summarised here:
 *
 *   Net revenue   = goods delivered in the period at their invoiced net line price (excl. tax)
 *                   + delivery charges on invoices dated in the period
 *                   - returns dated in the period at their credited amount excl. tax.
 *                   Revenue is recognised on DELIVERY so it lines up with cost of goods sold.
 *   COGS          = weighted-average cost of goods dispatched in the period (deliveries.total_cost)
 *                   - cost of goods returned to stock in the period (sales_returns.cost_total).
 *   Gross profit  = Net revenue - COGS.
 *   Net profit (estimate) = Gross profit - approved/paid expenses dated in the period
 *                   + standard conversion cost absorbed into production in the period.
 *     Production costs (electricity, fuel, labor, maintenance) are charged to batches at the standard
 *     production.conversion_cost_per_kg and enter COGS when the rice is sold; the actual expenses are
 *     recorded as vouchers. Adding back the absorbed amount avoids counting them twice: the period is
 *     charged with the actual expenses and the over/under-absorption variance.
 *   Cash flow is separate: posted, non-voided payments by payment date. Customer-credit applications are
 *   not cash and are excluded.
 * Purchases are NOT an expense here: purchased palay becomes inventory and reaches profit only through COGS.
 */
const db = require('../../database/pool');
const { D, money } = require('../../utils/decimal');

async function revenueAndCogs(from, to) {
  const [delivered] = await db.query(
    `SELECT COALESCE(SUM(di.quantity_base * soi.line_total / soi.quantity_base), 0) AS sales, COALESCE(SUM(di.total_cost), 0) AS cost
     FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id JOIN sales_order_items soi ON soi.id = di.sales_order_item_id
     WHERE d.delivery_date BETWEEN ? AND ?`, [from, to]
  );
  const [charges] = await db.query(
    "SELECT COALESCE(SUM(delivery_charge), 0) AS v FROM invoices WHERE status <> 'VOID' AND invoice_date BETWEEN ? AND ?", [from, to]
  );
  const [returns] = await db.query(
    `SELECT COALESCE(SUM(sri.credit_amount / (1 + so.tax_rate / 100)), 0) AS net, COALESCE(SUM(sri.quantity_base * sri.unit_cost), 0) AS cost
     FROM sales_return_items sri JOIN sales_returns sr ON sr.id = sri.sales_return_id JOIN sales_orders so ON so.id = sr.sales_order_id
     WHERE sr.return_date BETWEEN ? AND ?`, [from, to]
  );
  const netRevenue = D(delivered.sales).plus(charges.v).minus(returns.net);
  const cogs = D(delivered.cost).minus(returns.cost);
  return {
    goods_delivered: money(delivered.sales),
    delivery_charges: money(charges.v),
    returns: money(returns.net),
    net_revenue: money(netRevenue),
    cogs_delivered: money(delivered.cost),
    cogs_returned: money(returns.cost),
    cogs: money(cogs),
    gross_profit: money(netRevenue.minus(cogs)),
    gross_margin_pct: netRevenue.gt(0) ? netRevenue.minus(cogs).div(netRevenue).times(100).toFixed(2) : null,
  };
}

async function expenseTotals(from, to) {
  const [r] = await db.query(
    `SELECT COALESCE(SUM(CASE WHEN c.is_production_cost = 1 THEN e.amount END), 0) AS production,
            COALESCE(SUM(CASE WHEN c.is_production_cost = 0 THEN e.amount END), 0) AS operating
     FROM expenses e JOIN expense_categories c ON c.id = e.category_id
     WHERE e.status IN ('APPROVED','PAID') AND e.expense_date BETWEEN ? AND ?`, [from, to]
  );
  return { production: money(r.production), operating: money(r.operating), total: money(D(r.production).plus(r.operating)) };
}

async function absorbedConversion(from, to) {
  const [r] = await db.query(
    "SELECT COALESCE(SUM(conversion_cost), 0) AS v FROM production_batches WHERE status IN ('COMPLETED','CLOSED') AND production_date BETWEEN ? AND ?", [from, to]
  );
  return money(r.v);
}

async function profitability(from, to) {
  const rc = await revenueAndCogs(from, to);
  const ex = await expenseTotals(from, to);
  const absorbed = await absorbedConversion(from, to);
  const net = D(rc.gross_profit).minus(ex.total).plus(absorbed);
  return {
    ...rc,
    expenses_production: ex.production,
    expenses_operating: ex.operating,
    expenses_total: ex.total,
    absorbed_conversion: absorbed,
    production_variance: money(D(ex.production).minus(absorbed)),
    net_profit: money(net),
  };
}

async function cashFlow(from, to) {
  const rows = await db.query(
    `SELECT payment_type, direction, COALESCE(SUM(amount), 0) AS amount, COUNT(*) AS n FROM payments
     WHERE status = 'POSTED' AND method <> 'CUSTOMER_CREDIT' AND payment_date BETWEEN ? AND ? GROUP BY payment_type, direction`, [from, to]
  );
  const get = (t) => D((rows.find((r) => r.payment_type === t) || {}).amount || 0);
  const inflow = get('CUSTOMER_RECEIPT');
  const outflow = get('SUPPLIER_PAYMENT').plus(get('CUSTOMER_REFUND')).plus(get('EXPENSE'));
  return {
    customer_receipts: money(inflow),
    supplier_payments: money(get('SUPPLIER_PAYMENT')),
    customer_refunds: money(get('CUSTOMER_REFUND')),
    expense_payments: money(get('EXPENSE')),
    total_in: money(inflow),
    total_out: money(outflow),
    net: money(inflow.minus(outflow)),
  };
}

/** Purchases = confirmed receiving amounts + manual supplier bills (bills created from receipts are not counted twice). */
async function purchases(from, to) {
  const [g] = await db.query("SELECT COALESCE(SUM(total_amount), 0) AS v FROM goods_receipts WHERE status = 'CONFIRMED' AND receipt_date BETWEEN ? AND ?", [from, to]);
  const [b] = await db.query("SELECT COALESCE(SUM(amount), 0) AS v FROM supplier_bills WHERE goods_receipt_id IS NULL AND status <> 'VOID' AND bill_date BETWEEN ? AND ?", [from, to]);
  return { receipts: money(g.v), bills: money(b.v), total: money(D(g.v).plus(b.v)) };
}

async function openReceivables() {
  const [r] = await db.query("SELECT COALESCE(SUM(total_amount - amount_paid - amount_credited), 0) AS v, COUNT(*) AS n FROM invoices WHERE status IN ('OPEN','PARTIALLY_PAID')");
  return { amount: money(r.v), count: Number(r.n) };
}

async function openPayables() {
  const [r] = await db.query("SELECT COALESCE(SUM(amount - amount_paid), 0) AS v, COUNT(*) AS n FROM supplier_bills WHERE status IN ('OPEN','PARTIALLY_PAID')");
  return { amount: money(r.v), count: Number(r.n) };
}

module.exports = { revenueAndCogs, expenseTotals, absorbedConversion, profitability, cashFlow, purchases, openReceivables, openPayables };
