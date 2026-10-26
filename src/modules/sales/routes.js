'use strict';

const express = require('express');
const db = require('../../database/pool');
const svc = require('./salesService');
const payments = require('../payments/paymentService');
const customers = require('../customers/customerService');
const products = require('../inventory/productService');
const stock = require('../inventory/stockService');
const attachments = require('../../services/attachmentService');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const notifications = require('../../services/notificationService');
const { uploadHandler } = require('../attachments/routes');
const { requirePermission } = require('../../middleware/auth');
const { idempotent } = require('../../middleware/idempotency');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError, ValidationError } = require('../../utils/errors');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');
const { today } = require('../../utils/dates');
const v = require('../../utils/validation');

const router = express.Router();
const C = (...extra) => [['Sales', '/sales'], ...extra];
for (const p of ['id', 'invoiceId', 'deliveryId', 'returnId']) router.param(p, (req, res, next, val) => (intParam(val) ? next() : next(new NotFoundError())));

async function formData(warehouseId) {
  const warehouses = await stock.warehouses();
  return {
    customerOptions: await customers.options(), warehouses,
    productOptions: await products.options({ sellable: true, warehouseId: warehouseId || (warehouses[0] && warehouses[0].id) }),
    maxDiscount: await settings.getNumber('sales.max_discount_pct', '0'), taxEnabled: await settings.get('tax.enabled', false), taxRate: await settings.getNumber('tax.rate_pct', '0'),
  };
}

// ---------- Orders list / create ----------
router.get('/', requirePermission('sales.view'), async (req, res) => {
  const { rows, pg } = await svc.list(req.query);
  res.page('sales/index', { title: 'Sales orders', crumbs: C(), rows, pg });
});

router.get('/new', requirePermission('sales.create'), async (req, res) => {
  const fg = (await stock.warehouses()).find((w) => w.warehouse_type === 'FINISHED_GOODS');
  res.page('sales/form', { title: 'New sales order', crumbs: C(['New']), so: null, ...(await formData(fg && fg.id)),
    old: { order_date: today(), sale_type: 'CASH', customer_id: req.query.customer_id || '', warehouse_id: fg ? fg.id : '', delivery_charge: '0', as_quotation: req.query.quote === '1', items: [{ uom_code: 'SACK', discount_pct: '0' }] } });
});

router.post('/', requirePermission('sales.create'), async (req, res) => {
  try {
    const r = await svc.create(audit.actor(req), req.user.permissions, req.body);
    res.flashRedirect(`/sales/${r.id}`, `${r.no} saved. Confirm the order to reserve stock and issue the invoice.`);
  } catch (err) {
    res.status(422).page('sales/form', { title: 'New sales order', crumbs: C(['New']), so: null, ...(await formData(req.body.warehouse_id)), old: { ...req.body, items: v.toRows(req.body.items) }, errors: formErrors(err) });
  }
});

// ---------- Quick cash sale (counter / walk-in) ----------
async function quickData() {
  const d = await formData((await stock.warehouses()).find((w) => w.warehouse_type === 'FINISHED_GOODS')?.id);
  return { ...d, walkIn: d.customerOptions.find((c) => c.customer_type === 'WALK_IN') };
}
router.get('/quick', requirePermission('sales.create'), async (req, res) => {
  const d = await quickData();
  const fg = d.warehouses.find((w) => w.warehouse_type === 'FINISHED_GOODS');
  res.page('sales/quick', { title: 'Cash sale', crumbs: C(['Cash sale']), ...d, old: { customer_id: d.walkIn ? d.walkIn.id : '', warehouse_id: fg ? fg.id : '', method: 'CASH', items: [{ uom_code: 'SACK', discount_pct: '0' }] } });
});

router.post('/quick', requirePermission('sales.create', 'sales.confirm', 'sales.deliver', 'payments.receive'), idempotent('sales.quick'), async (req, res) => {
  const perms = req.user.permissions;
  try {
    for (const p of ['sales.create', 'sales.confirm', 'sales.deliver', 'payments.receive']) {
      if (!perms.has(p)) throw new ValidationError({ _form: `A cash sale needs the ${p} permission.` });
    }
    const date = today();
    const data = v.parse(svc.orderSchema, { ...req.body, order_date: date, sale_type: 'CASH', as_quotation: '' });
    const pay = v.parse(v.z.object({ method: v.enumOf(payments.METHODS, 'Payment method'), reference_no: v.optStr(60), tendered: v.optDec(2, { label: 'Amount tendered' }) }), req.body);
    const ctx = audit.actor(req);
    const result = await db.withTransaction(async (tx) => {
      const so = await svc.createInTx(tx, ctx, perms, data);
      const inv = await svc.confirmInTx(tx, ctx, so.id);
      const dr = await svc.deliverInTx(tx, ctx, so.id, { delivery_date: date, notes: 'Counter sale (picked up)' }, 'ALL');
      await tx.query("UPDATE deliveries SET status = 'DELIVERED', delivered_at = UTC_TIMESTAMP(), received_by_name = 'Customer (counter pickup)' WHERE id = ?", [dr.deliveryId]);
      const total = (await tx.queryOne('SELECT total_amount FROM invoices WHERE id = ?', [inv.invoiceId])).total_amount;
      if (pay.tendered && Number(pay.tendered) < Number(total)) throw new ValidationError({ tendered: `Amount tendered is less than the total of ${total}.` });
      await payments.receiveInTx(tx, ctx, { customer_id: data.customer_id, payment_date: date, method: pay.method, reference_no: pay.reference_no, amount: total, notes: `Cash sale ${so.no}` },
        [{ id: inv.invoiceId, amount: total }]);
      return { soId: so.id, total, change: pay.tendered ? (Number(pay.tendered) - Number(total)).toFixed(2) : null };
    });
    notifications.scanLowStock().catch(() => {});
    res.flashRedirect(`/sales/${result.soId}`, `Cash sale completed. Total ₱${result.total}${result.change !== null ? ` · change ₱${result.change}` : ''}.`);
  } catch (err) {
    res.status(422).page('sales/quick', { title: 'Cash sale', crumbs: C(['Cash sale']), ...(await quickData()), old: { ...req.body, items: v.toRows(req.body.items) }, errors: formErrors(err) });
  }
});

// ---------- Invoices ----------
router.get('/invoices', requirePermission('sales.view'), async (req, res) => {
  const l = parseList(req.query, { sorts: { no: 'i.invoice_no', date: 'i.invoice_date, i.id', due: 'i.due_date', total: 'i.total_amount' }, defaultSort: 'date' });
  const where = ['1=1'];
  const params = [];
  if (l.q) { where.push('(i.invoice_no LIKE ? OR c.name LIKE ? OR i.official_receipt_no LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q)); }
  if (['OPEN', 'PARTIALLY_PAID', 'PAID', 'VOID'].includes(req.query.status)) { where.push('i.status = ?'); params.push(req.query.status); }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM invoices i JOIN customers c ON c.id = i.customer_id ${w}`, params);
  const rows = await db.query(`SELECT i.*, c.name AS customer_name, o.so_no, (i.total_amount - i.amount_paid - i.amount_credited) AS balance FROM invoices i
    JOIN customers c ON c.id = i.customer_id JOIN sales_orders o ON o.id = i.sales_order_id ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params);
  res.page('sales/invoices', { title: 'Invoices', crumbs: C(['Invoices']), rows, pg: pageInfo(l, Number(c)) });
});

router.get('/invoices/:invoiceId', requirePermission('sales.view'), async (req, res) => {
  const inv = await db.queryOne('SELECT sales_order_id FROM invoices WHERE id = ?', [req.params.invoiceId]);
  if (!inv) throw new NotFoundError('Invoice');
  const so = await svc.get(inv.sales_order_id);
  const items = await db.query('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id', [req.params.invoiceId]);
  res.page('sales/invoice', { title: so.invoice.invoice_no, crumbs: C(['Invoices', '/sales/invoices'], [so.invoice.invoice_no]), so, items, tin: await settings.get('company.tin', ''),
    address: await settings.get('company.address', ''), taxName: await settings.get('tax.name', 'VAT') });
});

router.post('/invoices/:invoiceId/or', requirePermission('sales.confirm', 'payments.receive'), async (req, res) => {
  const ref = String(req.body.official_receipt_no || '').trim().slice(0, 40);
  const inv = await db.queryOne('SELECT id, official_receipt_no FROM invoices WHERE id = ?', [req.params.invoiceId]);
  if (!inv) throw new NotFoundError('Invoice');
  await db.withTransaction(async (tx) => {
    await tx.query('UPDATE invoices SET official_receipt_no = ? WHERE id = ?', [ref || null, inv.id]);
    await audit.log(tx, audit.actor(req), { action: 'invoice.or_reference_set', entityType: 'invoice', entityId: inv.id, before: { or: inv.official_receipt_no }, after: { or: ref } });
  });
  res.flashRedirect(`/sales/invoices/${inv.id}`, 'Official receipt reference saved.');
});

// ---------- Deliveries ----------
router.get('/deliveries', requirePermission('sales.view'), async (req, res) => {
  const l = parseList(req.query, { sorts: { no: 'd.delivery_no', date: 'd.delivery_date, d.id' }, defaultSort: 'date' });
  const where = ['1=1'];
  const params = [];
  if (l.q) { where.push('(d.delivery_no LIKE ? OR o.so_no LIKE ? OR c.name LIKE ? OR d.vehicle_plate LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q), likeParam(l.q)); }
  if (['DISPATCHED', 'DELIVERED'].includes(req.query.status)) { where.push('d.status = ?'); params.push(req.query.status); }
  const w = `WHERE ${where.join(' AND ')}`;
  const join = 'FROM deliveries d JOIN sales_orders o ON o.id = d.sales_order_id JOIN customers c ON c.id = o.customer_id';
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c ${join} ${w}`, params);
  const rows = await db.query(`SELECT d.*, o.so_no, c.name AS customer_name ${join} ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params);
  res.page('sales/deliveries', { title: 'Deliveries', crumbs: C(['Deliveries']), rows, pg: pageInfo(l, Number(c)) });
});

router.get('/deliveries/:deliveryId', requirePermission('sales.view'), async (req, res) => {
  const d = await db.queryOne('SELECT d.*, u.full_name AS created_by_name FROM deliveries d JOIN users u ON u.id = d.created_by WHERE d.id = ?', [req.params.deliveryId]);
  if (!d) throw new NotFoundError('Delivery');
  const so = await svc.get(d.sales_order_id);
  const items = await db.query(
    `SELECT di.*, p.sku, p.name, p.sack_weight_kg, ib.batch_no, i.uom_code FROM delivery_items di JOIN products p ON p.id = di.product_id JOIN inventory_batches ib ON ib.id = di.batch_id
     JOIN sales_order_items i ON i.id = di.sales_order_item_id WHERE di.delivery_id = ? ORDER BY di.id`, [d.id]
  );
  res.page('sales/delivery', { title: d.delivery_no, crumbs: C(['Deliveries', '/sales/deliveries'], [d.delivery_no]), d, so, items });
});

router.post('/deliveries/:deliveryId/delivered', requirePermission('sales.deliver'), async (req, res) => {
  try {
    await svc.markDelivered(audit.actor(req), req.params.deliveryId, req.body);
    res.flashRedirect(`/sales/deliveries/${req.params.deliveryId}`, 'Delivery marked as received by the customer.');
  } catch (err) {
    res.flashRedirect(`/sales/deliveries/${req.params.deliveryId}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
});

// ---------- Returns ----------
router.get('/returns', requirePermission('sales.view'), async (req, res) => {
  const l = parseList(req.query, { sorts: { date: 'r.return_date, r.id' }, defaultSort: 'date' });
  const [{ c }] = await db.query('SELECT COUNT(*) AS c FROM sales_returns');
  const rows = await db.query(`SELECT r.*, o.so_no, c.name AS customer_name, i.invoice_no FROM sales_returns r JOIN sales_orders o ON o.id = r.sales_order_id
    JOIN customers c ON c.id = r.customer_id JOIN invoices i ON i.id = r.invoice_id ORDER BY ${l.orderBy} ${l.limitSql}`);
  res.page('sales/returns', { title: 'Sales returns & credit memos', crumbs: C(['Returns']), rows, pg: pageInfo(l, Number(c)) });
});

router.get('/returns/:returnId', requirePermission('sales.view'), async (req, res) => {
  const r = await db.queryOne(`SELECT r.*, o.so_no, c.name AS customer_name, c.code AS customer_code, i.invoice_no, u.full_name AS created_by_name FROM sales_returns r
    JOIN sales_orders o ON o.id = r.sales_order_id JOIN customers c ON c.id = r.customer_id JOIN invoices i ON i.id = r.invoice_id JOIN users u ON u.id = r.created_by WHERE r.id = ?`, [req.params.returnId]);
  if (!r) throw new NotFoundError('Return');
  const items = await db.query(`SELECT ri.*, p.sku, p.name, ib.batch_no, un.code AS uom FROM sales_return_items ri JOIN products p ON p.id = ri.product_id
    JOIN units_of_measure un ON un.id = p.base_uom_id JOIN inventory_batches ib ON ib.id = ri.batch_id WHERE ri.sales_return_id = ?`, [r.id]);
  res.page('sales/return', { title: r.return_no, crumbs: C(['Returns', '/sales/returns'], [r.return_no]), r, items });
});

// ---------- Single order ----------
router.get('/:id', requirePermission('sales.view'), async (req, res) => {
  const so = await svc.get(req.params.id);
  res.page('sales/show', { title: so.so_no, crumbs: C([so.so_no]), so, files: await attachments.listFor('sales_order', so.id), todayDate: today() });
});

router.get('/:id/print', requirePermission('sales.view'), async (req, res) => {
  const so = await svc.get(req.params.id);
  res.page('sales/print', { title: so.so_no, crumbs: C([so.so_no, `/sales/${so.id}`], ['Print']), so, address: await settings.get('company.address', '') });
});

router.get('/:id/edit', requirePermission('sales.create'), async (req, res) => {
  const so = await svc.get(req.params.id);
  if (!['QUOTATION', 'DRAFT'].includes(so.status)) return res.flashRedirect(`/sales/${so.id}`, 'Only quotations and drafts can be edited.', 'error');
  return res.page('sales/form', { title: `Edit ${so.so_no}`, crumbs: C([so.so_no, `/sales/${so.id}`], ['Edit']), so, ...(await formData(so.warehouse_id)),
    old: { ...so, as_quotation: so.status === 'QUOTATION', items: so.items.map((i) => ({ ...i, quantity: String(Number(i.quantity)), unit_price: String(Number(i.unit_price)), discount_pct: String(Number(i.discount_pct)) })) } });
});

router.post('/:id', requirePermission('sales.create'), async (req, res) => {
  const so = await svc.get(req.params.id);
  try {
    await svc.update(audit.actor(req), req.user.permissions, so.id, { ...req.body, as_quotation: so.status === 'QUOTATION' ? 'on' : '' });
    res.flashRedirect(`/sales/${so.id}`, 'Order updated.');
  } catch (err) {
    res.status(422).page('sales/form', { title: `Edit ${so.so_no}`, crumbs: C([so.so_no, `/sales/${so.id}`], ['Edit']), so, ...(await formData(req.body.warehouse_id)), old: { ...req.body, items: v.toRows(req.body.items) }, errors: formErrors(err) });
  }
});

const transition = (perm, scope, fn, message) => [requirePermission(perm), idempotent(scope), async (req, res) => {
  try {
    const out = await fn(req);
    res.flashRedirect(out && out.redirect ? out.redirect : `/sales/${req.params.id}`, out && out.message ? out.message : message);
  } catch (err) {
    res.flashRedirect(`/sales/${req.params.id}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
}];

router.post('/:id/convert', ...transition('sales.create', 'so.convert', async (req) => ({ message: `Quotation converted to sales order ${await svc.convertQuotation(audit.actor(req), req.params.id)}.` })));
router.post('/:id/confirm', ...transition('sales.confirm', 'so.confirm', async (req) => {
  const r = await svc.confirm(audit.actor(req), req.params.id);
  return { message: `Order confirmed: stock reserved and invoice ${r.invoiceNo} issued.` };
}));
router.post('/:id/pack', ...transition('sales.deliver', 'so.pack', (req) => svc.pack(audit.actor(req), req.params.id), 'Order marked as packed.'));
router.post('/:id/deliver', ...transition('sales.deliver', 'so.deliver', async (req) => {
  const r = await svc.deliver(audit.actor(req), req.params.id, req.body);
  return { message: `Delivery ${r.deliveryNo} dispatched; stock deducted.`, redirect: `/sales/deliveries/${r.deliveryId}` };
}));
router.post('/:id/cancel', ...transition('sales.cancel', 'so.cancel', (req) => svc.cancel(audit.actor(req), req.params.id, req.body.reason), 'Order cancelled and reservation released.'));
router.post('/:id/return', ...transition('sales.return', 'so.return', async (req) => {
  const r = await svc.createReturn(audit.actor(req), req.params.id, req.body);
  return { message: `Return ${r.no} posted: stock returned and credit memo issued.`, redirect: `/sales/returns/${r.id}` };
}));
router.post('/:id/attachments', requirePermission('sales.create'), ...uploadHandler('sales_order', (req) => svc.get(req.params.id), (req) => `/sales/${req.params.id}`));

module.exports = router;
