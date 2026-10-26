'use strict';

/**
 * Dashboard read model. Every figure is computed from database records for the selected period; sections
 * are only computed for users holding the matching view permission.
 */
const db = require('../../database/pool');
const fin = require('../reports/financials');
const { D, money } = require('../../utils/decimal');
const { resolveRange, today, addDays, diffDays } = require('../../utils/dates');

const has = (perms, ...codes) => codes.some((c) => perms.has(c));

async function summary(query, tz, perms) {
  const r = resolveRange(query, tz, 'month');
  const t = today(tz);
  const out = { r, today: t, sections: {} };

  if (has(perms, 'receiving.view', 'purchasing.view')) {
    const [palay] = await db.query(
      `SELECT COALESCE(SUM(gi.accepted_kg), 0) AS kg, COUNT(DISTINCT g.id) AS receipts, COALESCE(SUM(gi.amount), 0) AS amount
       FROM goods_receipt_items gi JOIN goods_receipts g ON g.id = gi.goods_receipt_id JOIN products p ON p.id = gi.product_id JOIN product_categories c ON c.id = p.category_id
       WHERE g.status = 'CONFIRMED' AND c.category_class = 'RAW_MATERIAL' AND g.receipt_date BETWEEN ? AND ?`, [r.from, r.to]
    );
    out.palay = palay;
    out.purchases = await fin.purchases(r.from, r.to);
    out.pendingPurchases = await db.query(
      `SELECT po.id, po.po_no, po.status, po.order_date, po.expected_date, po.estimated_total, s.name AS supplier_name
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
       WHERE po.status IN ('PENDING_APPROVAL','APPROVED','PARTIALLY_RECEIVED') ORDER BY po.expected_date IS NULL, po.expected_date, po.id LIMIT 6`
    );
    const [pc] = await db.query("SELECT COUNT(*) AS n FROM purchase_orders WHERE status IN ('PENDING_APPROVAL','APPROVED','PARTIALLY_RECEIVED')");
    out.pendingPurchaseCount = Number(pc.n);
    out.sections.purchasing = true;
  }

  if (has(perms, 'production.view')) {
    const [prod] = await db.query(
      `SELECT COUNT(*) AS batches, COALESCE(SUM(total_input_kg), 0) AS input_kg, COALESCE(SUM(total_main_output_kg), 0) AS main_kg,
         COALESCE(SUM(o.broken_kg), 0) AS broken_kg, COALESCE(SUM(total_byproduct_kg), 0) AS byproduct_kg
       FROM production_batches b
       LEFT JOIN (SELECT production_batch_id, SUM(quantity_kg) AS broken_kg FROM production_outputs WHERE output_type = 'BROKEN' GROUP BY production_batch_id) o ON o.production_batch_id = b.id
       WHERE b.status IN ('COMPLETED','CLOSED') AND b.production_date BETWEEN ? AND ?`, [r.from, r.to]
    );
    prod.rice_kg = D(prod.main_kg).plus(prod.broken_kg).toFixed(3);
    prod.yield_pct = D(prod.input_kg).gt(0) ? D(prod.main_kg).div(prod.input_kg).times(100).toFixed(2) : null;
    prod.recovery_pct = D(prod.input_kg).gt(0) ? D(prod.rice_kg).div(prod.input_kg).times(100).toFixed(2) : null;
    out.production = prod;
    out.activeBatches = await db.query(
      `SELECT b.id, b.batch_no, b.status, b.production_date, b.shift, b.total_input_kg, b.yield_pct, b.review_required, rv.name AS variety_name, l.name AS line_name
       FROM production_batches b LEFT JOIN rice_varieties rv ON rv.id = b.variety_id LEFT JOIN production_lines l ON l.id = b.production_line_id
       WHERE b.status IN ('SCHEDULED','IN_PROGRESS','QUALITY_INSPECTION') OR (b.status IN ('COMPLETED','CLOSED') AND b.production_date BETWEEN ? AND ?)
       ORDER BY FIELD(b.status, 'QUALITY_INSPECTION', 'IN_PROGRESS', 'SCHEDULED', 'COMPLETED', 'CLOSED'), b.production_date DESC, b.id DESC LIMIT 6`, [r.from, r.to]
    );
    out.sections.production = true;
  }

  if (has(perms, 'sales.view')) {
    const [todaySales] = await db.query(
      `SELECT COALESCE(SUM(total_amount), 0) AS amount, COUNT(*) AS n FROM invoices WHERE status <> 'VOID' AND invoice_date = ?`, [t]
    );
    const [riceToday] = await db.query(
      `SELECT COALESCE(SUM(soi.quantity_base), 0) AS kg, COALESCE(SUM(ii.line_total), 0) AS amount
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id JOIN sales_order_items soi ON soi.id = ii.sales_order_item_id
       JOIN products p ON p.id = ii.product_id JOIN product_categories c ON c.id = p.category_id
       WHERE i.status <> 'VOID' AND i.invoice_date = ? AND c.category_class = 'FINISHED_GOOD'`, [t]
    );
    const [periodSales] = await db.query(
      "SELECT COALESCE(SUM(total_amount), 0) AS amount, COUNT(*) AS n FROM invoices WHERE status <> 'VOID' AND invoice_date BETWEEN ? AND ?", [r.from, r.to]
    );
    out.salesToday = { ...todaySales, rice_kg: riceToday.kg, rice_amount: riceToday.amount };
    out.salesPeriod = periodSales;
    out.pendingDeliveries = await db.query(
      `SELECT so.id, so.so_no, so.status, so.order_date, so.required_date, so.grand_total, c.name AS customer_name
       FROM sales_orders so JOIN customers c ON c.id = so.customer_id
       WHERE so.status IN ('CONFIRMED','PACKED','PARTIALLY_DELIVERED') ORDER BY so.required_date IS NULL, so.required_date, so.id LIMIT 6`
    );
    const [dc] = await db.query("SELECT COUNT(*) AS n FROM sales_orders WHERE status IN ('CONFIRMED','PACKED','PARTIALLY_DELIVERED')");
    out.pendingDeliveryCount = Number(dc.n);
    out.sections.sales = true;
  }

  if (has(perms, 'inventory.view')) {
    out.inventoryByClass = await db.query(
      `SELECT c.category_class, COALESCE(SUM(b.quantity), 0) AS qty, COALESCE(SUM(b.quantity * p.avg_cost), 0) AS value
       FROM inventory_balances b JOIN products p ON p.id = b.product_id JOIN product_categories c ON c.id = p.category_id
       WHERE b.quantity > 0 GROUP BY c.category_class ORDER BY FIELD(c.category_class, 'RAW_MATERIAL', 'FINISHED_GOOD', 'BY_PRODUCT', 'SUPPLY')`
    );
    out.inventoryValue = money(out.inventoryByClass.reduce((a, x) => a.plus(x.value), D(0)));
    out.topStock = await db.query(
      `SELECT p.id, p.sku, p.name, u.code AS uom, c.category_class, p.reorder_level, SUM(b.quantity) AS on_hand, SUM(b.quantity * p.avg_cost) AS value
       FROM inventory_balances b JOIN products p ON p.id = b.product_id JOIN units_of_measure u ON u.id = p.base_uom_id JOIN product_categories c ON c.id = p.category_id
       WHERE p.archived_at IS NULL AND c.category_class IN ('RAW_MATERIAL','FINISHED_GOOD','BY_PRODUCT')
       GROUP BY p.id, p.sku, p.name, u.code, c.category_class, p.reorder_level HAVING on_hand > 0 ORDER BY value DESC LIMIT 8`
    );
    out.lowStock = await db.query(
      `SELECT p.id, p.sku, p.name, u.code AS uom, p.reorder_level, COALESCE(SUM(b.quantity), 0) AS on_hand
       FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id LEFT JOIN inventory_balances b ON b.product_id = p.id
       WHERE p.archived_at IS NULL AND p.reorder_level > 0 GROUP BY p.id, p.sku, p.name, u.code, p.reorder_level
       HAVING on_hand <= p.reorder_level ORDER BY on_hand / p.reorder_level, p.name LIMIT 8`
    );
    out.sections.inventory = true;
  }

  if (has(perms, 'finance.view', 'reports.financial')) {
    out.ar = await fin.openReceivables();
    out.ap = await fin.openPayables();
    const [overdueAr] = await db.query(
      "SELECT COALESCE(SUM(total_amount - amount_paid - amount_credited), 0) AS v FROM invoices WHERE status IN ('OPEN','PARTIALLY_PAID') AND due_date < ?", [t]
    );
    const [overdueAp] = await db.query("SELECT COALESCE(SUM(amount - amount_paid), 0) AS v FROM supplier_bills WHERE status IN ('OPEN','PARTIALLY_PAID') AND due_date < ?", [t]);
    out.ar.overdue = money(overdueAr.v);
    out.ap.overdue = money(overdueAp.v);
    out.expenses = await fin.expenseTotals(r.from, r.to);
    out.profit = await fin.profitability(r.from, r.to);
    out.sections.finance = true;
  }

  out.recent = await recentTransactions(perms);
  return out;
}

/** Latest business documents the user may see, newest first. */
async function recentTransactions(perms) {
  const parts = [];
  if (has(perms, 'receiving.view')) parts.push(`(SELECT 'Receiving' AS kind, g.receipt_no AS doc_no, CONCAT('/receiving/', g.id) AS href, s.name AS party, g.total_amount AS amount, g.status, g.updated_at AS at
      FROM goods_receipts g JOIN suppliers s ON s.id = g.supplier_id ORDER BY g.updated_at DESC LIMIT 8)`);
  if (has(perms, 'sales.view')) parts.push(`(SELECT 'Sale' AS kind, so.so_no, CONCAT('/sales/', so.id), c.name, so.grand_total, so.status, so.updated_at
      FROM sales_orders so JOIN customers c ON c.id = so.customer_id ORDER BY so.updated_at DESC LIMIT 8)`);
  if (has(perms, 'payments.view')) parts.push(`(SELECT IF(p.direction = 'IN', 'Payment in', 'Payment out'), p.payment_no, CONCAT('/payments/', p.id), COALESCE(c.name, s.name, p.notes), p.amount, p.status, p.created_at
      FROM payments p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN suppliers s ON s.id = p.supplier_id ORDER BY p.id DESC LIMIT 8)`);
  if (has(perms, 'production.view')) parts.push(`(SELECT 'Production', b.batch_no, CONCAT('/production/', b.id), COALESCE(rv.name, ''), b.total_cost, b.status, b.updated_at
      FROM production_batches b LEFT JOIN rice_varieties rv ON rv.id = b.variety_id ORDER BY b.updated_at DESC LIMIT 8)`);
  if (has(perms, 'expenses.view')) parts.push(`(SELECT 'Expense', e.voucher_no, CONCAT('/expenses/', e.id), e.payee, e.amount, e.status, e.updated_at
      FROM expenses e ORDER BY e.updated_at DESC LIMIT 8)`);
  if (!parts.length) return [];
  return db.query(`SELECT * FROM (${parts.join(' UNION ALL ')}) t ORDER BY at DESC LIMIT 10`);
}

/** Time series for the dashboard charts: daily buckets up to 62 days, monthly beyond. */
async function charts(query, tz, perms) {
  const r = resolveRange(query, tz, 'month');
  const monthly = diffDays(r.from, r.to) > 62;
  const keyOf = (d) => (monthly ? String(d).slice(0, 7) : String(d).slice(0, 10));
  const labels = [];
  if (monthly) {
    let [y, m] = r.from.split('-').map(Number);
    const [ty, tm] = r.to.split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) {
      labels.push(`${y}-${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
  } else {
    for (let d = r.from; d <= r.to; d = addDays(d, 1)) labels.push(d);
  }
  const bucket = monthly ? "DATE_FORMAT(%s, '%Y-%m')" : '%s';
  const series = (rows) => {
    const map = new Map(rows.map((x) => [keyOf(x.k), x.v]));
    return labels.map((l) => Number(map.get(l) || 0));
  };
  const out = { labels, monthly, datasets: {} };

  if (has(perms, 'sales.view')) {
    out.datasets.sales = series(await db.query(
      `SELECT ${bucket.replace('%s', 'invoice_date')} AS k, SUM(total_amount) AS v FROM invoices WHERE status <> 'VOID' AND invoice_date BETWEEN ? AND ? GROUP BY k`, [r.from, r.to]
    ));
  }
  if (has(perms, 'receiving.view', 'purchasing.view')) {
    const receipts = await db.query(
      `SELECT ${bucket.replace('%s', 'receipt_date')} AS k, SUM(total_amount) AS v FROM goods_receipts WHERE status = 'CONFIRMED' AND receipt_date BETWEEN ? AND ? GROUP BY k`, [r.from, r.to]
    );
    const bills = await db.query(
      `SELECT ${bucket.replace('%s', 'bill_date')} AS k, SUM(amount) AS v FROM supplier_bills WHERE goods_receipt_id IS NULL AND status <> 'VOID' AND bill_date BETWEEN ? AND ? GROUP BY k`, [r.from, r.to]
    );
    const a = series(receipts);
    const b = series(bills);
    out.datasets.purchases = a.map((x, i) => Math.round((x + b[i]) * 100) / 100);
  }
  if (has(perms, 'production.view')) {
    const rows = await db.query(
      `SELECT ${bucket.replace('%s', 'production_date')} AS k, SUM(total_input_kg) AS input_kg, SUM(total_main_output_kg) AS main_kg, SUM(total_byproduct_kg) AS by_kg
       FROM production_batches WHERE status IN ('COMPLETED','CLOSED') AND production_date BETWEEN ? AND ? GROUP BY k`, [r.from, r.to]
    );
    out.datasets.palayMilled = series(rows.map((x) => ({ k: x.k, v: x.input_kg })));
    out.datasets.riceOutput = series(rows.map((x) => ({ k: x.k, v: x.main_kg })));
    out.datasets.byproducts = series(rows.map((x) => ({ k: x.k, v: x.by_kg })));
  }
  if (has(perms, 'inventory.view')) {
    const rows = await db.query(
      `SELECT c.category_class AS k, SUM(b.quantity * p.avg_cost) AS v FROM inventory_balances b JOIN products p ON p.id = b.product_id
       JOIN product_categories c ON c.id = p.category_id WHERE b.quantity > 0 GROUP BY c.category_class`
    );
    out.inventoryMix = rows.map((x) => ({ label: x.k, value: Number(x.v) }));
  }
  return out;
}

module.exports = { summary, charts, recentTransactions };
