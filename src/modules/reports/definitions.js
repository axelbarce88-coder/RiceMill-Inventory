'use strict';

/**
 * Report registry. Each report declares its permission, supported filters and column types, and a `run`
 * function that executes parameterised queries. The same result feeds the screen, CSV, Excel and PDF.
 *
 * Column types: text, date, datetime, money, qty, pct, int. `link` builds an in-app URL for screen rendering.
 */
const db = require('../../database/pool');
const fin = require('./financials');
const finance = require('../payments/financeService');
const { D, money } = require('../../utils/decimal');
const { utcBounds } = require('../../utils/dates');

const CLASS_LABELS = { RAW_MATERIAL: 'Raw material', FINISHED_GOOD: 'Milled rice', BY_PRODUCT: 'By-product', SUPPLY: 'Supply' };

/** Builds WHERE fragments for the optional id filters a report supports. */
function idFilters(f, map) {
  const where = [];
  const params = [];
  for (const [key, column] of Object.entries(map)) {
    if (f[key]) { where.push(`${column} = ?`); params.push(f[key]); }
  }
  return { where, params };
}

const sumCols = (rows, keys) => Object.fromEntries(keys.map((k) => [k, rows.reduce((a, r) => a.plus(D(r[k] || 0)), D(0)).toFixed(3)]));
const ratio = (num, den) => (D(den).gt(0) ? D(num).div(den).times(100).toFixed(2) : null);

const REPORTS = [
  // ---------------- Inventory ----------------
  {
    key: 'daily-inventory', group: 'Inventory', title: 'Daily inventory report', perm: 'reports.view', filters: ['as_of', 'warehouse', 'product'],
    description: 'Opening, stock-in, stock-out and closing quantity per product and warehouse for one business day, from the movement ledger.',
    columns: [
      { key: 'sku', label: 'SKU', type: 'text', link: (r) => `/inventory/products/${r.product_id}` }, { key: 'name', label: 'Product', type: 'text' },
      { key: 'warehouse', label: 'Warehouse', type: 'text' }, { key: 'uom', label: 'Unit', type: 'text' },
      { key: 'opening', label: 'Opening', type: 'qty' }, { key: 'qty_in', label: 'In', type: 'qty' }, { key: 'qty_out', label: 'Out', type: 'qty' }, { key: 'closing', label: 'Closing', type: 'qty' },
    ],
    async run(f) {
      const b = utcBounds(f.as_of, f.as_of, f.tz);
      const x = idFilters(f, { warehouse_id: 'm.warehouse_id', product_id: 'm.product_id' });
      const rows = await db.query(
        `SELECT p.id AS product_id, p.sku, p.name, u.code AS uom, w.code AS warehouse,
           SUM(CASE WHEN m.created_at < ? THEN m.quantity ELSE 0 END) AS opening,
           SUM(CASE WHEN m.created_at >= ? AND m.quantity > 0 THEN m.quantity ELSE 0 END) AS qty_in,
           SUM(CASE WHEN m.created_at >= ? AND m.quantity < 0 THEN -m.quantity ELSE 0 END) AS qty_out,
           SUM(m.quantity) AS closing
         FROM inventory_movements m JOIN products p ON p.id = m.product_id JOIN units_of_measure u ON u.id = p.base_uom_id JOIN warehouses w ON w.id = m.warehouse_id
         WHERE m.created_at < ? ${x.where.map((w) => `AND ${w}`).join(' ')}
         GROUP BY p.id, p.sku, p.name, u.code, w.id, w.code
         HAVING opening <> 0 OR qty_in <> 0 OR qty_out <> 0 OR closing <> 0
         ORDER BY p.name, w.code LIMIT ${f.limit}`, [b.start, b.start, b.start, b.end, ...x.params]
      );
      return { rows, notes: ['Quantities are in each product\'s base unit. Mixed units are not totalled.'] };
    },
  },
  {
    key: 'inventory-valuation', group: 'Inventory', title: 'Inventory valuation', perm: 'reports.view', filters: ['warehouse', 'product'],
    description: 'Current on-hand quantity and value at moving weighted-average cost.',
    columns: [
      { key: 'sku', label: 'SKU', type: 'text', link: (r) => `/inventory/products/${r.product_id}` }, { key: 'name', label: 'Product', type: 'text' },
      { key: 'class_label', label: 'Class', type: 'text' }, { key: 'warehouse', label: 'Warehouse', type: 'text' }, { key: 'uom', label: 'Unit', type: 'text' },
      { key: 'on_hand', label: 'On hand', type: 'qty' }, { key: 'avg_cost', label: 'Avg cost / unit', type: 'money' }, { key: 'value', label: 'Value', type: 'money' },
    ],
    async run(f) {
      const x = idFilters(f, { warehouse_id: 'b.warehouse_id', product_id: 'b.product_id' });
      const rows = await db.query(
        `SELECT p.id AS product_id, p.sku, p.name, c.category_class, w.code AS warehouse, u.code AS uom, SUM(b.quantity) AS on_hand, p.avg_cost, SUM(b.quantity) * p.avg_cost AS value
         FROM inventory_balances b JOIN products p ON p.id = b.product_id JOIN product_categories c ON c.id = p.category_id JOIN units_of_measure u ON u.id = p.base_uom_id
         JOIN warehouses w ON w.id = b.warehouse_id WHERE b.quantity <> 0 ${x.where.map((w) => `AND ${w}`).join(' ')}
         GROUP BY p.id, p.sku, p.name, c.category_class, w.id, w.code, u.code, p.avg_cost
         ORDER BY FIELD(c.category_class, 'RAW_MATERIAL', 'FINISHED_GOOD', 'BY_PRODUCT', 'SUPPLY'), p.name, w.code LIMIT ${f.limit}`, x.params
      );
      rows.forEach((r) => { r.class_label = CLASS_LABELS[r.category_class]; });
      const byClass = {};
      rows.forEach((r) => { byClass[r.class_label] = (byClass[r.class_label] || D(0)).plus(r.value); });
      return {
        rows, totals: { value: money(rows.reduce((a, r) => a.plus(r.value), D(0))) },
        summary: Object.entries(byClass).map(([k, v]) => [k, money(v), 'money']),
        notes: ['Costing method: moving weighted-average per product across all warehouses. Production output is valued at allocated batch cost (see docs/BUSINESS_RULES.md).'],
      };
    },
  },
  {
    key: 'inventory-ledger', group: 'Inventory', title: 'Inventory movement ledger', perm: 'reports.view', filters: ['range', 'warehouse', 'product', 'user', 'movement_type'],
    description: 'Every stock-changing transaction with running warehouse balance and cost.',
    columns: [
      { key: 'created_at', label: 'When', type: 'datetime' }, { key: 'movement_type', label: 'Type', type: 'enum' },
      { key: 'reference_no', label: 'Reference', type: 'text' }, { key: 'sku', label: 'SKU', type: 'text', link: (r) => `/inventory/products/${r.product_id}` },
      { key: 'warehouse', label: 'Wh', type: 'text' }, { key: 'batch_no', label: 'Lot', type: 'text', link: (r) => `/inventory/batches/${r.batch_id}` },
      { key: 'quantity', label: 'Qty', type: 'qty' }, { key: 'uom', label: 'Unit', type: 'text' }, { key: 'total_cost', label: 'Value', type: 'money' },
      { key: 'warehouse_qty_after', label: 'Balance after', type: 'qty' }, { key: 'user_name', label: 'By', type: 'text' }, { key: 'reason', label: 'Reason', type: 'text' },
    ],
    async run(f) {
      const b = utcBounds(f.from, f.to, f.tz);
      const x = idFilters(f, { warehouse_id: 'm.warehouse_id', product_id: 'm.product_id', user_id: 'm.created_by' });
      if (f.movement_type) { x.where.push('m.movement_type = ?'); x.params.push(f.movement_type); }
      const rows = await db.query(
        `SELECT m.*, p.sku, un.code AS uom, w.code AS warehouse, ib.batch_no, u.full_name AS user_name
         FROM inventory_movements m JOIN products p ON p.id = m.product_id JOIN units_of_measure un ON un.id = p.base_uom_id JOIN warehouses w ON w.id = m.warehouse_id
         JOIN inventory_batches ib ON ib.id = m.batch_id LEFT JOIN users u ON u.id = m.created_by
         WHERE m.created_at >= ? AND m.created_at < ? ${x.where.map((w) => `AND ${w}`).join(' ')} ORDER BY m.id LIMIT ${f.limit}`, [b.start, b.end, ...x.params]
      );
      return { rows };
    },
  },
  {
    key: 'low-stock', group: 'Inventory', title: 'Low-stock report', perm: 'reports.view', filters: [],
    description: 'Products at or below their reorder level, with open sales reservations.',
    columns: [
      { key: 'sku', label: 'SKU', type: 'text', link: (r) => `/inventory/products/${r.id}` }, { key: 'name', label: 'Product', type: 'text' },
      { key: 'class_label', label: 'Class', type: 'text' }, { key: 'uom', label: 'Unit', type: 'text' }, { key: 'on_hand', label: 'On hand', type: 'qty' },
      { key: 'reserved', label: 'Reserved', type: 'qty' }, { key: 'reorder_level', label: 'Reorder level', type: 'qty' }, { key: 'shortfall', label: 'Shortfall', type: 'qty' },
    ],
    async run(f) {
      const rows = await db.query(
        `SELECT p.id, p.sku, p.name, c.category_class, u.code AS uom, p.reorder_level, COALESCE(bal.on_hand, 0) AS on_hand, COALESCE(res.reserved, 0) AS reserved,
           p.reorder_level - COALESCE(bal.on_hand, 0) AS shortfall
         FROM products p JOIN product_categories c ON c.id = p.category_id JOIN units_of_measure u ON u.id = p.base_uom_id
         LEFT JOIN (SELECT product_id, SUM(quantity) AS on_hand FROM inventory_balances GROUP BY product_id) bal ON bal.product_id = p.id
         LEFT JOIN (SELECT i.product_id, SUM(i.quantity_base - i.qty_delivered_base) AS reserved FROM sales_order_items i JOIN sales_orders o ON o.id = i.sales_order_id
                    WHERE o.status IN ('CONFIRMED','PACKED','PARTIALLY_DELIVERED') GROUP BY i.product_id) res ON res.product_id = p.id
         WHERE p.archived_at IS NULL AND p.reorder_level > 0 AND COALESCE(bal.on_hand, 0) <= p.reorder_level ORDER BY shortfall DESC LIMIT ${f.limit}`
      );
      rows.forEach((r) => { r.class_label = CLASS_LABELS[r.category_class]; });
      return { rows };
    },
  },

  // ---------------- Purchasing ----------------
  {
    key: 'receiving', group: 'Purchasing', title: 'Palay receiving report', perm: 'reports.view', filters: ['range', 'supplier', 'warehouse', 'variety', 'status'],
    statuses: ['DRAFT', 'CONFIRMED', 'CANCELLED'],
    description: 'Deliveries with gross, tare and net weight, quality deductions, rejections, accepted weight and amount. Cancelled receipts are excluded unless selected.',
    columns: [
      { key: 'receipt_date', label: 'Date', type: 'date' }, { key: 'receipt_no', label: 'Receipt', type: 'text', link: (r) => `/receiving/${r.receipt_id}` },
      { key: 'supplier', label: 'Supplier', type: 'text' }, { key: 'product', label: 'Product', type: 'text' }, { key: 'variety', label: 'Variety', type: 'text' },
      { key: 'net_kg', label: 'Net kg', type: 'qty' }, { key: 'moisture_pct', label: 'Moist. %', type: 'pct' }, { key: 'impurity_pct', label: 'Imp. %', type: 'pct' },
      { key: 'deduction_kg', label: 'Deductions kg', type: 'qty' }, { key: 'rejected_kg', label: 'Rejected kg', type: 'qty' }, { key: 'accepted_kg', label: 'Accepted kg', type: 'qty' },
      { key: 'price_per_kg', label: '₱ / kg', type: 'money' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'status', label: 'Status', type: 'enum' },
    ],
    async run(f) {
      const x = idFilters(f, { supplier_id: 'g.supplier_id', warehouse_id: 'g.warehouse_id', variety_id: 'p.variety_id' });
      if (f.status) { x.where.push('g.status = ?'); x.params.push(f.status); } else x.where.push("g.status <> 'CANCELLED'");
      const rows = await db.query(
        `SELECT g.id AS receipt_id, g.receipt_no, g.receipt_date, g.status, s.name AS supplier, p.name AS product, rv.name AS variety, gi.net_kg, gi.moisture_pct, gi.impurity_pct,
           gi.moisture_deduction_kg + gi.impurity_deduction_kg AS deduction_kg, gi.rejected_kg, gi.accepted_kg, gi.price_per_kg, gi.amount
         FROM goods_receipt_items gi JOIN goods_receipts g ON g.id = gi.goods_receipt_id JOIN suppliers s ON s.id = g.supplier_id JOIN products p ON p.id = gi.product_id
         LEFT JOIN rice_varieties rv ON rv.id = p.variety_id
         WHERE g.receipt_date BETWEEN ? AND ? ${x.where.map((w) => `AND ${w}`).join(' ')} ORDER BY g.receipt_date, g.id, gi.id LIMIT ${f.limit}`, [f.from, f.to, ...x.params]
      );
      const t = sumCols(rows, ['net_kg', 'deduction_kg', 'rejected_kg', 'accepted_kg']);
      return { rows, totals: { ...t, amount: money(rows.reduce((a, r) => a.plus(r.amount), D(0))) } };
    },
  },
  {
    key: 'supplier-purchases', group: 'Purchasing', title: 'Supplier purchase history', perm: 'reports.view', filters: ['range', 'supplier'],
    description: 'Per supplier: confirmed deliveries, accepted weight and value, other bills, payments made in the period and current outstanding balance.',
    columns: [
      { key: 'code', label: 'Code', type: 'text' }, { key: 'name', label: 'Supplier', type: 'text', link: (r) => `/suppliers/${r.id}` },
      { key: 'receipts', label: 'Receipts', type: 'int' }, { key: 'accepted_kg', label: 'Accepted kg', type: 'qty' }, { key: 'receipt_amount', label: 'Receiving value', type: 'money' },
      { key: 'other_bills', label: 'Other bills', type: 'money' }, { key: 'paid', label: 'Paid in period', type: 'money' }, { key: 'outstanding', label: 'Outstanding now', type: 'money' },
    ],
    async run(f) {
      const x = idFilters(f, { supplier_id: 's.id' });
      const rows = await db.query(
        `SELECT s.id, s.code, s.name, COALESCE(g.n, 0) AS receipts, COALESCE(g.kg, 0) AS accepted_kg, COALESCE(g.amount, 0) AS receipt_amount, COALESCE(b.amount, 0) AS other_bills,
           COALESCE(pay.amount, 0) AS paid, COALESCE(o.balance, 0) AS outstanding
         FROM suppliers s
         LEFT JOIN (SELECT supplier_id, COUNT(*) AS n, SUM(total_accepted_kg) AS kg, SUM(total_amount) AS amount FROM goods_receipts WHERE status = 'CONFIRMED' AND receipt_date BETWEEN ? AND ? GROUP BY supplier_id) g ON g.supplier_id = s.id
         LEFT JOIN (SELECT supplier_id, SUM(amount) AS amount FROM supplier_bills WHERE goods_receipt_id IS NULL AND status <> 'VOID' AND bill_date BETWEEN ? AND ? GROUP BY supplier_id) b ON b.supplier_id = s.id
         LEFT JOIN (SELECT supplier_id, SUM(amount) AS amount FROM payments WHERE status = 'POSTED' AND payment_type = 'SUPPLIER_PAYMENT' AND payment_date BETWEEN ? AND ? GROUP BY supplier_id) pay ON pay.supplier_id = s.id
         LEFT JOIN (SELECT supplier_id, SUM(amount - amount_paid) AS balance FROM supplier_bills WHERE status IN ('OPEN','PARTIALLY_PAID') GROUP BY supplier_id) o ON o.supplier_id = s.id
         WHERE (g.n IS NOT NULL OR b.amount IS NOT NULL OR pay.amount IS NOT NULL OR o.balance IS NOT NULL) ${x.where.map((w) => `AND ${w}`).join(' ')}
         ORDER BY receipt_amount DESC, s.name LIMIT ${f.limit}`, [f.from, f.to, f.from, f.to, f.from, f.to, ...x.params]
      );
      const m = (k) => money(rows.reduce((a, r) => a.plus(r[k]), D(0)));
      return { rows, totals: { accepted_kg: sumCols(rows, ['accepted_kg']).accepted_kg, receipt_amount: m('receipt_amount'), other_bills: m('other_bills'), paid: m('paid'), outstanding: m('outstanding') } };
    },
  },
  {
    key: 'purchases', group: 'Purchasing', title: 'Purchase order report', perm: 'reports.view', filters: ['range', 'supplier', 'warehouse', 'status'],
    statuses: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'REJECTED', 'CANCELLED'],
    description: 'Purchase orders by order date with ordered versus received quantity.',
    columns: [
      { key: 'order_date', label: 'Date', type: 'date' }, { key: 'po_no', label: 'PO', type: 'text', link: (r) => `/purchasing/${r.id}` }, { key: 'supplier', label: 'Supplier', type: 'text' },
      { key: 'expected_date', label: 'Expected', type: 'date' }, { key: 'ordered_kg', label: 'Ordered kg', type: 'qty' }, { key: 'received_kg', label: 'Received kg', type: 'qty' },
      { key: 'estimated_total', label: 'Estimated total', type: 'money' }, { key: 'status', label: 'Status', type: 'enum' }, { key: 'approved_by', label: 'Approved by', type: 'text' },
    ],
    async run(f) {
      const x = idFilters(f, { supplier_id: 'po.supplier_id', warehouse_id: 'po.warehouse_id' });
      if (f.status) { x.where.push('po.status = ?'); x.params.push(f.status); }
      const rows = await db.query(
        `SELECT po.id, po.po_no, po.order_date, po.expected_date, po.status, po.estimated_total, s.name AS supplier, u.full_name AS approved_by,
           (SELECT SUM(quantity_kg) FROM purchase_order_items WHERE purchase_order_id = po.id) AS ordered_kg,
           (SELECT SUM(received_kg) FROM purchase_order_items WHERE purchase_order_id = po.id) AS received_kg
         FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN users u ON u.id = po.approved_by
         WHERE po.order_date BETWEEN ? AND ? ${x.where.map((w) => `AND ${w}`).join(' ')} ORDER BY po.order_date, po.id LIMIT ${f.limit}`, [f.from, f.to, ...x.params]
      );
      return { rows, totals: { ...sumCols(rows, ['ordered_kg', 'received_kg']), estimated_total: money(rows.reduce((a, r) => a.plus(r.estimated_total), D(0))) } };
    },
  },

  // ---------------- Production ----------------
  {
    key: 'production', group: 'Production', title: 'Production batch report', perm: 'reports.view', filters: ['range', 'variety', 'user', 'status'],
    statuses: ['SCHEDULED', 'IN_PROGRESS', 'QUALITY_INSPECTION', 'COMPLETED', 'CLOSED', 'CANCELLED'], userLabel: 'Operator',
    description: 'Milling batches by production date with inputs, outputs, losses, yields and cost.',
    columns: [
      { key: 'production_date', label: 'Date', type: 'date' }, { key: 'batch_no', label: 'Batch', type: 'text', link: (r) => `/production/${r.id}` },
      { key: 'shift', label: 'Shift', type: 'enum' }, { key: 'line', label: 'Line', type: 'text' }, { key: 'operator', label: 'Operator', type: 'text' }, { key: 'variety', label: 'Variety', type: 'text' },
      { key: 'total_input_kg', label: 'Palay in kg', type: 'qty' }, { key: 'total_main_output_kg', label: 'Head rice kg', type: 'qty' }, { key: 'total_byproduct_kg', label: 'By-products kg', type: 'qty' },
      { key: 'unexplained_loss_kg', label: 'Unexpl. loss kg', type: 'qty' }, { key: 'yield_pct', label: 'Yield %', type: 'pct' }, { key: 'total_cost', label: 'Batch cost', type: 'money' }, { key: 'status', label: 'Status', type: 'enum' },
    ],
    async run(f) {
      const x = idFilters(f, { variety_id: 'b.variety_id', user_id: 'b.operator_id' });
      if (f.status) { x.where.push('b.status = ?'); x.params.push(f.status); }
      const rows = await db.query(
        `SELECT b.*, l.name AS line, u.full_name AS operator, rv.name AS variety FROM production_batches b LEFT JOIN production_lines l ON l.id = b.production_line_id
         LEFT JOIN users u ON u.id = b.operator_id LEFT JOIN rice_varieties rv ON rv.id = b.variety_id
         WHERE b.production_date BETWEEN ? AND ? ${x.where.map((w) => `AND ${w}`).join(' ')} ORDER BY b.production_date, b.id LIMIT ${f.limit}`, [f.from, f.to, ...x.params]
      );
      const t = sumCols(rows, ['total_input_kg', 'total_main_output_kg', 'total_byproduct_kg', 'unexplained_loss_kg']);
      return { rows, totals: { ...t, yield_pct: ratio(t.total_main_output_kg, t.total_input_kg), total_cost: money(rows.reduce((a, r) => a.plus(r.total_cost), D(0))) } };
    },
  },
  {
    key: 'yield', group: 'Production', title: 'Rice recovery and yield report', perm: 'reports.view', filters: ['range', 'variety', 'user'], userLabel: 'Operator',
    description: 'Completed batches: head rice yield, total milled recovery (incl. broken), moisture-related difference and unexplained loss.',
    columns: [
      { key: 'production_date', label: 'Date', type: 'date' }, { key: 'batch_no', label: 'Batch', type: 'text', link: (r) => `/production/${r.id}` }, { key: 'variety', label: 'Variety', type: 'text' },
      { key: 'total_input_kg', label: 'Palay in kg', type: 'qty' }, { key: 'total_main_output_kg', label: 'Head rice kg', type: 'qty' }, { key: 'broken_kg', label: 'Broken kg', type: 'qty' },
      { key: 'yield_pct', label: 'Yield %', type: 'pct' }, { key: 'milled_recovery_pct', label: 'Recovery %', type: 'pct' }, { key: 'moisture_loss_kg', label: 'Moisture diff. kg', type: 'qty' },
      { key: 'unexplained_loss_kg', label: 'Unexpl. loss kg', type: 'qty' }, { key: 'unexplained_loss_pct', label: 'Unexpl. %', type: 'pct' }, { key: 'review', label: 'Review', type: 'text' },
    ],
    async run(f) {
      const x = idFilters(f, { variety_id: 'b.variety_id', user_id: 'b.operator_id' });
      const rows = await db.query(
        `SELECT b.id, b.batch_no, b.production_date, rv.name AS variety, b.total_input_kg, b.total_main_output_kg, COALESCE(o.broken_kg, 0) AS broken_kg, b.yield_pct, b.milled_recovery_pct,
           b.moisture_loss_kg, b.unexplained_loss_kg, b.unexplained_loss_pct, IF(b.review_required, IF(b.reviewed_by IS NULL, 'Required', 'Reviewed'), '') AS review
         FROM production_batches b LEFT JOIN rice_varieties rv ON rv.id = b.variety_id
         LEFT JOIN (SELECT production_batch_id, SUM(quantity_kg) AS broken_kg FROM production_outputs WHERE output_type = 'BROKEN' GROUP BY production_batch_id) o ON o.production_batch_id = b.id
         WHERE b.status IN ('COMPLETED','CLOSED') AND b.production_date BETWEEN ? AND ? ${x.where.map((w) => `AND ${w}`).join(' ')} ORDER BY b.production_date, b.id LIMIT ${f.limit}`, [f.from, f.to, ...x.params]
      );
      const t = sumCols(rows, ['total_input_kg', 'total_main_output_kg', 'broken_kg', 'moisture_loss_kg', 'unexplained_loss_kg']);
      return {
        rows,
        totals: { ...t, yield_pct: ratio(t.total_main_output_kg, t.total_input_kg), milled_recovery_pct: ratio(D(t.total_main_output_kg).plus(t.broken_kg), t.total_input_kg), unexplained_loss_pct: ratio(t.unexplained_loss_kg, t.total_input_kg) },
        notes: ['Yield % = head rice output ÷ palay input × 100. Recovery % includes broken rice. Totals are weighted by input weight.'],
      };
    },
  },
  {
    key: 'byproducts', group: 'Production', title: 'By-product production report', perm: 'reports.view', filters: ['range', 'product', 'variety'],
    description: 'Broken rice, bran, husk and waste produced by completed batches, by product.',
    columns: [
      { key: 'output_type', label: 'Type', type: 'enum' }, { key: 'product', label: 'Product', type: 'text' }, { key: 'batches', label: 'Batches', type: 'int' },
      { key: 'quantity_kg', label: 'Quantity kg', type: 'qty' }, { key: 'share_pct', label: '% of palay input', type: 'pct' }, { key: 'value', label: 'Value assigned', type: 'money' },
    ],
    async run(f) {
      const x = idFilters(f, { product_id: 'o.product_id', variety_id: 'b.variety_id' });
      const where = `b.status IN ('COMPLETED','CLOSED') AND b.production_date BETWEEN ? AND ? ${x.where.map((w) => `AND ${w}`).join(' ')}`;
      const rows = await db.query(
        `SELECT o.output_type, COALESCE(p.name, o.description, 'Unspecified') AS product, COUNT(DISTINCT b.id) AS batches, SUM(o.quantity_kg) AS quantity_kg, COALESCE(SUM(o.total_cost), 0) AS value
         FROM production_outputs o JOIN production_batches b ON b.id = o.production_batch_id LEFT JOIN products p ON p.id = o.product_id
         WHERE o.output_type IN ('BROKEN','BY_PRODUCT','WASTE') AND ${where}
         GROUP BY o.output_type, COALESCE(p.name, o.description, 'Unspecified') ORDER BY FIELD(o.output_type, 'BROKEN', 'BY_PRODUCT', 'WASTE'), quantity_kg DESC LIMIT ${f.limit}`, [f.from, f.to, ...x.params]
      );
      const v = idFilters(f, { variety_id: 'b.variety_id' });
      const [inp] = await db.query(
        `SELECT COALESCE(SUM(b.total_input_kg), 0) AS kg FROM production_batches b
         WHERE b.status IN ('COMPLETED','CLOSED') AND b.production_date BETWEEN ? AND ? ${v.where.map((w) => `AND ${w}`).join(' ')}`, [f.from, f.to, ...v.params]
      );
      rows.forEach((r) => { r.share_pct = ratio(r.quantity_kg, inp.kg); });
      return { rows, totals: { quantity_kg: sumCols(rows, ['quantity_kg']).quantity_kg, value: money(rows.reduce((a, r) => a.plus(r.value), D(0))) }, summary: [['Palay milled', inp.kg, 'qty']] };
    },
  },

  // ---------------- Sales ----------------
  {
    key: 'sales', group: 'Sales', title: 'Sales report', perm: 'reports.view', filters: ['range', 'customer', 'warehouse', 'status'], statuses: ['OPEN', 'PARTIALLY_PAID', 'PAID', 'VOID'],
    description: 'Invoices by invoice date with discounts, delivery charges, tax, payments, credits and balance.',
    columns: [
      { key: 'invoice_date', label: 'Date', type: 'date' }, { key: 'invoice_no', label: 'Invoice', type: 'text', link: (r) => `/sales/invoices/${r.id}` }, { key: 'so_no', label: 'Order', type: 'text' },
      { key: 'customer', label: 'Customer', type: 'text' }, { key: 'sale_type', label: 'Type', type: 'enum' }, { key: 'subtotal', label: 'Subtotal', type: 'money' },
      { key: 'discount_total', label: 'Discount', type: 'money' }, { key: 'delivery_charge', label: 'Delivery', type: 'money' }, { key: 'tax_amount', label: 'Tax', type: 'money' },
      { key: 'total_amount', label: 'Total', type: 'money' }, { key: 'amount_paid', label: 'Paid', type: 'money' }, { key: 'amount_credited', label: 'Credited', type: 'money' },
      { key: 'balance', label: 'Balance', type: 'money' }, { key: 'status', label: 'Status', type: 'enum' },
    ],
    async run(f) {
      const x = idFilters(f, { customer_id: 'i.customer_id', warehouse_id: 'so.warehouse_id' });
      if (f.status) { x.where.push('i.status = ?'); x.params.push(f.status); } else x.where.push("i.status <> 'VOID'");
      const rows = await db.query(
        `SELECT i.*, (i.total_amount - i.amount_paid - i.amount_credited) AS balance, so.so_no, so.sale_type, c.name AS customer
         FROM invoices i JOIN sales_orders so ON so.id = i.sales_order_id JOIN customers c ON c.id = i.customer_id
         WHERE i.invoice_date BETWEEN ? AND ? ${x.where.map((w) => `AND ${w}`).join(' ')} ORDER BY i.invoice_date, i.id LIMIT ${f.limit}`, [f.from, f.to, ...x.params]
      );
      const keys = ['subtotal', 'discount_total', 'delivery_charge', 'tax_amount', 'total_amount', 'amount_paid', 'amount_credited', 'balance'];
      return { rows, totals: Object.fromEntries(keys.map((k) => [k, money(rows.reduce((a, r) => a.plus(r[k]), D(0)))])), notes: ['Void invoices are excluded unless the Void status is selected.'] };
    },
  },
  {
    key: 'sales-by-product', group: 'Sales', title: 'Sales by product and variety', perm: 'reports.view', filters: ['range', 'product', 'variety', 'customer', 'warehouse'],
    description: 'Invoiced quantity and net amount (before tax and delivery charges) per product.',
    columns: [
      { key: 'sku', label: 'SKU', type: 'text', link: (r) => `/inventory/products/${r.product_id}` }, { key: 'name', label: 'Product', type: 'text' }, { key: 'variety', label: 'Variety', type: 'text' },
      { key: 'invoices', label: 'Invoices', type: 'int' }, { key: 'quantity_base', label: 'Quantity', type: 'qty' }, { key: 'uom', label: 'Unit', type: 'text' },
      { key: 'discount', label: 'Discounts', type: 'money' }, { key: 'net_amount', label: 'Net sales', type: 'money' }, { key: 'avg_price', label: 'Avg price / unit', type: 'money' },
    ],
    async run(f) {
      const x = idFilters(f, { product_id: 'ii.product_id', variety_id: 'p.variety_id', customer_id: 'i.customer_id', warehouse_id: 'so.warehouse_id' });
      const rows = await db.query(
        `SELECT p.id AS product_id, p.sku, p.name, rv.name AS variety, u.code AS uom, COUNT(DISTINCT i.id) AS invoices, SUM(soi.quantity_base) AS quantity_base,
           SUM(ii.discount_amount) AS discount, SUM(ii.line_total) AS net_amount, SUM(ii.line_total) / NULLIF(SUM(soi.quantity_base), 0) AS avg_price
         FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id JOIN sales_orders so ON so.id = i.sales_order_id JOIN sales_order_items soi ON soi.id = ii.sales_order_item_id
         JOIN products p ON p.id = ii.product_id JOIN units_of_measure u ON u.id = p.base_uom_id LEFT JOIN rice_varieties rv ON rv.id = p.variety_id
         WHERE i.status <> 'VOID' AND i.invoice_date BETWEEN ? AND ? ${x.where.map((w) => `AND ${w}`).join(' ')}
         GROUP BY p.id, p.sku, p.name, rv.name, u.code ORDER BY net_amount DESC LIMIT ${f.limit}`, [f.from, f.to, ...x.params]
      );
      return { rows, totals: { discount: money(rows.reduce((a, r) => a.plus(r.discount), D(0))), net_amount: money(rows.reduce((a, r) => a.plus(r.net_amount), D(0))) } };
    },
  },
  {
    key: 'sales-by-customer', group: 'Sales', title: 'Sales by customer', perm: 'reports.view', filters: ['range', 'customer'],
    description: 'Invoiced totals per customer for the period, with what remains unpaid on those invoices.',
    columns: [
      { key: 'code', label: 'Code', type: 'text' }, { key: 'name', label: 'Customer', type: 'text', link: (r) => `/customers/${r.id}` }, { key: 'customer_type', label: 'Type', type: 'enum' },
      { key: 'invoices', label: 'Invoices', type: 'int' }, { key: 'total', label: 'Invoiced', type: 'money' }, { key: 'paid', label: 'Paid', type: 'money' },
      { key: 'credited', label: 'Credited', type: 'money' }, { key: 'balance', label: 'Unpaid', type: 'money' },
    ],
    async run(f) {
      const x = idFilters(f, { customer_id: 'c.id' });
      const rows = await db.query(
        `SELECT c.id, c.code, c.name, c.customer_type, COUNT(*) AS invoices, SUM(i.total_amount) AS total, SUM(i.amount_paid) AS paid, SUM(i.amount_credited) AS credited,
           SUM(i.total_amount - i.amount_paid - i.amount_credited) AS balance
         FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.status <> 'VOID' AND i.invoice_date BETWEEN ? AND ? ${x.where.map((w) => `AND ${w}`).join(' ')}
         GROUP BY c.id, c.code, c.name, c.customer_type ORDER BY total DESC LIMIT ${f.limit}`, [f.from, f.to, ...x.params]
      );
      const m = (k) => money(rows.reduce((a, r) => a.plus(r[k]), D(0)));
      return { rows, totals: { total: m('total'), paid: m('paid'), credited: m('credited'), balance: m('balance') } };
    },
  },

  // ---------------- Finance ----------------
  {
    key: 'expenses', group: 'Finance', title: 'Expense report', perm: 'reports.financial', filters: ['range', 'category', 'user', 'status'], userLabel: 'Prepared by',
    statuses: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PAID', 'REJECTED', 'CANCELLED'],
    description: 'Expense vouchers by date. Without a status filter only approved and paid vouchers are included.',
    columns: [
      { key: 'expense_date', label: 'Date', type: 'date' }, { key: 'voucher_no', label: 'Voucher', type: 'text', link: (r) => `/expenses/${r.id}` }, { key: 'category', label: 'Category', type: 'text' },
      { key: 'payee', label: 'Payee', type: 'text' }, { key: 'description', label: 'Description', type: 'text' }, { key: 'payment_method', label: 'Method', type: 'enum' },
      { key: 'prepared_by', label: 'Prepared by', type: 'text' }, { key: 'approved_by', label: 'Approved by', type: 'text' }, { key: 'status', label: 'Status', type: 'enum' }, { key: 'amount', label: 'Amount', type: 'money' },
    ],
    async run(f) {
      const x = idFilters(f, { category_id: 'e.category_id', user_id: 'e.prepared_by' });
      if (f.status) { x.where.push('e.status = ?'); x.params.push(f.status); } else x.where.push("e.status IN ('APPROVED','PAID')");
      const rows = await db.query(
        `SELECT e.*, c.name AS category, pu.full_name AS prepared_by, au.full_name AS approved_by FROM expenses e JOIN expense_categories c ON c.id = e.category_id
         JOIN users pu ON pu.id = e.prepared_by LEFT JOIN users au ON au.id = e.approved_by
         WHERE e.expense_date BETWEEN ? AND ? ${x.where.map((w) => `AND ${w}`).join(' ')} ORDER BY e.expense_date, e.id LIMIT ${f.limit}`, [f.from, f.to, ...x.params]
      );
      const byCat = {};
      rows.forEach((r) => { byCat[r.category] = (byCat[r.category] || D(0)).plus(r.amount); });
      return { rows, totals: { amount: money(rows.reduce((a, r) => a.plus(r.amount), D(0))) }, summary: Object.entries(byCat).sort((a, b) => b[1].cmp(a[1])).map(([k, v]) => [k, money(v), 'money']) };
    },
  },
  {
    key: 'ar-aging', group: 'Finance', title: 'Accounts receivable aging', perm: 'reports.financial', filters: ['as_of', 'customer'],
    description: 'Open customer invoices aged by days past due as of the selected date.',
    columns: [
      { key: 'doc_no', label: 'Invoice', type: 'text', link: (r) => `/sales/invoices/${r.id}` }, { key: 'party_name', label: 'Customer', type: 'text' }, { key: 'doc_date', label: 'Date', type: 'date' },
      { key: 'due_date', label: 'Due', type: 'date' }, { key: 'days_overdue', label: 'Days overdue', type: 'int' }, { key: 'bucket_label', label: 'Bucket', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' },
    ],
    async run(f) { return agingResult(await finance.receivables(f.as_of, f.customer_id || null)); },
  },
  {
    key: 'ap-aging', group: 'Finance', title: 'Accounts payable aging', perm: 'reports.financial', filters: ['as_of', 'supplier'],
    description: 'Open supplier bills aged by days past due as of the selected date.',
    columns: [
      { key: 'doc_no', label: 'Bill', type: 'text', link: (r) => `/finance/payables/${r.id}` }, { key: 'party_name', label: 'Supplier', type: 'text' }, { key: 'doc_date', label: 'Date', type: 'date' },
      { key: 'due_date', label: 'Due', type: 'date' }, { key: 'days_overdue', label: 'Days overdue', type: 'int' }, { key: 'bucket_label', label: 'Bucket', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' },
    ],
    async run(f) { return agingResult(await finance.payables(f.as_of, f.supplier_id || null)); },
  },
  {
    key: 'cash-flow', group: 'Finance', title: 'Cash flow summary', perm: 'reports.financial', filters: ['range'],
    description: 'Cash received and paid per day (posted payments only; voided payments and customer-credit applications excluded).',
    columns: [
      { key: 'day', label: 'Date', type: 'date' }, { key: 'receipts', label: 'Customer receipts', type: 'money' }, { key: 'supplier', label: 'Supplier payments', type: 'money' },
      { key: 'refunds', label: 'Refunds', type: 'money' }, { key: 'expenses', label: 'Expenses', type: 'money' }, { key: 'net', label: 'Net cash flow', type: 'money' },
    ],
    async run(f) {
      const rows = await db.query(
        `SELECT payment_date AS day,
           SUM(CASE WHEN payment_type = 'CUSTOMER_RECEIPT' THEN amount ELSE 0 END) AS receipts,
           SUM(CASE WHEN payment_type = 'SUPPLIER_PAYMENT' THEN amount ELSE 0 END) AS supplier,
           SUM(CASE WHEN payment_type = 'CUSTOMER_REFUND' THEN amount ELSE 0 END) AS refunds,
           SUM(CASE WHEN payment_type = 'EXPENSE' THEN amount ELSE 0 END) AS expenses,
           SUM(CASE WHEN direction = 'IN' THEN amount ELSE -amount END) AS net
         FROM payments WHERE status = 'POSTED' AND method <> 'CUSTOMER_CREDIT' AND payment_date BETWEEN ? AND ? GROUP BY payment_date ORDER BY payment_date LIMIT ${f.limit}`, [f.from, f.to]
      );
      const cf = await fin.cashFlow(f.from, f.to);
      return {
        rows, totals: { receipts: cf.total_in, supplier: cf.supplier_payments, refunds: cf.customer_refunds, expenses: cf.expense_payments, net: cf.net },
        notes: ['Cash flow is not profit: it includes payments for purchases (which become inventory) and collections of earlier sales.'],
      };
    },
  },
  {
    key: 'profitability', group: 'Finance', title: 'Profitability summary', perm: 'reports.financial', filters: ['range'],
    description: 'Net revenue, cost of goods sold, gross profit, expenses and estimated net profit under the documented costing rules.',
    columns: [{ key: 'line', label: 'Line', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' }],
    async run(f) {
      const p = await fin.profitability(f.from, f.to);
      const rows = [
        ['Goods delivered at invoiced net price (excl. tax)', p.goods_delivered], ['Add: delivery charges billed', p.delivery_charges], ['Less: sales returns (excl. tax)', `-${p.returns}`],
        ['Net revenue', p.net_revenue, true], ['Cost of goods delivered (weighted average)', `-${p.cogs_delivered}`], ['Add back: cost of goods returned to stock', p.cogs_returned],
        ['Gross profit', p.gross_profit, true], ['Less: production-related expenses (electricity, fuel, labor, maintenance)', `-${p.expenses_production}`],
        ['Less: other operating expenses', `-${p.expenses_operating}`], ['Add back: standard conversion cost absorbed into production', p.absorbed_conversion],
        ['Estimated net profit', p.net_profit, true],
      ].map(([line, amount, strong]) => ({ line, amount: money(amount), strong: Boolean(strong) }));
      return {
        rows,
        summary: [['Gross margin', p.gross_margin_pct, 'pct'], ['Production cost variance (actual − absorbed)', p.production_variance, 'money']],
        notes: [
          'Revenue is recognised when goods are delivered, so it matches the cost of goods sold. Purchases are not expensed; they become inventory.',
          'Inventory is valued at moving weighted-average cost. Milling batches carry the palay cost plus a standard conversion cost per kg; by-products are credited per the configured valuation.',
          'Actual production expenses replace the standard conversion cost, so they are not counted twice. Income tax and depreciation are not included.',
          'This is a management estimate, not a full double-entry accounting system or statutory financial statement.',
        ],
      };
    },
  },

  // ---------------- Audit ----------------
  {
    key: 'user-activity', group: 'Audit', title: 'User activity and audit report', perm: 'reports.audit', filters: ['range', 'user'], userLabel: 'User',
    description: 'Audit trail entries (logins, approvals, postings, configuration changes, exports) for the period.',
    columns: [
      { key: 'created_at', label: 'When', type: 'datetime' }, { key: 'username', label: 'User', type: 'text' }, { key: 'action', label: 'Action', type: 'text', link: (r) => `/audit/${r.id}` },
      { key: 'entity_type', label: 'Entity', type: 'text' }, { key: 'entity_id', label: 'ID', type: 'text' }, { key: 'reason', label: 'Reason', type: 'text' },
      { key: 'ip_address', label: 'IP', type: 'text' }, { key: 'request_id', label: 'Request', type: 'text' },
    ],
    async run(f) {
      const b = utcBounds(f.from, f.to, f.tz);
      const x = idFilters(f, { user_id: 'a.user_id' });
      const rows = await db.query(
        `SELECT a.id, a.created_at, a.username, a.action, a.entity_type, a.entity_id, a.reason, a.ip_address, a.request_id FROM audit_logs a
         WHERE a.created_at >= ? AND a.created_at < ? ${x.where.map((w) => `AND ${w}`).join(' ')} ORDER BY a.id DESC LIMIT ${f.limit}`, [b.start, b.end, ...x.params]
      );
      const [lf] = await db.query('SELECT SUM(success = 1) AS ok, SUM(success = 0) AS failed FROM login_attempts WHERE created_at >= ? AND created_at < ?', [b.start, b.end]);
      return { rows, summary: [['Successful logins', lf.ok || 0, 'int'], ['Failed login attempts', lf.failed || 0, 'int']] };
    },
  },
];

function agingResult(data) {
  const labels = Object.fromEntries(finance.BUCKETS);
  data.rows.forEach((r) => { r.bucket_label = labels[r.bucket]; });
  return {
    rows: data.rows,
    totals: { amount: money(data.rows.reduce((a, r) => a.plus(r.amount), D(0))), balance: data.totals.total },
    summary: finance.BUCKETS.map(([k, label]) => [label, data.totals[k], 'money']),
  };
}

const byKey = new Map(REPORTS.map((r) => [r.key, r]));

module.exports = { REPORTS, byKey };
