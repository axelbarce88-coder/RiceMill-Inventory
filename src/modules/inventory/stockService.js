'use strict';

/** Stock documents: adjustments, transfers and physical counts. All postings go through inventoryService. */
const db = require('../../database/pool');
const inventory = require('../../services/inventoryService');
const sequence = require('../../services/sequenceService');
const audit = require('../../services/auditService');
const notifications = require('../../services/notificationService');
const { D, qty } = require('../../utils/decimal');
const { NotFoundError, ValidationError, ConflictError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { toBase } = require('../../utils/units');
const { parseList, pageInfo, likeParam } = require('../../utils/listing');
const { today, utcBounds, resolveRange } = require('../../utils/dates');

const REASONS = ['DAMAGE', 'SPOILAGE', 'SPILLAGE', 'PEST', 'FOUND', 'CORRECTION', 'SAMPLE', 'OPENING_BALANCE', 'OTHER'];

const adjustmentSchema = v.z.object({
  adjustment_date: v.date('Date'),
  warehouse_id: v.id('Warehouse'),
  product_id: v.id('Product'),
  batch_id: v.optId('Batch'),
  direction: v.enumOf(['IN', 'OUT'], 'Direction'),
  uom_code: v.enumOf(['KG', 'MT', 'SACK', 'PCS'], 'Unit'),
  quantity: v.dec(3, { gt: 0, label: 'Quantity' }),
  unit_cost: v.optDec(4, { label: 'Unit cost' }),
  reason_code: v.enumOf(REASONS, 'Reason'),
  reason: v.str('Reason details', 255, 5),
  expiry_date: v.optDate('Expiry date'),
});

async function lockWarehouse(tx, id) {
  const w = await tx.queryOne('SELECT id, code, is_active FROM warehouses WHERE id = ?', [id]);
  if (!w || !Number(w.is_active)) throw new ValidationError({ warehouse_id: 'Choose an active warehouse.' });
  return w;
}

async function createAdjustment(ctx, body) {
  const data = v.parse(adjustmentSchema, body);
  const result = await db.withTransaction(async (tx) => {
    await lockWarehouse(tx, data.warehouse_id);
    const product = await inventory.lockProduct(tx, data.product_id);
    if (product.archived_at) throw new ValidationError({ product_id: 'Archived products cannot be adjusted.' });
    const baseQty = toBase(product, data.uom_code, data.quantity);
    const adjNo = await sequence.next(tx, 'ADJ');
    const reference = { type: 'ADJUSTMENT', no: adjNo };
    let batchId = data.batch_id || null;
    let unitCost;

    if (data.direction === 'IN') {
      if (batchId) {
        const b = await tx.queryOne('SELECT id, product_id FROM inventory_batches WHERE id = ?', [batchId]);
        if (!b || Number(b.product_id) !== Number(product.id)) throw new ValidationError({ batch_id: 'Batch does not belong to this product.' });
      } else {
        const created = await inventory.createBatch(tx, {
          productId: product.id, sourceType: data.reason_code === 'OPENING_BALANCE' ? 'OPENING' : 'ADJUSTMENT', sourceRef: adjNo,
          receivedDate: data.adjustment_date, unitCost: data.unit_cost || product.avg_cost, expiryDate: data.expiry_date || null,
        });
        batchId = created.id;
      }
      const r = await inventory.stockIn(tx, ctx, {
        productId: product.id, warehouseId: data.warehouse_id, batchId, quantity: baseQty, unitCost: data.unit_cost || product.avg_cost,
        type: data.reason_code === 'OPENING_BALANCE' ? 'OPENING' : 'ADJUSTMENT_IN', reference, reason: `${data.reason_code}: ${data.reason}`,
        enteredUom: data.uom_code, enteredQty: data.quantity,
      });
      unitCost = r.unitCost;
    } else {
      const outs = await inventory.stockOut(tx, ctx, {
        productId: product.id, warehouseId: data.warehouse_id, batchId, quantity: baseQty, type: 'ADJUSTMENT_OUT', reference,
        reason: `${data.reason_code}: ${data.reason}`, enteredUom: data.uom_code, enteredQty: data.quantity,
      });
      batchId = outs[0].batchId;
      unitCost = outs[0].unitCost;
      if (outs.length > 1) {
        // Multiple batches consumed: record one adjustment document per batch for traceability.
        for (const o of outs.slice(1)) {
          const extraNo = await sequence.next(tx, 'ADJ');
          await tx.query(
            `INSERT INTO stock_adjustments (adjustment_no, adjustment_date, warehouse_id, product_id, batch_id, direction, quantity, unit_cost, reason_code, reason, created_by)
             VALUES (?, ?, ?, ?, ?, 'OUT', ?, ?, ?, ?, ?)`,
            [extraNo, data.adjustment_date, data.warehouse_id, product.id, o.batchId, o.quantity, o.unitCost, data.reason_code, `${data.reason} (continuation of ${adjNo})`, ctx.userId]
          );
        }
      }
      const firstQty = outs[0].quantity;
      const r = await tx.query(
        `INSERT INTO stock_adjustments (adjustment_no, adjustment_date, warehouse_id, product_id, batch_id, direction, quantity, unit_cost, reason_code, reason, created_by)
         VALUES (?, ?, ?, ?, ?, 'OUT', ?, ?, ?, ?, ?)`,
        [adjNo, data.adjustment_date, data.warehouse_id, product.id, batchId, firstQty, unitCost, data.reason_code, data.reason, ctx.userId]
      );
      await tx.query('UPDATE inventory_movements SET reference_id = ? WHERE reference_type = ? AND reference_no = ?', [r.insertId, 'ADJUSTMENT', adjNo]);
      await audit.log(tx, ctx, { action: 'inventory.adjusted', entityType: 'stock_adjustment', entityId: r.insertId, reason: `${data.reason_code}: ${data.reason}`,
        after: { adjustment_no: adjNo, product: product.sku, direction: 'OUT', quantity: baseQty, warehouse_id: data.warehouse_id } });
      return { id: r.insertId, no: adjNo };
    }

    const r = await tx.query(
      `INSERT INTO stock_adjustments (adjustment_no, adjustment_date, warehouse_id, product_id, batch_id, direction, quantity, unit_cost, reason_code, reason, created_by)
       VALUES (?, ?, ?, ?, ?, 'IN', ?, ?, ?, ?, ?)`,
      [adjNo, data.adjustment_date, data.warehouse_id, product.id, batchId, baseQty, unitCost, data.reason_code, data.reason, ctx.userId]
    );
    await tx.query('UPDATE inventory_movements SET reference_id = ? WHERE reference_type = ? AND reference_no = ?', [r.insertId, 'ADJUSTMENT', adjNo]);
    await audit.log(tx, ctx, { action: 'inventory.adjusted', entityType: 'stock_adjustment', entityId: r.insertId, reason: `${data.reason_code}: ${data.reason}`,
      after: { adjustment_no: adjNo, product: product.sku, direction: 'IN', quantity: baseQty, unit_cost: unitCost, warehouse_id: data.warehouse_id } });
    return { id: r.insertId, no: adjNo };
  });
  notifications.scanLowStock().catch(() => {});
  return result;
}

async function listAdjustments(query) {
  const l = parseList(query, { sorts: { date: 'a.adjustment_date, a.id', no: 'a.adjustment_no' }, defaultSort: 'date' });
  const where = ['1=1'];
  const params = [];
  if (l.q) { where.push('(a.adjustment_no LIKE ? OR p.sku LIKE ? OR p.name LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q)); }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM stock_adjustments a JOIN products p ON p.id = a.product_id ${w}`, params);
  const rows = await db.query(
    `SELECT a.*, p.sku, p.name AS product_name, w.code AS warehouse_code, ib.batch_no, u.full_name AS user_name, un.code AS uom
     FROM stock_adjustments a JOIN products p ON p.id = a.product_id JOIN units_of_measure un ON un.id = p.base_uom_id JOIN warehouses w ON w.id = a.warehouse_id
     JOIN inventory_batches ib ON ib.id = a.batch_id JOIN users u ON u.id = a.created_by ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params
  );
  return { rows, pg: pageInfo(l, Number(c)) };
}

// ---------- Transfers ----------
const transferSchema = v.z.object({
  transfer_date: v.date('Date'),
  from_warehouse_id: v.id('Source warehouse'),
  to_warehouse_id: v.id('Destination warehouse'),
  notes: v.optStr(255),
  items: v.rows(v.z.object({ product_id: v.id('Product'), batch_id: v.optId('Batch'), uom_code: v.enumOf(['KG', 'MT', 'SACK', 'PCS'], 'Unit'), quantity: v.dec(3, { gt: 0, label: 'Quantity' }) })),
});

async function createTransfer(ctx, body) {
  const data = v.parse(transferSchema, body);
  if (data.from_warehouse_id === data.to_warehouse_id) throw new ValidationError({ to_warehouse_id: 'Destination must differ from the source.' });
  return db.withTransaction(async (tx) => {
    await lockWarehouse(tx, data.from_warehouse_id);
    await lockWarehouse(tx, data.to_warehouse_id);
    const products = await inventory.lockProducts(tx, data.items.map((i) => i.product_id));
    const no = await sequence.next(tx, 'TRF');
    const r = await tx.query('INSERT INTO stock_transfers (transfer_no, transfer_date, from_warehouse_id, to_warehouse_id, notes, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      [no, data.transfer_date, data.from_warehouse_id, data.to_warehouse_id, data.notes || null, ctx.userId]);
    const reference = { type: 'TRANSFER', id: r.insertId, no };
    for (const [idx, item] of data.items.entries()) {
      const product = products.get(item.product_id);
      let baseQty;
      try {
        baseQty = toBase(product, item.uom_code, item.quantity);
      } catch (e) {
        throw new ValidationError({ [`items.${idx}.uom_code`]: Object.values(e.fieldErrors)[0] });
      }
      const outs = await inventory.transfer(tx, ctx, { productId: product.id, fromWarehouseId: data.from_warehouse_id, toWarehouseId: data.to_warehouse_id, batchId: item.batch_id || null, quantity: baseQty, reference, reason: data.notes });
      for (const o of outs) await tx.query('INSERT INTO stock_transfer_items (transfer_id, product_id, batch_id, quantity) VALUES (?, ?, ?, ?)', [r.insertId, product.id, o.batchId, o.quantity]);
    }
    await audit.log(tx, ctx, { action: 'inventory.transferred', entityType: 'stock_transfer', entityId: r.insertId, after: { transfer_no: no, ...data } });
    return { id: r.insertId, no };
  });
}

async function listTransfers(query) {
  const l = parseList(query, { sorts: { date: 't.transfer_date, t.id', no: 't.transfer_no' }, defaultSort: 'date' });
  const [{ c }] = await db.query('SELECT COUNT(*) AS c FROM stock_transfers');
  const rows = await db.query(
    `SELECT t.*, wf.code AS from_code, wt.code AS to_code, u.full_name AS user_name,
       (SELECT COUNT(*) FROM stock_transfer_items i WHERE i.transfer_id = t.id) AS line_count,
       (SELECT GROUP_CONCAT(DISTINCT p.sku SEPARATOR ', ') FROM stock_transfer_items i JOIN products p ON p.id = i.product_id WHERE i.transfer_id = t.id) AS skus
     FROM stock_transfers t JOIN warehouses wf ON wf.id = t.from_warehouse_id JOIN warehouses wt ON wt.id = t.to_warehouse_id JOIN users u ON u.id = t.created_by
     ORDER BY ${l.orderBy} ${l.limitSql}`
  );
  return { rows, pg: pageInfo(l, Number(c)) };
}

async function getTransfer(id) {
  const t = await db.queryOne(
    `SELECT t.*, wf.name AS from_name, wt.name AS to_name, u.full_name AS user_name FROM stock_transfers t JOIN warehouses wf ON wf.id = t.from_warehouse_id
     JOIN warehouses wt ON wt.id = t.to_warehouse_id JOIN users u ON u.id = t.created_by WHERE t.id = ?`, [id]
  );
  if (!t) throw new NotFoundError('Transfer');
  t.items = await db.query(
    `SELECT i.*, p.sku, p.name, ib.batch_no, u.code AS uom FROM stock_transfer_items i JOIN products p ON p.id = i.product_id JOIN units_of_measure u ON u.id = p.base_uom_id
     JOIN inventory_batches ib ON ib.id = i.batch_id WHERE i.transfer_id = ?`, [id]
  );
  return t;
}

// ---------- Physical stock counts ----------
async function createCount(ctx, body) {
  const data = v.parse(v.z.object({ warehouse_id: v.id('Warehouse'), count_date: v.date('Count date'), category_class: v.z.preprocess((x) => (x === '' ? undefined : x), v.z.enum(['RAW_MATERIAL', 'FINISHED_GOOD', 'BY_PRODUCT', 'SUPPLY']).optional()), notes: v.optStr(255) }), body);
  return db.withTransaction(async (tx) => {
    await lockWarehouse(tx, data.warehouse_id);
    const no = await sequence.next(tx, 'CNT');
    const r = await tx.query('INSERT INTO stock_counts (count_no, count_date, warehouse_id, notes, created_by) VALUES (?, ?, ?, ?, ?)', [no, data.count_date, data.warehouse_id, data.notes || null, ctx.userId]);
    const params = [r.insertId, data.warehouse_id];
    let filter = '';
    if (data.category_class) { filter = 'AND c.category_class = ?'; params.push(data.category_class); }
    const ins = await tx.query(
      `INSERT INTO stock_count_items (stock_count_id, product_id, batch_id, system_qty)
       SELECT ?, b.product_id, b.batch_id, b.quantity FROM inventory_balances b JOIN products p ON p.id = b.product_id JOIN product_categories c ON c.id = p.category_id
       WHERE b.warehouse_id = ? AND b.quantity > 0 ${filter}`, params
    );
    if (!ins.affectedRows) throw new ValidationError({ warehouse_id: 'There is no stock in this warehouse (for the selected category) to count.' });
    await audit.log(tx, ctx, { action: 'stock_count.created', entityType: 'stock_count', entityId: r.insertId, after: { count_no: no, ...data, lines: ins.affectedRows } });
    return r.insertId;
  });
}

async function getCount(id) {
  const c = await db.queryOne(
    `SELECT sc.*, w.code AS warehouse_code, w.name AS warehouse_name, u.full_name AS created_by_name, pu.full_name AS posted_by_name FROM stock_counts sc
     JOIN warehouses w ON w.id = sc.warehouse_id JOIN users u ON u.id = sc.created_by LEFT JOIN users pu ON pu.id = sc.posted_by WHERE sc.id = ?`, [id]
  );
  if (!c) throw new NotFoundError('Stock count');
  c.items = await db.query(
    `SELECT i.*, p.sku, p.name, un.code AS uom, ib.batch_no, p.avg_cost FROM stock_count_items i JOIN products p ON p.id = i.product_id
     JOIN units_of_measure un ON un.id = p.base_uom_id JOIN inventory_batches ib ON ib.id = i.batch_id WHERE i.stock_count_id = ? ORDER BY p.name, ib.batch_no`, [id]
  );
  return c;
}

async function saveCounts(ctx, id, body) {
  const count = await getCount(id);
  if (count.status !== 'COUNTING') throw new ConflictError('This count is no longer open.');
  const errors = {};
  const updates = [];
  for (const item of count.items) {
    const raw = body[`counted_${item.id}`];
    if (raw === undefined) continue;
    const val = String(raw).trim();
    if (val === '') { updates.push([null, item.id]); continue; }
    if (!/^\d{1,13}(\.\d{1,3})?$/.test(val)) { errors[`counted_${item.id}`] = `${item.sku} ${item.batch_no}: enter a non-negative quantity (max 3 decimals).`; continue; }
    updates.push([val, item.id]);
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  await db.withTransaction(async (tx) => {
    for (const [val, itemId] of updates) await tx.query('UPDATE stock_count_items SET counted_qty = ? WHERE id = ? AND stock_count_id = ?', [val, itemId, id]);
  });
}

/**
 * Posts variances: variance = counted - ledger quantity AT POSTING TIME (so movements made during the count
 * are respected). Every variance becomes a COUNT_IN / COUNT_OUT movement valued at average cost.
 */
async function postCount(ctx, id, reason) {
  if (!reason || String(reason).trim().length < 5) throw new ValidationError({ reason: 'Enter a reason / remarks for the reconciliation (min. 5 characters).' });
  return db.withTransaction(async (tx) => {
    const count = await tx.queryOne('SELECT * FROM stock_counts WHERE id = ? FOR UPDATE', [id]);
    if (!count) throw new NotFoundError('Stock count');
    if (count.status !== 'COUNTING') throw new ConflictError('This count has already been posted or cancelled.');
    const items = await tx.query('SELECT * FROM stock_count_items WHERE stock_count_id = ?', [id]);
    if (items.some((i) => i.counted_qty === null)) throw new ValidationError({ _form: 'Enter a counted quantity for every line before posting (enter 0 if none was found).' });
    await inventory.lockProducts(tx, items.map((i) => i.product_id));
    const reference = { type: 'STOCK_COUNT', id, no: count.count_no };
    let adjustments = 0;
    for (const item of items) {
      const bal = await tx.queryOne('SELECT quantity FROM inventory_balances WHERE warehouse_id = ? AND batch_id = ? FOR UPDATE', [count.warehouse_id, item.batch_id]);
      const ledger = D(bal ? bal.quantity : 0);
      const variance = D(item.counted_qty).minus(ledger);
      const product = await tx.queryOne('SELECT avg_cost FROM products WHERE id = ?', [item.product_id]);
      await tx.query('UPDATE stock_count_items SET posted_system_qty = ?, variance_qty = ?, unit_cost = ? WHERE id = ?', [qty(ledger), qty(variance), product.avg_cost, item.id]);
      if (variance.isZero()) continue;
      adjustments += 1;
      if (variance.gt(0)) {
        await inventory.stockIn(tx, ctx, { productId: item.product_id, warehouseId: count.warehouse_id, batchId: item.batch_id, quantity: qty(variance), unitCost: product.avg_cost, type: 'COUNT_IN', reference, reason, updateAverage: false });
      } else {
        await inventory.stockOut(tx, ctx, { productId: item.product_id, warehouseId: count.warehouse_id, batchId: item.batch_id, quantity: qty(variance.neg()), type: 'COUNT_OUT', reference, reason, respectReservations: false });
      }
    }
    await tx.query("UPDATE stock_counts SET status = 'POSTED', posted_by = ?, posted_at = UTC_TIMESTAMP() WHERE id = ?", [ctx.userId, id]);
    await audit.log(tx, ctx, { action: 'stock_count.posted', entityType: 'stock_count', entityId: id, reason, after: { count_no: count.count_no, variance_lines: adjustments } });
    return adjustments;
  });
}

async function cancelCount(ctx, id, reason) {
  await db.withTransaction(async (tx) => {
    const r = await tx.query("UPDATE stock_counts SET status = 'CANCELLED' WHERE id = ? AND status = 'COUNTING'", [id]);
    if (r.affectedRows !== 1) throw new ConflictError('Only open counts can be cancelled.');
    await audit.log(tx, ctx, { action: 'stock_count.cancelled', entityType: 'stock_count', entityId: id, reason });
  });
}

async function listCounts(query) {
  const l = parseList(query, { sorts: { date: 'sc.count_date, sc.id' }, defaultSort: 'date' });
  const [{ c }] = await db.query('SELECT COUNT(*) AS c FROM stock_counts');
  const rows = await db.query(
    `SELECT sc.*, w.code AS warehouse_code, (SELECT COUNT(*) FROM stock_count_items i WHERE i.stock_count_id = sc.id) AS line_count,
       (SELECT COUNT(*) FROM stock_count_items i WHERE i.stock_count_id = sc.id AND i.counted_qty IS NOT NULL) AS counted
     FROM stock_counts sc JOIN warehouses w ON w.id = sc.warehouse_id ORDER BY ${l.orderBy} ${l.limitSql}`
  );
  return { rows, pg: pageInfo(l, Number(c)) };
}

// ---------- Read models ----------
async function stockOnHand(query) {
  const wh = /^\d+$/.test(query.warehouse_id || '') ? Number(query.warehouse_id) : null;
  const where = ['p.archived_at IS NULL'];
  const params = [];
  if (['RAW_MATERIAL', 'FINISHED_GOOD', 'BY_PRODUCT', 'SUPPLY'].includes(query.class)) { where.push('c.category_class = ?'); params.push(query.class); }
  if (typeof query.q === 'string' && query.q.trim()) { where.push('(p.sku LIKE ? OR p.name LIKE ?)'); params.push(likeParam(query.q.trim()), likeParam(query.q.trim())); }
  if (query.low === '1') where.push('p.reorder_level > 0 AND COALESCE(bal.on_hand, 0) <= p.reorder_level');
  if (query.stock === 'nonzero') where.push('COALESCE(bal.on_hand, 0) <> 0');
  const rows = await db.query(
    `SELECT p.id, p.sku, p.name, p.reorder_level, p.avg_cost, p.sack_weight_kg, u.code AS uom, c.name AS category_name, c.category_class, rv.name AS variety_name,
       COALESCE(bal.on_hand, 0) AS on_hand, COALESCE(res.reserved, 0) AS reserved, COALESCE(bal.on_hand, 0) * p.avg_cost AS value
     FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id JOIN product_categories c ON c.id = p.category_id LEFT JOIN rice_varieties rv ON rv.id = p.variety_id
     LEFT JOIN (SELECT product_id, SUM(quantity) AS on_hand FROM inventory_balances ${wh ? 'WHERE warehouse_id = ?' : ''} GROUP BY product_id) bal ON bal.product_id = p.id
     LEFT JOIN (SELECT i.product_id, SUM(i.quantity_base - i.qty_delivered_base) AS reserved FROM sales_order_items i JOIN sales_orders o ON o.id = i.sales_order_id
                WHERE o.status IN ${inventory.OPEN_SO_STATUSES} ${wh ? 'AND o.warehouse_id = ?' : ''} GROUP BY i.product_id) res ON res.product_id = p.id
     WHERE ${where.join(' AND ')}
     ORDER BY FIELD(c.category_class, 'RAW_MATERIAL', 'FINISHED_GOOD', 'BY_PRODUCT', 'SUPPLY'), p.name`,
    [...(wh ? [wh, wh] : []), ...params]
  );
  const total = rows.reduce((a, r) => a.plus(r.value), D(0));
  return { rows, totalValue: total.toFixed(2) };
}

async function movements(query, tz) {
  const r = resolveRange(query, tz, 'month');
  const b = utcBounds(r.from, r.to, tz);
  const l = parseList(query, { sorts: { when: 'm.id' }, defaultSort: 'when' });
  const where = ['m.created_at >= ?', 'm.created_at < ?'];
  const params = [b.start, b.end];
  if (/^\d+$/.test(query.product_id || '')) { where.push('m.product_id = ?'); params.push(Number(query.product_id)); }
  if (/^\d+$/.test(query.warehouse_id || '')) { where.push('m.warehouse_id = ?'); params.push(Number(query.warehouse_id)); }
  if (/^[A-Z_]{3,20}$/.test(query.type || '')) { where.push('m.movement_type = ?'); params.push(query.type); }
  if (l.q) { where.push('(m.reference_no LIKE ? OR ib.batch_no LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q)); }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM inventory_movements m JOIN inventory_batches ib ON ib.id = m.batch_id ${w}`, params);
  const rows = await db.query(
    `SELECT m.*, p.sku, p.name AS product_name, un.code AS uom, w.code AS warehouse_code, ib.batch_no, u.full_name AS user_name
     FROM inventory_movements m JOIN products p ON p.id = m.product_id JOIN units_of_measure un ON un.id = p.base_uom_id JOIN warehouses w ON w.id = m.warehouse_id
     JOIN inventory_batches ib ON ib.id = m.batch_id LEFT JOIN users u ON u.id = m.created_by ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params
  );
  return { rows, pg: pageInfo(l, Number(c)), r };
}

async function batches(query) {
  const l = parseList(query, { sorts: { received: 'ib.received_date, ib.id', expiry: 'ib.expiry_date', no: 'ib.batch_no' }, defaultSort: 'received' });
  const where = ['1=1'];
  const params = [];
  if (l.q) { where.push('(ib.batch_no LIKE ? OR p.sku LIKE ? OR p.name LIKE ? OR ib.source_ref LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q), likeParam(l.q)); }
  if (query.stock !== 'all') where.push('EXISTS (SELECT 1 FROM inventory_balances x WHERE x.batch_id = ib.id AND x.quantity > 0)');
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM inventory_batches ib JOIN products p ON p.id = ib.product_id ${w}`, params);
  const rows = await db.query(
    `SELECT ib.*, p.sku, p.name AS product_name, un.code AS uom, s.name AS supplier_name,
       (SELECT COALESCE(SUM(x.quantity), 0) FROM inventory_balances x WHERE x.batch_id = ib.id) AS on_hand
     FROM inventory_batches ib JOIN products p ON p.id = ib.product_id JOIN units_of_measure un ON un.id = p.base_uom_id LEFT JOIN suppliers s ON s.id = ib.supplier_id
     ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params
  );
  return { rows, pg: pageInfo(l, Number(c)) };
}

async function batch(id) {
  const b = await db.queryOne(
    `SELECT ib.*, p.sku, p.name AS product_name, un.code AS uom, s.name AS supplier_name FROM inventory_batches ib JOIN products p ON p.id = ib.product_id
     JOIN units_of_measure un ON un.id = p.base_uom_id LEFT JOIN suppliers s ON s.id = ib.supplier_id WHERE ib.id = ?`, [id]
  );
  if (!b) throw new NotFoundError('Batch');
  b.balances = await db.query('SELECT b.quantity, w.code, w.name FROM inventory_balances b JOIN warehouses w ON w.id = b.warehouse_id WHERE b.batch_id = ? AND b.quantity <> 0', [id]);
  b.movements = await db.query(
    `SELECT m.*, w.code AS warehouse_code, u.full_name AS user_name FROM inventory_movements m JOIN warehouses w ON w.id = m.warehouse_id
     LEFT JOIN users u ON u.id = m.created_by WHERE m.batch_id = ? ORDER BY m.id`, [id]
  );
  return b;
}

async function warehouses(activeOnly = true) {
  return db.query(`SELECT id, code, name, warehouse_type FROM warehouses ${activeOnly ? 'WHERE is_active = 1' : ''} ORDER BY code`);
}

module.exports = { REASONS, createAdjustment, listAdjustments, createTransfer, listTransfers, getTransfer, createCount, getCount, saveCounts, postCount, cancelCount, listCounts, stockOnHand, movements, batches, batch, warehouses, today };
