'use strict';

/**
 * Inventory ledger. This is the ONLY code path that changes inventory_balances, and every change writes an
 * inventory_movements row in the same transaction.
 *
 * Concurrency: every stock-changing operation first locks the affected product rows with
 * SELECT ... FOR UPDATE in ascending id order. All writers for a product are therefore serialised, which
 * prevents overselling and double counting; the consistent lock order prevents deadlocks between
 * multi-product documents. The CHECK (quantity >= 0) constraint on inventory_balances is the backstop.
 *
 * Costing: moving weighted-average cost per product (all warehouses combined).
 *   On a costed stock-in:  newAvg = (onHand x avg + qtyIn x unitCostIn) / (onHand + qtyIn)
 *   Stock-outs are valued at the current average; transfers and count/adjustment gains keep the average.
 */
const { D, qty, rate, money } = require('../utils/decimal');
const { InsufficientStockError, ValidationError, NotFoundError } = require('../utils/errors');
const sequence = require('./sequenceService');
const { placeholders } = require('../database/pool');

const OPEN_SO_STATUSES = "('CONFIRMED','PACKED','PARTIALLY_DELIVERED')";

async function lockProducts(tx, productIds) {
  const ids = [...new Set(productIds.map(Number))].sort((a, b) => a - b);
  if (!ids.length) return new Map();
  const rows = await tx.query(
    `SELECT p.*, u.code AS base_uom_code FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id
     WHERE p.id IN (${placeholders(ids.length)}) ORDER BY p.id FOR UPDATE`,
    ids
  );
  if (rows.length !== ids.length) throw new NotFoundError('Product');
  return new Map(rows.map((r) => [Number(r.id), r]));
}

async function lockProduct(tx, productId) {
  return (await lockProducts(tx, [productId])).get(Number(productId));
}

async function onHand(tx, productId, warehouseId) {
  const r = await tx.queryOne(
    'SELECT COALESCE(SUM(quantity), 0) AS q FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?',
    [productId, warehouseId]
  );
  return D(r.q);
}

async function totalOnHand(tx, productId) {
  const r = await tx.queryOne('SELECT COALESCE(SUM(quantity), 0) AS q FROM inventory_balances WHERE product_id = ?', [productId]);
  return D(r.q);
}

/** Quantity committed to confirmed-but-undelivered sales orders (fulfillment policy: reserve on confirm). */
async function reserved(tx, productId, warehouseId, excludeSalesOrderId = 0) {
  const r = await tx.queryOne(
    `SELECT COALESCE(SUM(i.quantity_base - i.qty_delivered_base), 0) AS q
     FROM sales_order_items i JOIN sales_orders o ON o.id = i.sales_order_id
     WHERE i.product_id = ? AND o.warehouse_id = ? AND o.status IN ${OPEN_SO_STATUSES} AND o.id <> ?`,
    [productId, warehouseId, excludeSalesOrderId]
  );
  return D(r.q);
}

async function available(tx, productId, warehouseId, excludeSalesOrderId = 0) {
  const [h, r] = await Promise.all([onHand(tx, productId, warehouseId), reserved(tx, productId, warehouseId, excludeSalesOrderId)]);
  return h.minus(r);
}

async function createBatch(tx, { productId, sourceType, sourceRef = null, supplierId = null, receivedDate, unitCost = '0', moisturePct = null,
  qualityGrade = null, inspectionDate = null, expiryDate = null, notes = null }) {
  const batchNo = await sequence.next(tx, 'LOT');
  const r = await tx.query(
    `INSERT INTO inventory_batches (batch_no, product_id, source_type, source_ref, supplier_id, received_date, moisture_pct, quality_grade,
       inspection_date, expiry_date, unit_cost, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [batchNo, productId, sourceType, sourceRef, supplierId, receivedDate, moisturePct, qualityGrade, inspectionDate, expiryDate, rate(unitCost), notes]
  );
  return { id: r.insertId, batchNo };
}

async function insertMovement(tx, ctx, m) {
  await tx.query(
    `INSERT INTO inventory_movements (product_id, warehouse_id, batch_id, movement_type, quantity, unit_cost, total_cost, warehouse_qty_after,
       avg_cost_after, entered_uom, entered_qty, reference_type, reference_id, reference_no, reason, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [m.productId, m.warehouseId, m.batchId, m.type, qty(m.quantity), rate(m.unitCost), money(D(m.quantity).times(m.unitCost)), qty(m.qtyAfter),
      rate(m.avgAfter), m.enteredUom || null, m.enteredQty ? qty(m.enteredQty) : null, m.reference.type, m.reference.id || null,
      m.reference.no || null, m.reason || null, ctx.userId]
  );
}

/**
 * Stock-in. `unitCost` is the cost of the incoming goods; when `updateAverage` is true it is blended into
 * the product's moving average. Returns the unit cost recorded on the movement.
 */
async function stockIn(tx, ctx, { productId, warehouseId, batchId, quantity, unitCost, type, reference, reason, enteredUom, enteredQty, updateAverage = true }) {
  const q = D(quantity);
  if (q.lte(0)) throw new ValidationError({ quantity: 'Quantity must be greater than zero.' });
  const product = await lockProduct(tx, productId);
  const batch = await tx.queryOne('SELECT id, product_id FROM inventory_batches WHERE id = ?', [batchId]);
  if (!batch || Number(batch.product_id) !== Number(productId)) throw new ValidationError({ batch_id: 'Batch does not belong to this product.' });

  let avg = D(product.avg_cost);
  const cost = unitCost === undefined || unitCost === null ? avg : D(unitCost);
  if (updateAverage) {
    const total = await totalOnHand(tx, productId);
    avg = total.lte(0) ? cost : total.times(avg).plus(q.times(cost)).div(total.plus(q));
    await tx.query('UPDATE products SET avg_cost = ? WHERE id = ?', [rate(avg), productId]);
  }

  await tx.query(
    `INSERT INTO inventory_balances (product_id, warehouse_id, batch_id, quantity) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity)`,
    [productId, warehouseId, batchId, qty(q)]
  );
  const after = await onHand(tx, productId, warehouseId);
  await insertMovement(tx, ctx, { productId, warehouseId, batchId, type, quantity: q, unitCost: cost, qtyAfter: after, avgAfter: avg, reference, reason, enteredUom, enteredQty });
  return { unitCost: rate(cost), avgCost: rate(avg) };
}

/**
 * Stock-out. Deducts from the given batch, or allocates first-expiry/first-in across batches in the
 * warehouse. Valued at the product's current weighted-average cost.
 * respectReservations: when true, stock reserved for open sales orders cannot be consumed.
 * Returns [{ batchId, quantity, unitCost, totalCost }].
 */
async function stockOut(tx, ctx, { productId, warehouseId, batchId = null, quantity, type, reference, reason, enteredUom, enteredQty,
  respectReservations = true, excludeSalesOrderId = 0 }) {
  const q = D(quantity);
  if (q.lte(0)) throw new ValidationError({ quantity: 'Quantity must be greater than zero.' });
  const product = await lockProduct(tx, productId);

  if (respectReservations) {
    const free = await available(tx, productId, warehouseId, excludeSalesOrderId);
    if (free.lt(q)) {
      throw new InsufficientStockError(`Insufficient available stock for ${product.sku}: requested ${qty(q)}, available ${qty(free.gt(0) ? free : 0)} ${product.base_uom_code}.`);
    }
  }

  const balances = await tx.query(
    `SELECT b.batch_id, b.quantity FROM inventory_balances b JOIN inventory_batches ib ON ib.id = b.batch_id
     WHERE b.product_id = ? AND b.warehouse_id = ? AND b.quantity > 0 ${batchId ? 'AND b.batch_id = ?' : ''}
     ORDER BY ib.expiry_date IS NULL, ib.expiry_date, ib.received_date, ib.id FOR UPDATE`,
    batchId ? [productId, warehouseId, batchId] : [productId, warehouseId]
  );
  const totalInScope = balances.reduce((a, b) => a.plus(b.quantity), D(0));
  if (totalInScope.lt(q)) {
    throw new InsufficientStockError(
      `Insufficient stock for ${product.sku}${batchId ? ' in the selected batch' : ''}: requested ${qty(q)}, on hand ${qty(totalInScope)} ${product.base_uom_code}.`
    );
  }

  const avg = D(product.avg_cost);
  let remaining = q;
  const allocations = [];
  for (const b of balances) {
    if (remaining.lte(0)) break;
    const takeQty = remaining.lt(b.quantity) ? remaining : D(b.quantity);
    const upd = await tx.query(
      'UPDATE inventory_balances SET quantity = quantity - ? WHERE warehouse_id = ? AND batch_id = ? AND quantity >= ?',
      [qty(takeQty), warehouseId, b.batch_id, qty(takeQty)]
    );
    if (upd.affectedRows !== 1) throw new InsufficientStockError(`Stock changed while processing ${product.sku}; please retry.`);
    remaining = remaining.minus(takeQty);
    const after = await onHand(tx, productId, warehouseId);
    await insertMovement(tx, ctx, { productId, warehouseId, batchId: b.batch_id, type, quantity: takeQty.neg(), unitCost: avg, qtyAfter: after, avgAfter: avg,
      reference, reason, enteredUom, enteredQty });
    allocations.push({ batchId: Number(b.batch_id), quantity: qty(takeQty), unitCost: rate(avg), totalCost: money(takeQty.times(avg)) });
  }
  return allocations;
}

/** Moves stock between warehouses keeping batch identity and average cost. */
async function transfer(tx, ctx, { productId, fromWarehouseId, toWarehouseId, batchId = null, quantity, reference, reason }) {
  if (Number(fromWarehouseId) === Number(toWarehouseId)) throw new ValidationError({ to_warehouse_id: 'Choose a different destination warehouse.' });
  const outs = await stockOut(tx, ctx, { productId, warehouseId: fromWarehouseId, batchId, quantity, type: 'TRANSFER_OUT', reference, reason });
  for (const o of outs) {
    await stockIn(tx, ctx, { productId, warehouseId: toWarehouseId, batchId: o.batchId, quantity: o.quantity, unitCost: o.unitCost, type: 'TRANSFER_IN',
      reference, reason, updateAverage: false });
  }
  return outs;
}

/** Batch-level balances for a product in a warehouse (for pickers). */
async function batchBalances(runner, productId, warehouseId) {
  return runner.query(
    `SELECT b.batch_id, ib.batch_no, b.quantity, ib.received_date, ib.expiry_date, ib.quality_grade
     FROM inventory_balances b JOIN inventory_batches ib ON ib.id = b.batch_id
     WHERE b.product_id = ? AND b.warehouse_id = ? AND b.quantity > 0
     ORDER BY ib.expiry_date IS NULL, ib.expiry_date, ib.received_date, ib.id`,
    [productId, warehouseId]
  );
}

module.exports = { lockProducts, lockProduct, onHand, totalOnHand, reserved, available, createBatch, stockIn, stockOut, transfer, batchBalances, OPEN_SO_STATUSES };
