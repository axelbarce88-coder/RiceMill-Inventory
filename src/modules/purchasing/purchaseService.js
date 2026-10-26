'use strict';

const db = require('../../database/pool');
const sequence = require('../../services/sequenceService');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const notifications = require('../../services/notificationService');
const { D, money, sum } = require('../../utils/decimal');
const { NotFoundError, ValidationError, ConflictError, ForbiddenError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');
const { placeholders } = require('../../database/pool');

const schema = v.z.object({
  supplier_id: v.id('Supplier'),
  warehouse_id: v.id('Delivery warehouse'),
  order_date: v.date('Order date'),
  expected_date: v.optDate('Expected delivery date'),
  notes: v.optStr(500),
  items: v.rows(v.z.object({
    product_id: v.id('Product'),
    quantity_kg: v.dec(3, { gt: 0, label: 'Expected quantity' }),
    price_per_kg: v.dec(4, { label: 'Price per kg' }),
    notes: v.optStr(255),
  })),
});

async function validateRefs(tx, data) {
  const supplier = await tx.queryOne("SELECT id, status, archived_at FROM suppliers WHERE id = ?", [data.supplier_id]);
  if (!supplier || supplier.archived_at || supplier.status !== 'ACTIVE') throw new ValidationError({ supplier_id: 'Choose an active supplier.' });
  const wh = await tx.queryOne('SELECT id, is_active FROM warehouses WHERE id = ?', [data.warehouse_id]);
  if (!wh || !Number(wh.is_active)) throw new ValidationError({ warehouse_id: 'Choose an active warehouse.' });
  if (data.expected_date && data.expected_date < data.order_date) throw new ValidationError({ expected_date: 'Expected date cannot be before the order date.' });
  const ids = [...new Set(data.items.map((i) => i.product_id))];
  const rows = await tx.query(
    `SELECT p.id, p.is_purchasable, p.archived_at, u.code AS uom FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id WHERE p.id IN (${placeholders(ids.length)})`, ids
  );
  const map = new Map(rows.map((r) => [Number(r.id), r]));
  data.items.forEach((it, i) => {
    const p = map.get(it.product_id);
    if (!p || p.archived_at || !Number(p.is_purchasable)) throw new ValidationError({ [`items.${i}.product_id`]: 'Choose a purchasable, active product.' });
    if (p.uom !== 'KG') throw new ValidationError({ [`items.${i}.product_id`]: 'Purchase orders are in kilograms; choose a weight-based product.' });
  });
}

function totals(items) {
  const lines = items.map((it) => ({ ...it, line_total: money(D(it.quantity_kg).times(it.price_per_kg)) }));
  return { lines, total: money(sum(lines.map((l) => l.line_total))) };
}

async function writeItems(tx, poId, lines) {
  await tx.query('DELETE FROM purchase_order_items WHERE purchase_order_id = ?', [poId]);
  for (const l of lines) {
    await tx.query('INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity_kg, price_per_kg, line_total, notes) VALUES (?, ?, ?, ?, ?, ?)',
      [poId, l.product_id, l.quantity_kg, l.price_per_kg, l.line_total, l.notes || null]);
  }
}

async function create(ctx, body) {
  const data = v.parse(schema, body);
  return db.withTransaction(async (tx) => {
    await validateRefs(tx, data);
    const { lines, total } = totals(data.items);
    const no = await sequence.next(tx, 'PO');
    const r = await tx.query(
      'INSERT INTO purchase_orders (po_no, supplier_id, warehouse_id, order_date, expected_date, estimated_total, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [no, data.supplier_id, data.warehouse_id, data.order_date, data.expected_date || null, total, data.notes || null, ctx.userId]
    );
    await writeItems(tx, r.insertId, lines);
    await audit.log(tx, ctx, { action: 'po.created', entityType: 'purchase_order', entityId: r.insertId, after: { po_no: no, total, ...data } });
    return r.insertId;
  });
}

async function update(ctx, id, body) {
  const data = v.parse(schema, body);
  return db.withTransaction(async (tx) => {
    const po = await tx.queryOne('SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE', [id]);
    if (!po) throw new NotFoundError('Purchase order');
    if (!['DRAFT', 'REJECTED'].includes(po.status)) throw new ConflictError('Only draft or rejected purchase orders can be edited.');
    await validateRefs(tx, data);
    const { lines, total } = totals(data.items);
    await tx.query("UPDATE purchase_orders SET supplier_id = ?, warehouse_id = ?, order_date = ?, expected_date = ?, estimated_total = ?, notes = ?, status = 'DRAFT' WHERE id = ?",
      [data.supplier_id, data.warehouse_id, data.order_date, data.expected_date || null, total, data.notes || null, id]);
    await writeItems(tx, id, lines);
    await audit.log(tx, ctx, { action: 'po.updated', entityType: 'purchase_order', entityId: id, before: { total: po.estimated_total, status: po.status }, after: { total, ...data } });
  });
}

/** Locks the PO and asserts it is in one of the allowed states (guards every workflow transition). */
async function lockInState(tx, id, allowed) {
  const po = await tx.queryOne('SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE', [id]);
  if (!po) throw new NotFoundError('Purchase order');
  if (!allowed.includes(po.status)) throw new ConflictError(`This purchase order is ${po.status.replace(/_/g, ' ').toLowerCase()}; the action is not allowed.`);
  return po;
}

async function submit(ctx, id) {
  const result = await db.withTransaction(async (tx) => {
    const po = await lockInState(tx, id, ['DRAFT']);
    const threshold = await settings.getNumber('approval.po_threshold', '0');
    if (D(threshold).gt(0) && D(po.estimated_total).lt(threshold)) {
      await tx.query("UPDATE purchase_orders SET status = 'APPROVED', submitted_at = UTC_TIMESTAMP(), approved_at = UTC_TIMESTAMP(), approval_notes = ? WHERE id = ?",
        [`Auto-approved: below threshold of ${threshold}`, id]);
      await audit.log(tx, ctx, { action: 'po.auto_approved', entityType: 'purchase_order', entityId: id, reason: `Estimated total ${po.estimated_total} below approval threshold ${threshold}` });
      return 'APPROVED';
    }
    await tx.query("UPDATE purchase_orders SET status = 'PENDING_APPROVAL', submitted_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    await audit.log(tx, ctx, { action: 'po.submitted', entityType: 'purchase_order', entityId: id });
    return 'PENDING_APPROVAL';
  });
  notifications.scanPendingApprovals().catch(() => {});
  return result;
}

async function decide(ctx, id, approve, notes) {
  if (!approve && (!notes || String(notes).trim().length < 3)) throw new ValidationError({ reason: 'A reason is required to reject.' });
  await db.withTransaction(async (tx) => {
    const po = await lockInState(tx, id, ['PENDING_APPROVAL']);
    const allowSelf = await settings.get('approval.allow_self_approval', false);
    if (!allowSelf && Number(po.created_by) === Number(ctx.userId)) throw new ForbiddenError('You cannot approve or reject a purchase order you prepared.');
    await tx.query(`UPDATE purchase_orders SET status = ?, approved_by = ?, approved_at = UTC_TIMESTAMP(), approval_notes = ? WHERE id = ?`,
      [approve ? 'APPROVED' : 'REJECTED', ctx.userId, notes ? String(notes).slice(0, 255) : null, id]);
    await audit.log(tx, ctx, { action: approve ? 'po.approved' : 'po.rejected', entityType: 'purchase_order', entityId: id, reason: notes || null, approvedBy: ctx.userId,
      before: { status: po.status }, after: { status: approve ? 'APPROVED' : 'REJECTED' } });
  });
  notifications.scanPendingApprovals().catch(() => {});
}

async function close(ctx, id, reason) {
  await db.withTransaction(async (tx) => {
    const po = await lockInState(tx, id, ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED']);
    const draftReceipts = await tx.queryOne("SELECT COUNT(*) AS c FROM goods_receipts WHERE purchase_order_id = ? AND status = 'DRAFT'", [id]);
    if (Number(draftReceipts.c)) throw new ConflictError('Confirm or cancel draft receipts for this PO before closing it.');
    await tx.query("UPDATE purchase_orders SET status = 'CLOSED', closed_by = ?, closed_at = UTC_TIMESTAMP() WHERE id = ?", [ctx.userId, id]);
    await audit.log(tx, ctx, { action: 'po.closed', entityType: 'purchase_order', entityId: id, reason: reason || null, before: { status: po.status } });
  });
}

async function cancel(ctx, id, reason) {
  if (!reason || String(reason).trim().length < 3) throw new ValidationError({ reason: 'A reason is required to cancel.' });
  await db.withTransaction(async (tx) => {
    const po = await lockInState(tx, id, ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED']);
    const receipts = await tx.queryOne("SELECT COUNT(*) AS c FROM goods_receipts WHERE purchase_order_id = ? AND status <> 'CANCELLED'", [id]);
    if (Number(receipts.c)) throw new ConflictError('This PO has receipts; close it instead of cancelling.');
    await tx.query("UPDATE purchase_orders SET status = 'CANCELLED', closed_by = ?, closed_at = UTC_TIMESTAMP() WHERE id = ?", [ctx.userId, id]);
    await audit.log(tx, ctx, { action: 'po.cancelled', entityType: 'purchase_order', entityId: id, reason, before: { status: po.status } });
  });
  notifications.scanPendingApprovals().catch(() => {});
}

async function get(id) {
  const po = await db.queryOne(
    `SELECT po.*, s.name AS supplier_name, s.code AS supplier_code, s.address AS supplier_address, s.phone AS supplier_phone, w.code AS warehouse_code, w.name AS warehouse_name,
       cu.full_name AS created_by_name, au.full_name AS approved_by_name
     FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id JOIN warehouses w ON w.id = po.warehouse_id
     JOIN users cu ON cu.id = po.created_by LEFT JOIN users au ON au.id = po.approved_by WHERE po.id = ?`, [id]
  );
  if (!po) throw new NotFoundError('Purchase order');
  po.items = await db.query(
    `SELECT i.*, p.sku, p.name AS product_name, rv.name AS variety_name FROM purchase_order_items i JOIN products p ON p.id = i.product_id
     LEFT JOIN rice_varieties rv ON rv.id = p.variety_id WHERE i.purchase_order_id = ? ORDER BY i.id`, [id]
  );
  po.receipts = await db.query('SELECT id, receipt_no, receipt_date, status, total_accepted_kg, total_amount FROM goods_receipts WHERE purchase_order_id = ? ORDER BY id', [id]);
  return po;
}

async function list(query) {
  const l = parseList(query, { sorts: { no: 'po.po_no', date: 'po.order_date, po.id', total: 'po.estimated_total', expected: 'po.expected_date' }, defaultSort: 'date' });
  const where = ['1=1'];
  const params = [];
  if (l.q) { where.push('(po.po_no LIKE ? OR s.name LIKE ? OR s.code LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q)); }
  const statuses = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'REJECTED', 'CANCELLED'];
  if (statuses.includes(query.status)) { where.push('po.status = ?'); params.push(query.status); }
  if (query.status === 'OPEN') where.push("po.status IN ('APPROVED','PARTIALLY_RECEIVED')");
  if (/^\d+$/.test(query.supplier_id || '')) { where.push('po.supplier_id = ?'); params.push(Number(query.supplier_id)); }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id ${w}`, params);
  const rows = await db.query(
    `SELECT po.*, s.name AS supplier_name, (SELECT COALESCE(SUM(quantity_kg), 0) FROM purchase_order_items i WHERE i.purchase_order_id = po.id) AS qty_kg,
       (SELECT COALESCE(SUM(received_kg), 0) FROM purchase_order_items i WHERE i.purchase_order_id = po.id) AS received_kg
     FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params
  );
  return { rows, pg: pageInfo(l, Number(c)) };
}

async function openForReceiving() {
  return db.query(
    `SELECT po.id, po.po_no, po.supplier_id, po.warehouse_id, s.name AS supplier_name FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
     WHERE po.status IN ('APPROVED','PARTIALLY_RECEIVED') ORDER BY po.id DESC`
  );
}

module.exports = { create, update, submit, decide, close, cancel, get, list, openForReceiving, schema };
