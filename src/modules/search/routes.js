'use strict';

/** Global search across master data and documents. Each section is only queried when the user may view it. */
const express = require('express');
const db = require('../../database/pool');
const { likeParam } = require('../../utils/listing');

const router = express.Router();

const SECTIONS = [
  { key: 'products', label: 'Products', icon: 'package', perm: 'products.view',
    sql: `SELECT id, sku AS code, name AS title, IF(archived_at IS NULL, 'ACTIVE', 'ARCHIVED') AS status FROM products
          WHERE sku LIKE ? OR name LIKE ? OR barcode = ? ORDER BY archived_at IS NOT NULL, name LIMIT 8`,
    params: (q, like) => [like, like, q], href: (r) => `/inventory/products/${r.id}` },
  { key: 'customers', label: 'Customers', icon: 'users', perm: 'customers.view',
    sql: 'SELECT id, code, name AS title, status FROM customers WHERE code LIKE ? OR name LIKE ? OR phone LIKE ? ORDER BY name LIMIT 8',
    params: (q, like) => [like, like, like], href: (r) => `/customers/${r.id}` },
  { key: 'suppliers', label: 'Suppliers', icon: 'tractor', perm: 'suppliers.view',
    sql: 'SELECT id, code, name AS title, status FROM suppliers WHERE code LIKE ? OR name LIKE ? OR phone LIKE ? ORDER BY name LIMIT 8',
    params: (q, like) => [like, like, like], href: (r) => `/suppliers/${r.id}` },
  { key: 'pos', label: 'Purchase orders', icon: 'shopping-cart', perm: 'purchasing.view',
    sql: `SELECT po.id, po.po_no AS code, s.name AS title, po.status, po.order_date AS doc_date FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
          WHERE po.po_no LIKE ? OR s.name LIKE ? ORDER BY po.id DESC LIMIT 8`,
    params: (q, like) => [like, like], href: (r) => `/purchasing/${r.id}` },
  { key: 'receipts', label: 'Palay receiving', icon: 'truck', perm: 'receiving.view',
    sql: `SELECT g.id, g.receipt_no AS code, s.name AS title, g.status, g.receipt_date AS doc_date FROM goods_receipts g JOIN suppliers s ON s.id = g.supplier_id
          WHERE g.receipt_no LIKE ? OR s.name LIKE ? OR g.vehicle_plate LIKE ? OR g.delivery_ref LIKE ? ORDER BY g.id DESC LIMIT 8`,
    params: (q, like) => [like, like, like, like], href: (r) => `/receiving/${r.id}` },
  { key: 'production', label: 'Production batches', icon: 'factory', perm: 'production.view',
    sql: `SELECT pb.id, pb.batch_no AS code, COALESCE(rv.name, 'Milling batch') AS title, pb.status, pb.production_date AS doc_date FROM production_batches pb
          LEFT JOIN rice_varieties rv ON rv.id = pb.variety_id WHERE pb.batch_no LIKE ? ORDER BY pb.id DESC LIMIT 8`,
    params: (q, like) => [like], href: (r) => `/production/${r.id}` },
  { key: 'lots', label: 'Inventory lots', icon: 'boxes', perm: 'inventory.view',
    sql: `SELECT ib.id, ib.batch_no AS code, p.name AS title, NULL AS status, ib.received_date AS doc_date FROM inventory_batches ib JOIN products p ON p.id = ib.product_id
          WHERE ib.batch_no LIKE ? OR ib.source_ref LIKE ? ORDER BY ib.id DESC LIMIT 8`,
    params: (q, like) => [like, like], href: (r) => `/inventory/batches/${r.id}` },
  { key: 'sales', label: 'Sales orders', icon: 'receipt', perm: 'sales.view',
    sql: `SELECT so.id, so.so_no AS code, c.name AS title, so.status, so.order_date AS doc_date FROM sales_orders so JOIN customers c ON c.id = so.customer_id
          WHERE so.so_no LIKE ? OR c.name LIKE ? ORDER BY so.id DESC LIMIT 8`,
    params: (q, like) => [like, like], href: (r) => `/sales/${r.id}` },
  { key: 'invoices', label: 'Invoices', icon: 'file-text', perm: 'sales.view',
    sql: `SELECT i.id, i.invoice_no AS code, c.name AS title, i.status, i.invoice_date AS doc_date FROM invoices i JOIN customers c ON c.id = i.customer_id
          WHERE i.invoice_no LIKE ? OR i.official_receipt_no LIKE ? ORDER BY i.id DESC LIMIT 8`,
    params: (q, like) => [like, like], href: (r) => `/sales/invoices/${r.id}` },
  { key: 'payments', label: 'Payments', icon: 'wallet', perm: 'payments.view',
    sql: `SELECT p.id, p.payment_no AS code, COALESCE(c.name, s.name, p.notes, p.payment_type) AS title, p.status, p.payment_date AS doc_date FROM payments p
          LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN suppliers s ON s.id = p.supplier_id
          WHERE p.payment_no LIKE ? OR p.reference_no LIKE ? ORDER BY p.id DESC LIMIT 8`,
    params: (q, like) => [like, like], href: (r) => `/payments/${r.id}` },
  { key: 'expenses', label: 'Expenses', icon: 'banknote', perm: 'expenses.view',
    sql: `SELECT id, voucher_no AS code, CONCAT(payee, ' — ', description) AS title, status, expense_date AS doc_date FROM expenses
          WHERE voucher_no LIKE ? OR payee LIKE ? OR reference_no LIKE ? ORDER BY id DESC LIMIT 8`,
    params: (q, like) => [like, like, like], href: (r) => `/expenses/${r.id}` },
];

router.get('/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const results = [];
  if (q.length >= 2) {
    const like = likeParam(q);
    for (const s of SECTIONS) {
      if (!req.user.permissions.has(s.perm)) continue;
      const rows = await db.query(s.sql, s.params(q, like));
      if (rows.length) results.push({ label: s.label, icon: s.icon, rows: rows.map((r) => ({ ...r, href: s.href(r) })) });
    }
  }
  res.page('search/index', { title: q ? `Search: ${q}` : 'Search', crumbs: [['Search']], q, results });
});

module.exports = router;
