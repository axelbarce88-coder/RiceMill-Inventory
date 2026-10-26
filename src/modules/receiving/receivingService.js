'use strict';

/**
 * Palay receiving. A receipt is recorded as DRAFT (weights, moisture, impurities, inspection). Inventory and
 * payables are only touched when the receipt is CONFIRMED, inside one transaction:
 *   - a lot (inventory batch) per accepted line + RECEIPT movement at the effective cost per accepted kg
 *   - purchase order received quantities and status
 *   - a supplier bill (accounts payable) due per the supplier's payment terms
 */
const db = require('../../database/pool');
const inventory = require('../../services/inventoryService');
const sequence = require('../../services/sequenceService');
const audit = require('../../services/auditService');
const notifications = require('../../services/notificationService');
const calc = require('./receivingCalc');
const { D, qty, money, rate, sum } = require('../../utils/decimal');
const { NotFoundError, ValidationError, ConflictError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');
const { addDays } = require('../../utils/dates');
const { placeholders } = require('../../database/pool');

const itemSchema = v.z.object({
  purchase_order_item_id: v.optId('PO line'),
  product_id: v.id('Product'),
  sacks: v.optInt('Sacks', { min: 0, max: 100000 }),
  gross_kg: v.dec(3, { gt: 0, label: 'Gross weight' }),
  tare_kg: v.z.preprocess((x) => (x === '' || x === undefined ? '0' : x), v.dec(3, { label: 'Tare weight' })),
  moisture_pct: v.optDec(3, { max: 60, label: 'Moisture' }),
  impurity_pct: v.optDec(3, { max: 100, label: 'Impurity' }),
  rejected_kg: v.z.preprocess((x) => (x === '' || x === undefined ? '0' : x), v.dec(3, { label: 'Rejected weight' })),
  rejection_reason: v.optStr(255),
  price_per_kg: v.dec(4, { label: 'Price per kg' }),
  grain_quality: v.optStr(40),
  damaged_pct: v.optDec(3, { max: 100, label: 'Damaged grains' }),
  discolored_pct: v.optDec(3, { max: 100, label: 'Discolored grains' }),
  immature_pct: v.optDec(3, { max: 100, label: 'Immature grains' }),
  inspection_result: v.z.preprocess((x) => (x === '' ? undefined : x), v.z.enum(['PASSED', 'CONDITIONAL', 'FAILED']).optional()),
  inspection_remarks: v.optStr(255),
});

const schema = v.z.object({
  purchase_order_id: v.optId('Purchase order'),
  supplier_id: v.id('Supplier'),
  warehouse_id: v.id('Warehouse'),
  receipt_date: v.date('Receipt date'),
  vehicle_plate: v.z.preprocess((x) => (typeof x === 'string' ? x.trim().toUpperCase() || undefined : x), v.z.string().regex(/^[A-Z0-9 -]{2,20}$/, 'Enter a valid plate number.').optional()),
  driver_name: v.optStr(100),
  delivery_ref: v.optStr(50),
  notes: v.optStr(500),
  items: v.rows(itemSchema),
});

async function validateRefs(tx, data) {
  const supplier = await tx.queryOne('SELECT id, status, archived_at FROM suppliers WHERE id = ?', [data.supplier_id]);
  if (!supplier || supplier.archived_at || supplier.status !== 'ACTIVE') throw new ValidationError({ supplier_id: 'Choose an active supplier.' });
  const wh = await tx.queryOne('SELECT id, is_active FROM warehouses WHERE id = ?', [data.warehouse_id]);
  if (!wh || !Number(wh.is_active)) throw new ValidationError({ warehouse_id: 'Choose an active warehouse.' });
  let poItems = new Map();
  if (data.purchase_order_id) {
    const po = await tx.queryOne('SELECT id, supplier_id, status FROM purchase_orders WHERE id = ?', [data.purchase_order_id]);
    if (!po || !['APPROVED', 'PARTIALLY_RECEIVED'].includes(po.status)) throw new ValidationError({ purchase_order_id: 'Only approved purchase orders that are still open can be received.' });
    if (Number(po.supplier_id) !== data.supplier_id) throw new ValidationError({ supplier_id: 'Supplier must match the purchase order.' });
    const rows = await tx.query('SELECT id, product_id FROM purchase_order_items WHERE purchase_order_id = ?', [po.id]);
    poItems = new Map(rows.map((r) => [Number(r.id), r]));
  }
  const ids = [...new Set(data.items.map((i) => i.product_id))];
  const products = await tx.query(
    `SELECT p.id, p.archived_at, p.is_purchasable, p.requires_inspection, u.code AS uom FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id WHERE p.id IN (${placeholders(ids.length)})`, ids
  );
  const pmap = new Map(products.map((p) => [Number(p.id), p]));
  data.items.forEach((it, i) => {
    const p = pmap.get(it.product_id);
    if (!p || p.archived_at || !Number(p.is_purchasable) || p.uom !== 'KG') throw new ValidationError({ [`items.${i}.product_id`]: 'Choose an active, purchasable weight product.' });
    if (it.purchase_order_item_id) {
      const pi = poItems.get(it.purchase_order_item_id);
      if (!pi || Number(pi.product_id) !== it.product_id) throw new ValidationError({ [`items.${i}.product_id`]: 'Product does not match the purchase order line.' });
    } else if (data.purchase_order_id) {
      const match = [...poItems.values()].find((pi) => Number(pi.product_id) === it.product_id);
      if (!match) throw new ValidationError({ [`items.${i}.product_id`]: 'This product is not on the purchase order.' });
      it.purchase_order_item_id = Number(match.id);
    }
    if (D(it.rejected_kg).gt(0) && !it.rejection_reason) throw new ValidationError({ [`items.${i}.rejection_reason`]: 'Enter the reason for the rejected quantity.' });
  });
  return pmap;
}

function computeAll(items, rules) {
  const lines = items.map((it, i) => ({ ...it, ...calc.computeLine(it, rules, i) }));
  const t = (k) => qty(sum(lines.map((l) => l[k])));
  return {
    lines,
    totals: {
      gross: t('gross_kg'), net: t('net_kg'), rejected: t('rejected_kg'), accepted: t('accepted_kg'),
      deduction: qty(sum(lines.map((l) => D(l.moisture_deduction_kg).plus(l.impurity_deduction_kg)))),
      amount: money(sum(lines.map((l) => l.amount))),
    },
  };
}

async function writeItems(tx, grId, lines, userId) {
  await tx.query('DELETE FROM goods_receipt_items WHERE goods_receipt_id = ?', [grId]);
  for (const l of lines) {
    const r = await tx.query(
      `INSERT INTO goods_receipt_items (goods_receipt_id, purchase_order_item_id, product_id, sacks, gross_kg, tare_kg, net_kg, moisture_pct, impurity_pct,
         moisture_deduction_kg, impurity_deduction_kg, rejected_kg, rejection_reason, accepted_kg, price_per_kg, amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [grId, l.purchase_order_item_id || null, l.product_id, l.sacks ?? null, l.gross_kg, l.tare_kg, l.net_kg, l.moisture_pct || null, l.impurity_pct || null,
        l.moisture_deduction_kg, l.impurity_deduction_kg, l.rejected_kg, l.rejection_reason || null, l.accepted_kg, l.price_per_kg, l.amount]
    );
    if (l.inspection_result) {
      await tx.query(
        `INSERT INTO quality_inspections (goods_receipt_item_id, inspected_by, moisture_pct, impurity_pct, damaged_pct, discolored_pct, immature_pct, grain_quality, result, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [r.insertId, userId, l.moisture_pct || null, l.impurity_pct || null, l.damaged_pct || null, l.discolored_pct || null, l.immature_pct || null, l.grain_quality || null,
          l.inspection_result, l.inspection_remarks || null]
      );
    }
  }
}

async function saveDraft(ctx, body, id = null) {
  const data = v.parse(schema, body);
  return db.withTransaction(async (tx) => {
    await validateRefs(tx, data);
    const rules = await calc.currentRules();
    const { lines, totals } = computeAll(data.items, rules);
    let grId = id;
    if (id) {
      const gr = await tx.queryOne('SELECT status FROM goods_receipts WHERE id = ? FOR UPDATE', [id]);
      if (!gr) throw new NotFoundError('Receipt');
      if (gr.status !== 'DRAFT') throw new ConflictError('Only draft receipts can be edited.');
      await tx.query(
        `UPDATE goods_receipts SET purchase_order_id = ?, supplier_id = ?, warehouse_id = ?, receipt_date = ?, vehicle_plate = ?, driver_name = ?, delivery_ref = ?, notes = ?,
           total_gross_kg = ?, total_net_kg = ?, total_deduction_kg = ?, total_rejected_kg = ?, total_accepted_kg = ?, total_amount = ?, rules_snapshot = ? WHERE id = ?`,
        [data.purchase_order_id || null, data.supplier_id, data.warehouse_id, data.receipt_date, data.vehicle_plate || null, data.driver_name || null, data.delivery_ref || null, data.notes || null,
          totals.gross, totals.net, totals.deduction, totals.rejected, totals.accepted, totals.amount, JSON.stringify(rules), id]
      );
    } else {
      const no = await sequence.next(tx, 'RR');
      const r = await tx.query(
        `INSERT INTO goods_receipts (receipt_no, purchase_order_id, supplier_id, warehouse_id, receipt_date, vehicle_plate, driver_name, delivery_ref, notes,
           total_gross_kg, total_net_kg, total_deduction_kg, total_rejected_kg, total_accepted_kg, total_amount, rules_snapshot, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [no, data.purchase_order_id || null, data.supplier_id, data.warehouse_id, data.receipt_date, data.vehicle_plate || null, data.driver_name || null, data.delivery_ref || null,
          data.notes || null, totals.gross, totals.net, totals.deduction, totals.rejected, totals.accepted, totals.amount, JSON.stringify(rules), ctx.userId]
      );
      grId = r.insertId;
    }
    await writeItems(tx, grId, lines, ctx.userId);
    await audit.log(tx, ctx, { action: id ? 'receipt.updated' : 'receipt.created', entityType: 'goods_receipt', entityId: grId, after: { ...data, totals } });
    return grId;
  });
}

/** Confirms a draft receipt. Idempotent: a second confirmation of the same receipt is rejected by the status guard. */
async function confirm(ctx, id) {
  const result = await db.withTransaction(async (tx) => {
    const gr = await tx.queryOne('SELECT * FROM goods_receipts WHERE id = ? FOR UPDATE', [id]);
    if (!gr) throw new NotFoundError('Receipt');
    if (gr.status !== 'DRAFT') throw new ConflictError(`Receipt ${gr.receipt_no} is already ${gr.status.toLowerCase()}.`);
    const items = await tx.query(
      `SELECT i.*, q.result AS inspection_result, q.grain_quality, p.requires_inspection, p.shelf_life_days, p.sku
       FROM goods_receipt_items i JOIN products p ON p.id = i.product_id LEFT JOIN quality_inspections q ON q.goods_receipt_item_id = i.id
       WHERE i.goods_receipt_id = ? ORDER BY i.id`, [id]
    );
    if (!items.length) throw new ValidationError({ _form: 'The receipt has no lines.' });

    // Lock products first (consistent lock order), then re-compute with the current rules.
    await inventory.lockProducts(tx, items.map((i) => i.product_id));
    const rules = await calc.currentRules();
    items.forEach((it, i) => {
      if (Number(it.requires_inspection) && !it.inspection_result) throw new ValidationError({ _form: `Line ${i + 1} (${it.sku}) requires a quality inspection result before confirmation.` });
      if (it.inspection_result === 'FAILED' && D(it.net_kg).minus(it.moisture_deduction_kg).minus(it.impurity_deduction_kg).minus(it.rejected_kg).gt(0)) {
        throw new ValidationError({ _form: `Line ${i + 1} (${it.sku}) failed inspection: reject the full quantity or change the result.` });
      }
      if (it.moisture_pct && D(it.moisture_pct).gt(rules.maxMoisture) && it.inspection_result === 'PASSED') {
        throw new ValidationError({ _form: `Line ${i + 1} (${it.sku}) exceeds the maximum moisture of ${rules.maxMoisture}% and cannot be marked PASSED.` });
      }
    });
    const { lines, totals } = computeAll(items.map((it) => ({ ...it })), rules);

    const supplier = await tx.queryOne('SELECT id, payment_terms_days FROM suppliers WHERE id = ?', [gr.supplier_id]);
    const reference = { type: 'GOODS_RECEIPT', id, no: gr.receipt_no };
    for (const [idx, l] of lines.entries()) {
      const item = items[idx];
      await tx.query(
        'UPDATE goods_receipt_items SET net_kg = ?, moisture_deduction_kg = ?, impurity_deduction_kg = ?, accepted_kg = ?, amount = ? WHERE id = ?',
        [l.net_kg, l.moisture_deduction_kg, l.impurity_deduction_kg, l.accepted_kg, l.amount, item.id]
      );
      if (D(l.accepted_kg).lte(0)) continue;
      const unitCost = rate(D(l.amount).div(l.accepted_kg));
      const batch = await inventory.createBatch(tx, {
        productId: item.product_id, sourceType: 'RECEIPT', sourceRef: gr.receipt_no, supplierId: gr.supplier_id, receivedDate: gr.receipt_date,
        unitCost, moisturePct: item.moisture_pct, qualityGrade: item.grain_quality || null, inspectionDate: item.inspection_result ? gr.receipt_date : null,
        expiryDate: item.shelf_life_days ? addDays(gr.receipt_date, Number(item.shelf_life_days)) : null,
      });
      await inventory.stockIn(tx, ctx, {
        productId: item.product_id, warehouseId: gr.warehouse_id, batchId: batch.id, quantity: l.accepted_kg, unitCost, type: 'RECEIPT', reference,
        reason: `Accepted ${l.accepted_kg} kg of ${l.net_kg} kg net`, enteredUom: 'KG', enteredQty: l.accepted_kg,
      });
      await tx.query('UPDATE goods_receipt_items SET batch_id = ? WHERE id = ?', [batch.id, item.id]);
      await tx.query('UPDATE products SET purchase_cost = ? WHERE id = ?', [item.price_per_kg, item.product_id]);
      if (item.purchase_order_item_id) {
        await tx.query('UPDATE purchase_order_items SET received_kg = received_kg + ? WHERE id = ?', [l.accepted_kg, item.purchase_order_item_id]);
      }
    }

    await tx.query(
      `UPDATE goods_receipts SET status = 'CONFIRMED', confirmed_by = ?, confirmed_at = UTC_TIMESTAMP(), total_gross_kg = ?, total_net_kg = ?, total_deduction_kg = ?,
         total_rejected_kg = ?, total_accepted_kg = ?, total_amount = ?, rules_snapshot = ? WHERE id = ?`,
      [ctx.userId, totals.gross, totals.net, totals.deduction, totals.rejected, totals.accepted, totals.amount, JSON.stringify(rules), id]
    );

    if (gr.purchase_order_id) {
      const po = await tx.queryOne(
        'SELECT SUM(quantity_kg) AS ordered, SUM(LEAST(received_kg, quantity_kg)) AS received FROM purchase_order_items WHERE purchase_order_id = ?', [gr.purchase_order_id]
      );
      const status = D(po.received).gte(po.ordered) ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
      await tx.query("UPDATE purchase_orders SET status = ? WHERE id = ? AND status IN ('APPROVED','PARTIALLY_RECEIVED')", [status, gr.purchase_order_id]);
    }

    let billId = null;
    if (D(totals.amount).gt(0)) {
      const billNo = await sequence.next(tx, 'AP');
      const due = addDays(gr.receipt_date, Number(supplier.payment_terms_days || 0));
      const b = await tx.query(
        'INSERT INTO supplier_bills (bill_no, supplier_id, goods_receipt_id, supplier_invoice_ref, bill_date, due_date, amount, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [billNo, gr.supplier_id, id, gr.delivery_ref, gr.receipt_date, due, totals.amount, ctx.userId]
      );
      billId = b.insertId;
    }
    await audit.log(tx, ctx, { action: 'receipt.confirmed', entityType: 'goods_receipt', entityId: id, after: { receipt_no: gr.receipt_no, totals, bill_id: billId, rules } });
    return { receiptNo: gr.receipt_no, billId };
  });
  notifications.scanLowStock().catch(() => {});
  return result;
}

async function cancel(ctx, id, reason) {
  if (!reason || String(reason).trim().length < 3) throw new ValidationError({ reason: 'A reason is required.' });
  await db.withTransaction(async (tx) => {
    const r = await tx.query("UPDATE goods_receipts SET status = 'CANCELLED', cancelled_reason = ? WHERE id = ? AND status = 'DRAFT'", [String(reason).slice(0, 255), id]);
    if (r.affectedRows !== 1) throw new ConflictError('Only draft receipts can be cancelled. Confirmed receipts are corrected with stock adjustments and bill adjustments.');
    await audit.log(tx, ctx, { action: 'receipt.cancelled', entityType: 'goods_receipt', entityId: id, reason });
  });
}

async function get(id) {
  const gr = await db.queryOne(
    `SELECT g.*, s.name AS supplier_name, s.code AS supplier_code, s.address AS supplier_address, w.code AS warehouse_code, w.name AS warehouse_name, po.po_no,
       cu.full_name AS created_by_name, fu.full_name AS confirmed_by_name, b.id AS bill_id, b.bill_no, b.due_date AS bill_due
     FROM goods_receipts g JOIN suppliers s ON s.id = g.supplier_id JOIN warehouses w ON w.id = g.warehouse_id LEFT JOIN purchase_orders po ON po.id = g.purchase_order_id
     JOIN users cu ON cu.id = g.created_by LEFT JOIN users fu ON fu.id = g.confirmed_by LEFT JOIN supplier_bills b ON b.goods_receipt_id = g.id WHERE g.id = ?`, [id]
  );
  if (!gr) throw new NotFoundError('Receipt');
  gr.items = await db.query(
    `SELECT i.*, p.sku, p.name AS product_name, rv.name AS variety_name, ib.batch_no, q.result AS inspection_result, q.grain_quality, q.damaged_pct, q.discolored_pct,
       q.immature_pct, q.remarks AS inspection_remarks, iu.full_name AS inspector_name
     FROM goods_receipt_items i JOIN products p ON p.id = i.product_id LEFT JOIN rice_varieties rv ON rv.id = p.variety_id LEFT JOIN inventory_batches ib ON ib.id = i.batch_id
     LEFT JOIN quality_inspections q ON q.goods_receipt_item_id = i.id LEFT JOIN users iu ON iu.id = q.inspected_by WHERE i.goods_receipt_id = ? ORDER BY i.id`, [id]
  );
  gr.rules = gr.rules_snapshot ? (typeof gr.rules_snapshot === 'string' ? JSON.parse(gr.rules_snapshot) : gr.rules_snapshot) : null;
  return gr;
}

async function list(query) {
  const l = parseList(query, { sorts: { no: 'g.receipt_no', date: 'g.receipt_date, g.id', accepted: 'g.total_accepted_kg', amount: 'g.total_amount' }, defaultSort: 'date' });
  const where = ['1=1'];
  const params = [];
  if (l.q) { where.push('(g.receipt_no LIKE ? OR s.name LIKE ? OR g.vehicle_plate LIKE ? OR g.delivery_ref LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q), likeParam(l.q)); }
  if (['DRAFT', 'CONFIRMED', 'CANCELLED'].includes(query.status)) { where.push('g.status = ?'); params.push(query.status); }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM goods_receipts g JOIN suppliers s ON s.id = g.supplier_id ${w}`, params);
  const rows = await db.query(
    `SELECT g.*, s.name AS supplier_name, po.po_no FROM goods_receipts g JOIN suppliers s ON s.id = g.supplier_id LEFT JOIN purchase_orders po ON po.id = g.purchase_order_id
     ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params
  );
  return { rows, pg: pageInfo(l, Number(c)) };
}

/** Prefill for a new receipt from an approved PO: one line per PO item with the agreed price. */
async function prefillFromPo(poId) {
  const po = await db.queryOne("SELECT * FROM purchase_orders WHERE id = ? AND status IN ('APPROVED','PARTIALLY_RECEIVED')", [poId]);
  if (!po) return null;
  const items = await db.query('SELECT id, product_id, price_per_kg, quantity_kg, received_kg FROM purchase_order_items WHERE purchase_order_id = ?', [poId]);
  return {
    purchase_order_id: po.id, supplier_id: po.supplier_id, warehouse_id: po.warehouse_id,
    items: items.map((i) => ({ purchase_order_item_id: i.id, product_id: i.product_id, price_per_kg: D(i.price_per_kg).toString(), tare_kg: '0', rejected_kg: '0' })),
  };
}

module.exports = { saveDraft, confirm, cancel, get, list, prefillFromPo, computeAll, schema };
