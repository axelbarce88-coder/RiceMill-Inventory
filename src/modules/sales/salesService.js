'use strict';

/**
 * Sales cycle.  QUOTATION -> DRAFT -> CONFIRMED -> PACKED -> PARTIALLY_DELIVERED / DELIVERED -> COMPLETED  (or CANCELLED)
 *
 * Fulfillment policy (documented in docs/BUSINESS_RULES.md):
 *   - Confirming an order RESERVES stock (validated under product row locks against on-hand minus other
 *     orders' reservations) and issues the sales invoice (accounts receivable).
 *   - Stock is DEDUCTED when a delivery is dispatched (partial deliveries allowed), valued at weighted-average cost.
 *   - Returns put stock back as a new lot at the original delivery cost and issue a credit memo that reduces the
 *     invoice balance; any excess becomes customer credit. Original documents are never altered or deleted.
 */
const db = require('../../database/pool');
const inventory = require('../../services/inventoryService');
const sequence = require('../../services/sequenceService');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const notifications = require('../../services/notificationService');
const customers = require('../customers/customerService');
const { refreshInvoice, maybeCompleteOrder } = require('./salesStatus');
const { Decimal, D, money, qty, rate, sum } = require('../../utils/decimal');
const { NotFoundError, ValidationError, ConflictError, ForbiddenError, InsufficientStockError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { toBase, fromBase } = require('../../utils/units');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');
const { addDays } = require('../../utils/dates');

const OPEN = ['CONFIRMED', 'PACKED', 'PARTIALLY_DELIVERED'];

const lineSchema = v.z.object({
  product_id: v.id('Product'),
  uom_code: v.enumOf(['KG', 'SACK', 'MT', 'PCS'], 'Unit'),
  quantity: v.dec(3, { gt: 0, label: 'Quantity' }),
  unit_price: v.dec(4, { label: 'Unit price' }),
  discount_pct: v.z.preprocess((x) => (x === '' || x === undefined ? '0' : x), v.dec(3, { max: 100, label: 'Discount %' })),
  preferred_batch_id: v.optId('Lot'),
});

const orderSchema = v.z.object({
  customer_id: v.id('Customer'),
  warehouse_id: v.id('Warehouse'),
  order_date: v.date('Order date'),
  required_date: v.optDate('Required date'),
  sale_type: v.enumOf(['CASH', 'CREDIT'], 'Sale type'),
  delivery_charge: v.z.preprocess((x) => (x === '' || x === undefined ? '0' : x), v.dec(2, { label: 'Delivery charge' })),
  delivery_address: v.optStr(255),
  notes: v.optStr(500),
  as_quotation: v.checkbox(),
  items: v.rows(lineSchema),
});

/** Computes line and document totals. Tax (when enabled) is exclusive: (subtotal - discounts + delivery) x rate. */
async function computeTotals(tx, data) {
  const ids = [...new Set(data.items.map((i) => i.product_id))];
  const products = await tx.query(
    `SELECT p.*, u.code AS base_uom_code FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id WHERE p.id IN (${db.placeholders(ids.length)})`, ids
  );
  const pmap = new Map(products.map((p) => [Number(p.id), p]));
  const lines = data.items.map((it, i) => {
    const p = pmap.get(it.product_id);
    if (!p || p.archived_at || !Number(p.is_sellable)) throw new ValidationError({ [`items.${i}.product_id`]: 'Choose an active, sellable product.' });
    let base;
    try {
      base = toBase(p, it.uom_code, it.quantity);
    } catch (e) {
      throw new ValidationError({ [`items.${i}.uom_code`]: Object.values(e.fieldErrors)[0] });
    }
    if (D(base).lte(0)) throw new ValidationError({ [`items.${i}.quantity`]: 'Quantity is too small.' });
    const gross = D(it.quantity).times(it.unit_price);
    const discount = D(money(gross.times(it.discount_pct).div(100)));
    return { ...it, product: p, quantity_base: base, gross: money(gross), discount_amount: discount.toFixed(2), line_total: money(D(money(gross)).minus(discount)) };
  });
  const subtotal = sum(lines.map((l) => l.gross));
  const discountTotal = sum(lines.map((l) => l.discount_amount));
  const taxEnabled = await settings.get('tax.enabled', false);
  const taxRate = taxEnabled ? await settings.getNumber('tax.rate_pct', '0') : '0';
  const taxable = subtotal.minus(discountTotal).plus(data.delivery_charge || 0);
  const tax = D(money(taxable.times(taxRate).div(100)));
  return {
    lines, subtotal: money(subtotal), discountTotal: money(discountTotal), deliveryCharge: money(data.delivery_charge || 0),
    taxRate: D(taxRate).toFixed(3), tax: tax.toFixed(2), grandTotal: money(taxable.plus(tax)),
  };
}

async function assertDiscountAuthorized(ctx, permissions, lines) {
  const max = await settings.getNumber('sales.max_discount_pct', '0');
  const over = lines.findIndex((l) => D(l.discount_pct).gt(max));
  if (over === -1) return null;
  if (!permissions.has('sales.discount.approve')) {
    throw new ForbiddenError(`Line ${over + 1}: a discount above ${max}% needs a user with discount authorization.`);
  }
  return ctx.userId;
}

async function validateHeader(tx, data) {
  const c = await tx.queryOne('SELECT id, status, archived_at FROM customers WHERE id = ?', [data.customer_id]);
  if (!c || c.archived_at || c.status !== 'ACTIVE') throw new ValidationError({ customer_id: 'Choose an active customer.' });
  const w = await tx.queryOne('SELECT is_active FROM warehouses WHERE id = ?', [data.warehouse_id]);
  if (!w || !Number(w.is_active)) throw new ValidationError({ warehouse_id: 'Choose an active warehouse.' });
}

async function writeLines(tx, soId, lines) {
  await tx.query('DELETE FROM sales_order_items WHERE sales_order_id = ?', [soId]);
  for (const l of lines) {
    await tx.query(
      `INSERT INTO sales_order_items (sales_order_id, product_id, uom_code, quantity, quantity_base, unit_price, discount_pct, discount_amount, line_total, preferred_batch_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [soId, l.product_id, l.uom_code, l.quantity, l.quantity_base, l.unit_price, l.discount_pct, l.discount_amount, l.line_total, l.preferred_batch_id || null]
    );
  }
}

async function createInTx(tx, ctx, permissions, data) {
  await validateHeader(tx, data);
  const t = await computeTotals(tx, data);
  const discountBy = await assertDiscountAuthorized(ctx, permissions, t.lines);
  const status = data.as_quotation ? 'QUOTATION' : 'DRAFT';
  const no = await sequence.next(tx, data.as_quotation ? 'QT' : 'SO');
  const r = await tx.query(
    `INSERT INTO sales_orders (so_no, customer_id, warehouse_id, order_date, required_date, sale_type, status, subtotal, discount_total, delivery_charge, tax_rate, tax_amount,
       grand_total, discount_approved_by, delivery_address, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [no, data.customer_id, data.warehouse_id, data.order_date, data.required_date || null, data.sale_type, status, t.subtotal, t.discountTotal, t.deliveryCharge, t.taxRate, t.tax,
      t.grandTotal, discountBy, data.delivery_address || null, data.notes || null, ctx.userId]
  );
  await writeLines(tx, r.insertId, t.lines);
  await audit.log(tx, ctx, { action: data.as_quotation ? 'quotation.created' : 'sales_order.created', entityType: 'sales_order', entityId: r.insertId, approvedBy: discountBy,
    after: { so_no: no, grand_total: t.grandTotal, items: t.lines.map((l) => ({ product_id: l.product_id, qty: l.quantity, uom: l.uom_code, price: l.unit_price, discount_pct: l.discount_pct })) } });
  return { id: r.insertId, no };
}

async function create(ctx, permissions, body) {
  const data = v.parse(orderSchema, body);
  return db.withTransaction((tx) => createInTx(tx, ctx, permissions, data));
}

async function lockOrder(tx, id, allowed) {
  const so = await tx.queryOne('SELECT * FROM sales_orders WHERE id = ? FOR UPDATE', [id]);
  if (!so) throw new NotFoundError('Sales order');
  if (allowed && !allowed.includes(so.status)) throw new ConflictError(`Order ${so.so_no} is ${so.status.replace(/_/g, ' ').toLowerCase()}; this action is not allowed.`);
  return so;
}

async function update(ctx, permissions, id, body) {
  const data = v.parse(orderSchema, body);
  return db.withTransaction(async (tx) => {
    const so = await lockOrder(tx, id, ['QUOTATION', 'DRAFT']);
    await validateHeader(tx, data);
    const t = await computeTotals(tx, data);
    const discountBy = await assertDiscountAuthorized(ctx, permissions, t.lines);
    await tx.query(
      `UPDATE sales_orders SET customer_id = ?, warehouse_id = ?, order_date = ?, required_date = ?, sale_type = ?, subtotal = ?, discount_total = ?, delivery_charge = ?, tax_rate = ?,
         tax_amount = ?, grand_total = ?, discount_approved_by = ?, delivery_address = ?, notes = ? WHERE id = ?`,
      [data.customer_id, data.warehouse_id, data.order_date, data.required_date || null, data.sale_type, t.subtotal, t.discountTotal, t.deliveryCharge, t.taxRate, t.tax, t.grandTotal,
        discountBy, data.delivery_address || null, data.notes || null, id]
    );
    await writeLines(tx, id, t.lines);
    await audit.log(tx, ctx, { action: 'sales_order.updated', entityType: 'sales_order', entityId: id, before: { grand_total: so.grand_total }, after: { grand_total: t.grandTotal }, approvedBy: discountBy });
  });
}

async function convertQuotation(ctx, id) {
  return db.withTransaction(async (tx) => {
    const so = await lockOrder(tx, id, ['QUOTATION']);
    const no = await sequence.next(tx, 'SO');
    await tx.query("UPDATE sales_orders SET status = 'DRAFT', so_no = ?, notes = CONCAT_WS(' ', notes, ?) WHERE id = ?", [no, `(Converted from quotation ${so.so_no})`, id]);
    await audit.log(tx, ctx, { action: 'quotation.converted', entityType: 'sales_order', entityId: id, before: { so_no: so.so_no }, after: { so_no: no } });
    return no;
  });
}

/** Confirms an order: reserves stock (row-locked availability check), checks credit, issues the invoice. */
async function confirmInTx(tx, ctx, id) {
  const so = await lockOrder(tx, id, ['DRAFT']);
  const items = await tx.query('SELECT * FROM sales_order_items WHERE sales_order_id = ? ORDER BY id', [id]);
  if (!items.length) throw new ValidationError({ _form: 'The order has no lines.' });
  const products = await inventory.lockProducts(tx, items.map((i) => i.product_id));

  const need = new Map();
  for (const i of items) need.set(Number(i.product_id), (need.get(Number(i.product_id)) || D(0)).plus(i.quantity_base));
  for (const [pid, q] of need) {
    const free = await inventory.available(tx, pid, so.warehouse_id, id);
    if (free.lt(q)) {
      const p = products.get(pid);
      throw new InsufficientStockError(`Insufficient stock for ${p.sku}: ordered ${qty(q)} ${p.base_uom_code}, available ${qty(free.gt(0) ? free : 0)} ${p.base_uom_code} in this warehouse.`);
    }
  }

  const customer = await tx.queryOne('SELECT * FROM customers WHERE id = ? FOR UPDATE', [so.customer_id]);
  if (customer.status !== 'ACTIVE' || customer.archived_at) throw new ValidationError({ _form: 'The customer is not active.' });
  if (so.sale_type === 'CREDIT' && customer.credit_limit !== null && (await settings.get('sales.enforce_credit_limit', true))) {
    const outstanding = await customers.receivable(customer.id, tx);
    if (outstanding.plus(so.grand_total).gt(customer.credit_limit)) {
      throw new ConflictError(`Credit limit exceeded: outstanding ${money(outstanding)} + this order ${so.grand_total} > limit ${customer.credit_limit}.`);
    }
  }

  const invNo = await sequence.next(tx, 'SI');
  const terms = so.sale_type === 'CASH' ? 0 : Number(customer.payment_terms_days || (await settings.getNumber('sales.default_terms_days', '30')));
  const inv = await tx.query(
    `INSERT INTO invoices (invoice_no, sales_order_id, customer_id, invoice_date, due_date, subtotal, discount_total, delivery_charge, tax_amount, total_amount, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [invNo, id, so.customer_id, so.order_date, addDays(so.order_date, terms), so.subtotal, so.discount_total, so.delivery_charge, so.tax_amount, so.grand_total, ctx.userId]
  );
  for (const i of items) {
    const p = products.get(Number(i.product_id));
    await tx.query(
      'INSERT INTO invoice_items (invoice_id, sales_order_item_id, product_id, description, uom_code, quantity, unit_price, discount_amount, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [inv.insertId, i.id, i.product_id, `${p.sku} ${p.name}`.slice(0, 200), i.uom_code, i.quantity, i.unit_price, i.discount_amount, i.line_total]
    );
  }
  await tx.query("UPDATE sales_orders SET status = 'CONFIRMED', confirmed_by = ?, confirmed_at = UTC_TIMESTAMP() WHERE id = ?", [ctx.userId, id]);
  await audit.log(tx, ctx, { action: 'sales_order.confirmed', entityType: 'sales_order', entityId: id, after: { so_no: so.so_no, invoice_no: invNo, total: so.grand_total } });
  return { invoiceId: inv.insertId, invoiceNo: invNo };
}

async function confirm(ctx, id) {
  return db.withTransaction((tx) => confirmInTx(tx, ctx, id));
}

async function pack(ctx, id) {
  await db.withTransaction(async (tx) => {
    await lockOrder(tx, id, ['CONFIRMED']);
    await tx.query("UPDATE sales_orders SET status = 'PACKED', packed_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    await audit.log(tx, ctx, { action: 'sales_order.packed', entityType: 'sales_order', entityId: id });
  });
}

const deliverySchema = v.z.object({
  delivery_date: v.date('Delivery date'),
  driver_name: v.optStr(100),
  vehicle_plate: v.optStr(20),
  delivery_address: v.optStr(255),
  notes: v.optStr(255),
});

/**
 * Dispatches a delivery. `quantities` maps sales_order_item_id -> quantity in the line's entered unit.
 * Pass 'ALL' to dispatch every remaining quantity.
 */
async function deliverInTx(tx, ctx, id, header, quantities) {
  const so = await lockOrder(tx, id, OPEN);
  const items = await tx.query(
    'SELECT i.*, p.sku, p.sack_weight_kg, u.code AS base_uom_code FROM sales_order_items i JOIN products p ON p.id = i.product_id JOIN units_of_measure u ON u.id = p.base_uom_id WHERE i.sales_order_id = ? ORDER BY i.id', [id]
  );
  await inventory.lockProducts(tx, items.map((i) => i.product_id));
  const lines = [];
  for (const it of items) {
    const remaining = D(it.quantity_base).minus(it.qty_delivered_base);
    let base;
    if (quantities === 'ALL') base = remaining;
    else {
      const raw = quantities[String(it.id)];
      if (raw === undefined || String(raw).trim() === '') continue;
      if (!/^\d{1,13}(\.\d{1,3})?$/.test(String(raw).trim())) throw new ValidationError({ [`qty_${it.id}`]: `${it.sku}: enter a valid quantity.` });
      base = D(toBase(it, it.uom_code, String(raw).trim()));
    }
    if (base.lte(0)) continue;
    if (base.gt(remaining)) throw new ValidationError({ [`qty_${it.id}`]: `${it.sku}: only ${fromBase(it, it.uom_code, remaining)} ${it.uom_code} remain to deliver.` });
    lines.push({ it, base });
  }
  if (!lines.length) throw new ValidationError({ _form: 'Enter at least one quantity to deliver.' });

  const no = await sequence.next(tx, 'DR');
  const d = await tx.query(
    'INSERT INTO deliveries (delivery_no, sales_order_id, warehouse_id, delivery_date, driver_name, vehicle_plate, delivery_address, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [no, id, so.warehouse_id, header.delivery_date, header.driver_name || null, header.vehicle_plate || null, header.delivery_address || so.delivery_address || null, header.notes || null, ctx.userId]
  );
  const reference = { type: 'DELIVERY', id: d.insertId, no };
  let cost = D(0);
  for (const { it, base } of lines) {
    const allocs = await inventory.stockOut(tx, ctx, {
      productId: it.product_id, warehouseId: so.warehouse_id, batchId: it.preferred_batch_id || null, quantity: qty(base), type: 'SALE_OUT', reference,
      reason: `${so.so_no}`, enteredUom: it.uom_code, enteredQty: fromBase(it, it.uom_code, base), excludeSalesOrderId: id,
    });
    for (const a of allocs) {
      await tx.query('INSERT INTO delivery_items (delivery_id, sales_order_item_id, product_id, batch_id, quantity_base, unit_cost, total_cost) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [d.insertId, it.id, it.product_id, a.batchId, a.quantity, a.unitCost, a.totalCost]);
      cost = cost.plus(a.totalCost);
    }
    await tx.query('UPDATE sales_order_items SET qty_delivered_base = qty_delivered_base + ? WHERE id = ?', [qty(base), it.id]);
  }
  await tx.query('UPDATE deliveries SET total_cost = ? WHERE id = ?', [cost.toFixed(2), d.insertId]);
  const left = await tx.queryOne('SELECT COALESCE(SUM(quantity_base - qty_delivered_base), 0) AS r FROM sales_order_items WHERE sales_order_id = ?', [id]);
  const status = D(left.r).lte(0) ? 'DELIVERED' : 'PARTIALLY_DELIVERED';
  await tx.query('UPDATE sales_orders SET status = ? WHERE id = ?', [status, id]);
  if (status === 'DELIVERED') await maybeCompleteOrder(tx, id);
  await audit.log(tx, ctx, { action: 'delivery.dispatched', entityType: 'delivery', entityId: d.insertId, after: { delivery_no: no, so_no: so.so_no, cost: cost.toFixed(2), lines: lines.map((l) => ({ item: l.it.id, qty: qty(l.base) })) } });
  return { deliveryId: d.insertId, deliveryNo: no };
}

async function deliver(ctx, id, body) {
  const header = v.parse(deliverySchema, body);
  const quantities = {};
  for (const [k, val] of Object.entries(body || {})) if (/^qty_\d+$/.test(k)) quantities[k.slice(4)] = val;
  const r = await db.withTransaction((tx) => deliverInTx(tx, ctx, id, header, body.deliver_all === '1' ? 'ALL' : quantities));
  notifications.scanLowStock().catch(() => {});
  return r;
}

async function markDelivered(ctx, deliveryId, body) {
  const receivedBy = String((body && body.received_by_name) || '').trim().slice(0, 100);
  if (receivedBy.length < 2) throw new ValidationError({ received_by_name: 'Enter the name of the person who received the goods.' });
  return db.withTransaction(async (tx) => {
    const d = await tx.queryOne('SELECT * FROM deliveries WHERE id = ? FOR UPDATE', [deliveryId]);
    if (!d) throw new NotFoundError('Delivery');
    if (d.status !== 'DISPATCHED') throw new ConflictError('This delivery is already marked as delivered.');
    await tx.query("UPDATE deliveries SET status = 'DELIVERED', received_by_name = ?, delivered_at = UTC_TIMESTAMP() WHERE id = ?", [receivedBy, deliveryId]);
    await audit.log(tx, ctx, { action: 'delivery.received', entityType: 'delivery', entityId: deliveryId, after: { received_by: receivedBy } });
    return d.sales_order_id;
  });
}

async function cancel(ctx, id, reason) {
  if (!reason || String(reason).trim().length < 3) throw new ValidationError({ reason: 'A reason is required.' });
  await db.withTransaction(async (tx) => {
    const so = await lockOrder(tx, id, ['QUOTATION', 'DRAFT', 'CONFIRMED', 'PACKED']);
    const delivered = await tx.queryOne('SELECT COALESCE(SUM(qty_delivered_base), 0) AS d FROM sales_order_items WHERE sales_order_id = ?', [id]);
    if (D(delivered.d).gt(0)) throw new ConflictError('Goods have been delivered; use a sales return instead of cancelling.');
    const inv = await tx.queryOne('SELECT * FROM invoices WHERE sales_order_id = ? FOR UPDATE', [id]);
    if (inv) {
      if (D(inv.amount_paid).gt(0) || D(inv.amount_credited).gt(0)) throw new ConflictError('Payments are applied to this invoice. Void the payments first.');
      await tx.query("UPDATE invoices SET status = 'VOID', void_reason = ? WHERE id = ?", [`Order cancelled: ${String(reason).slice(0, 200)}`, inv.id]);
    }
    // Releasing the reservation is implicit: CANCELLED orders are excluded from reserved quantities.
    await tx.query("UPDATE sales_orders SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(), cancel_reason = ? WHERE id = ?", [String(reason).slice(0, 255), id]);
    await audit.log(tx, ctx, { action: 'sales_order.cancelled', entityType: 'sales_order', entityId: id, reason, before: { status: so.status } });
  });
}

// ---------- Returns / credit memos ----------
async function createReturn(ctx, id, body) {
  const reason = String((body && body.reason) || '').trim();
  if (reason.length < 5) throw new ValidationError({ reason: 'Describe the reason for the return (min. 5 characters).' });
  const returnDate = v.parse(v.z.object({ return_date: v.date('Return date') }), body).return_date;
  return db.withTransaction(async (tx) => {
    const so = await lockOrder(tx, id, ['PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED']);
    const inv = await tx.queryOne("SELECT * FROM invoices WHERE sales_order_id = ? AND status <> 'VOID' FOR UPDATE", [id]);
    if (!inv) throw new ConflictError('No active invoice for this order.');
    const items = await tx.query(
      'SELECT i.*, p.sku, p.sack_weight_kg, u.code AS base_uom_code FROM sales_order_items i JOIN products p ON p.id = i.product_id JOIN units_of_measure u ON u.id = p.base_uom_id WHERE i.sales_order_id = ?', [id]
    );
    await inventory.lockProducts(tx, items.map((i) => i.product_id));
    const lines = [];
    for (const it of items) {
      const raw = body[`ret_${it.id}`];
      if (raw === undefined || String(raw).trim() === '') continue;
      if (!/^\d{1,13}(\.\d{1,3})?$/.test(String(raw).trim())) throw new ValidationError({ [`ret_${it.id}`]: `${it.sku}: enter a valid quantity.` });
      const base = D(toBase(it, it.uom_code, String(raw).trim()));
      if (base.lte(0)) continue;
      const returnable = D(it.qty_delivered_base).minus(it.qty_returned_base);
      if (base.gt(returnable)) throw new ValidationError({ [`ret_${it.id}`]: `${it.sku}: at most ${fromBase(it, it.uom_code, returnable)} ${it.uom_code} can be returned.` });
      const condition = body[`cond_${it.id}`] === 'DAMAGED' ? 'DAMAGED' : 'RESALABLE';
      // Credit = net line price per base unit x returned quantity, plus the proportional tax.
      const net = D(it.line_total).div(it.quantity_base).times(base);
      const credit = net.plus(net.times(so.tax_rate).div(100));
      const costRow = await tx.queryOne('SELECT COALESCE(SUM(total_cost) / NULLIF(SUM(quantity_base), 0), 0) AS c FROM delivery_items WHERE sales_order_item_id = ?', [it.id]);
      lines.push({ it, base, condition, credit: money(credit), unitCost: rate(costRow.c) });
    }
    if (!lines.length) throw new ValidationError({ _form: 'Enter at least one quantity to return.' });

    const no = await sequence.next(tx, 'CM');
    const totalCredit = sum(lines.map((l) => l.credit));
    const outstanding = D(inv.total_amount).minus(inv.amount_paid).minus(inv.amount_credited);
    const applied = Decimal.min(totalCredit, outstanding.gt(0) ? outstanding : D(0));
    const toCustomer = totalCredit.minus(applied);
    const r = await tx.query(
      `INSERT INTO sales_returns (return_no, sales_order_id, invoice_id, customer_id, warehouse_id, return_date, reason, credit_amount, applied_to_invoice, credited_to_customer, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, id, inv.id, so.customer_id, so.warehouse_id, returnDate, reason.slice(0, 255), money(totalCredit), money(applied), money(toCustomer), ctx.userId]
    );
    const reference = { type: 'SALES_RETURN', id: r.insertId, no };
    let costTotal = D(0);
    for (const l of lines) {
      const lot = await inventory.createBatch(tx, { productId: l.it.product_id, sourceType: 'RETURN', sourceRef: no, receivedDate: returnDate, unitCost: l.unitCost,
        qualityGrade: l.condition === 'DAMAGED' ? 'DAMAGED (returned)' : 'Returned', notes: `Return from ${so.so_no}` });
      await inventory.stockIn(tx, ctx, { productId: l.it.product_id, warehouseId: so.warehouse_id, batchId: lot.id, quantity: qty(l.base), unitCost: l.unitCost, type: 'RETURN_IN',
        reference, reason: `${l.condition}: ${reason}`.slice(0, 255), enteredUom: l.it.uom_code, enteredQty: fromBase(l.it, l.it.uom_code, l.base) });
      await tx.query('INSERT INTO sales_return_items (sales_return_id, sales_order_item_id, product_id, batch_id, quantity_base, item_condition, credit_amount, unit_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [r.insertId, l.it.id, l.it.product_id, lot.id, qty(l.base), l.condition, l.credit, l.unitCost]);
      await tx.query('UPDATE sales_order_items SET qty_returned_base = qty_returned_base + ? WHERE id = ?', [qty(l.base), l.it.id]);
      costTotal = costTotal.plus(D(l.unitCost).times(l.base));
    }
    await tx.query('UPDATE sales_returns SET cost_total = ? WHERE id = ?', [money(costTotal), r.insertId]);
    if (applied.gt(0)) await tx.query('UPDATE invoices SET amount_credited = amount_credited + ? WHERE id = ?', [money(applied), inv.id]);
    if (toCustomer.gt(0)) await tx.query('UPDATE customers SET credit_balance = credit_balance + ? WHERE id = ?', [money(toCustomer), so.customer_id]);
    await refreshInvoice(tx, inv.id);
    await audit.log(tx, ctx, { action: 'sales_return.posted', entityType: 'sales_return', entityId: r.insertId, reason,
      after: { return_no: no, so_no: so.so_no, credit: money(totalCredit), applied_to_invoice: money(applied), customer_credit: money(toCustomer) } });
    return { id: r.insertId, no };
  });
}

// ---------- Read models ----------
async function get(id) {
  const so = await db.queryOne(
    `SELECT o.*, c.name AS customer_name, c.code AS customer_code, c.address AS customer_address, c.phone AS customer_phone, c.tin AS customer_tin, c.credit_balance,
       w.code AS warehouse_code, w.name AS warehouse_name, cu.full_name AS created_by_name, fu.full_name AS confirmed_by_name, du.full_name AS discount_approved_by_name
     FROM sales_orders o JOIN customers c ON c.id = o.customer_id JOIN warehouses w ON w.id = o.warehouse_id JOIN users cu ON cu.id = o.created_by
     LEFT JOIN users fu ON fu.id = o.confirmed_by LEFT JOIN users du ON du.id = o.discount_approved_by WHERE o.id = ?`, [id]
  );
  if (!so) throw new NotFoundError('Sales order');
  so.items = await db.query(
    `SELECT i.*, p.sku, p.name AS product_name, p.sack_weight_kg, u.code AS base_uom_code, ib.batch_no AS preferred_batch_no FROM sales_order_items i JOIN products p ON p.id = i.product_id
     JOIN units_of_measure u ON u.id = p.base_uom_id LEFT JOIN inventory_batches ib ON ib.id = i.preferred_batch_id WHERE i.sales_order_id = ? ORDER BY i.id`, [id]
  );
  for (const it of so.items) {
    it.remaining_entered = fromBase(it, it.uom_code, D(it.quantity_base).minus(it.qty_delivered_base));
    it.returnable_entered = fromBase(it, it.uom_code, D(it.qty_delivered_base).minus(it.qty_returned_base));
    it.delivered_entered = fromBase(it, it.uom_code, it.qty_delivered_base);
  }
  so.invoice = await db.queryOne('SELECT * FROM invoices WHERE sales_order_id = ?', [id]);
  so.deliveries = await db.query('SELECT d.*, u.full_name AS created_by_name FROM deliveries d JOIN users u ON u.id = d.created_by WHERE d.sales_order_id = ? ORDER BY d.id', [id]);
  so.returns = await db.query('SELECT * FROM sales_returns WHERE sales_order_id = ? ORDER BY id', [id]);
  so.payments = so.invoice ? await db.query(
    `SELECT p.*, a.amount AS allocated FROM payment_allocations a JOIN payments p ON p.id = a.payment_id WHERE a.invoice_id = ? ORDER BY p.id`, [so.invoice.id]
  ) : [];
  return so;
}

async function list(query) {
  const l = parseList(query, { sorts: { no: 'o.so_no', date: 'o.order_date, o.id', total: 'o.grand_total' }, defaultSort: 'date' });
  const where = ['1=1'];
  const params = [];
  if (l.q) { where.push('(o.so_no LIKE ? OR c.name LIKE ? OR c.code LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q)); }
  const statuses = ['QUOTATION', 'DRAFT', 'CONFIRMED', 'PACKED', 'PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED', 'CANCELLED'];
  if (statuses.includes(query.status)) { where.push('o.status = ?'); params.push(query.status); }
  if (query.status === 'PENDING_DELIVERY') where.push("o.status IN ('CONFIRMED','PACKED','PARTIALLY_DELIVERED')");
  if (/^\d+$/.test(query.customer_id || '')) { where.push('o.customer_id = ?'); params.push(Number(query.customer_id)); }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM sales_orders o JOIN customers c ON c.id = o.customer_id ${w}`, params);
  const rows = await db.query(
    `SELECT o.*, c.name AS customer_name, i.invoice_no, i.status AS invoice_status, (i.total_amount - i.amount_paid - i.amount_credited) AS balance
     FROM sales_orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN invoices i ON i.sales_order_id = o.id ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params
  );
  return { rows, pg: pageInfo(l, Number(c)) };
}

module.exports = {
  orderSchema, deliverySchema, OPEN, computeTotals, createInTx, create, update, convertQuotation, confirmInTx, confirm, pack, deliverInTx, deliver, markDelivered, cancel, createReturn, get, list,
};
