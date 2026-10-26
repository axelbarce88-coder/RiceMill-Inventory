'use strict';

/**
 * Production batches: SCHEDULED -> IN_PROGRESS -> QUALITY_INSPECTION -> COMPLETED -> CLOSED (or CANCELLED).
 * No stock moves until completion. Completion runs in ONE transaction: palay is consumed, rice and
 * by-products are added as new lots with allocated cost, totals/yields are stored. The status guard
 * (row locked FOR UPDATE, must be QUALITY_INSPECTION) makes completion impossible to run twice.
 */
const db = require('../../database/pool');
const inventory = require('../../services/inventoryService');
const sequence = require('../../services/sequenceService');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const notifications = require('../../services/notificationService');
const calc = require('./productionCalc');
const { D, qty, sum } = require('../../utils/decimal');
const { NotFoundError, ValidationError, ConflictError, InsufficientStockError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');
const { addDays } = require('../../utils/dates');
const { placeholders } = require('../../database/pool');

const SHIFTS = ['MORNING', 'AFTERNOON', 'NIGHT'];

const scheduleSchema = v.z.object({
  production_date: v.date('Production date'),
  shift: v.enumOf(SHIFTS, 'Shift'),
  production_line_id: v.optId('Production line'),
  operator_id: v.optId('Operator'),
  variety_id: v.optId('Variety'),
  input_warehouse_id: v.id('Input warehouse'),
  output_warehouse_id: v.id('Output warehouse'),
  input_moisture_pct: v.optDec(3, { max: 60, label: 'Input moisture' }),
  notes: v.optStr(500),
  inputs: v.rows(v.z.object({ inventory_batch_id: v.id('Palay lot'), quantity_kg: v.dec(3, { gt: 0, label: 'Input quantity' }) }), { label: 'palay input' }),
});

const outputsSchema = v.z.object({
  output_moisture_pct: v.optDec(3, { max: 60, label: 'Output moisture' }),
  outputs: v.rows(v.z.object({
    output_type: v.enumOf(['MAIN', 'BROKEN', 'BY_PRODUCT', 'WASTE'], 'Output type'),
    product_id: v.optId('Product'),
    quantity_kg: v.dec(3, { gt: 0, label: 'Output quantity' }),
    sacks: v.optInt('Sacks', { min: 0, max: 1000000 }),
    description: v.optStr(100),
  }), { label: 'output' }),
});

async function lockBatch(tx, id, allowed) {
  const b = await tx.queryOne('SELECT * FROM production_batches WHERE id = ? FOR UPDATE', [id]);
  if (!b) throw new NotFoundError('Production batch');
  if (allowed && !allowed.includes(b.status)) throw new ConflictError(`Batch ${b.batch_no} is ${b.status.replace(/_/g, ' ').toLowerCase()}; this action is not allowed.`);
  return b;
}

async function validateInputs(tx, data) {
  const ids = data.inputs.map((i) => i.inventory_batch_id);
  if (new Set(ids).size !== ids.length) throw new ValidationError({ inputs: 'Each palay lot may appear only once.' });
  const rows = await tx.query(
    `SELECT ib.id, ib.product_id, ib.batch_no, c.category_class, COALESCE(b.quantity, 0) AS on_hand
     FROM inventory_batches ib JOIN products p ON p.id = ib.product_id JOIN product_categories c ON c.id = p.category_id
     LEFT JOIN inventory_balances b ON b.batch_id = ib.id AND b.warehouse_id = ? WHERE ib.id IN (${placeholders(ids.length)})`,
    [data.input_warehouse_id, ...ids]
  );
  const map = new Map(rows.map((r) => [Number(r.id), r]));
  data.inputs.forEach((inp, i) => {
    const r = map.get(inp.inventory_batch_id);
    if (!r || r.category_class !== 'RAW_MATERIAL') throw new ValidationError({ [`inputs.${i}.inventory_batch_id`]: 'Choose a raw-material (palay) lot.' });
    if (D(r.on_hand).lt(inp.quantity_kg)) throw new ValidationError({ [`inputs.${i}.quantity_kg`]: `Lot ${r.batch_no} has only ${qty(r.on_hand)} kg in the input warehouse.` });
    inp.product_id = Number(r.product_id);
  });
  for (const k of ['input_warehouse_id', 'output_warehouse_id']) {
    const w = await tx.queryOne('SELECT is_active FROM warehouses WHERE id = ?', [data[k]]);
    if (!w || !Number(w.is_active)) throw new ValidationError({ [k]: 'Choose an active warehouse.' });
  }
}

async function writeInputs(tx, batchId, inputs) {
  await tx.query('DELETE FROM production_inputs WHERE production_batch_id = ?', [batchId]);
  for (const i of inputs) {
    await tx.query('INSERT INTO production_inputs (production_batch_id, product_id, inventory_batch_id, quantity_kg) VALUES (?, ?, ?, ?)', [batchId, i.product_id, i.inventory_batch_id, i.quantity_kg]);
  }
  return qty(sum(inputs.map((i) => i.quantity_kg)));
}

async function schedule(ctx, body, id = null) {
  const data = v.parse(scheduleSchema, body);
  return db.withTransaction(async (tx) => {
    await validateInputs(tx, data);
    let batchId = id;
    const cols = [data.production_date, data.shift, data.production_line_id || null, data.operator_id || null, data.variety_id || null, data.input_warehouse_id,
      data.output_warehouse_id, data.input_moisture_pct || null, data.notes || null];
    if (id) {
      await lockBatch(tx, id, ['SCHEDULED', 'IN_PROGRESS']);
      await tx.query(`UPDATE production_batches SET production_date = ?, shift = ?, production_line_id = ?, operator_id = ?, variety_id = ?, input_warehouse_id = ?,
        output_warehouse_id = ?, input_moisture_pct = ?, notes = ? WHERE id = ?`, [...cols, id]);
    } else {
      const no = await sequence.next(tx, 'PB');
      const r = await tx.query(`INSERT INTO production_batches (batch_no, production_date, shift, production_line_id, operator_id, variety_id, input_warehouse_id,
        output_warehouse_id, input_moisture_pct, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [no, ...cols, ctx.userId]);
      batchId = r.insertId;
    }
    const total = await writeInputs(tx, batchId, data.inputs);
    await tx.query('UPDATE production_batches SET total_input_kg = ? WHERE id = ?', [total, batchId]);
    await audit.log(tx, ctx, { action: id ? 'production.updated' : 'production.scheduled', entityType: 'production_batch', entityId: batchId, after: { ...data, total_input_kg: total } });
    return batchId;
  });
}

async function start(ctx, id) {
  await db.withTransaction(async (tx) => {
    await lockBatch(tx, id, ['SCHEDULED']);
    await tx.query("UPDATE production_batches SET status = 'IN_PROGRESS', started_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    await audit.log(tx, ctx, { action: 'production.started', entityType: 'production_batch', entityId: id });
  });
}

async function balanceFor(tx, batch, outputs, outputMoisture) {
  return calc.materialBalance({
    inputKg: batch.total_input_kg, outputs, inputMoisture: batch.input_moisture_pct, outputMoisture,
    tolerancePct: await settings.getNumber('production.loss_tolerance_pct', '2'),
  });
}

async function saveOutputs(ctx, id, body) {
  // Rows always carry an output type; a row without a quantity is treated as empty.
  const rows = v.toRows(body.outputs).filter((r) => typeof r.quantity_kg === 'string' && r.quantity_kg.trim() !== '');
  const data = v.parse(outputsSchema, { ...body, outputs: rows });
  return db.withTransaction(async (tx) => {
    const batch = await lockBatch(tx, id, ['IN_PROGRESS']);
    const productIds = [...new Set(data.outputs.filter((o) => o.product_id).map((o) => o.product_id))];
    const products = productIds.length ? await tx.query(
      `SELECT p.id, c.category_class, u.code AS uom, p.archived_at FROM products p JOIN product_categories c ON c.id = p.category_id JOIN units_of_measure u ON u.id = p.base_uom_id
       WHERE p.id IN (${placeholders(productIds.length)})`, productIds) : [];
    const pmap = new Map(products.map((p) => [Number(p.id), p]));
    data.outputs.forEach((o, i) => {
      if (o.output_type === 'WASTE') { o.product_id = undefined; return; }
      const p = pmap.get(o.product_id);
      if (!p || p.archived_at || p.uom !== 'KG') throw new ValidationError({ [`outputs.${i}.product_id`]: 'Choose an active weight product for this output.' });
      if (o.output_type === 'MAIN' && p.category_class !== 'FINISHED_GOOD') throw new ValidationError({ [`outputs.${i}.product_id`]: 'Main output must be a milled-rice (finished good) product.' });
      if (o.output_type !== 'MAIN' && !['BY_PRODUCT', 'FINISHED_GOOD'].includes(p.category_class)) throw new ValidationError({ [`outputs.${i}.product_id`]: 'By-product outputs must be by-product items (bran, husk, brokens).' });
    });
    await tx.query('DELETE FROM production_outputs WHERE production_batch_id = ?', [id]);
    for (const o of data.outputs) {
      await tx.query('INSERT INTO production_outputs (production_batch_id, product_id, output_type, description, quantity_kg, sacks) VALUES (?, ?, ?, ?, ?, ?)',
        [id, o.product_id || null, o.output_type, o.description || null, o.quantity_kg, o.sacks ?? null]);
    }
    const bal = await balanceFor(tx, batch, data.outputs, data.output_moisture_pct);
    await tx.query(
      `UPDATE production_batches SET output_moisture_pct = ?, total_main_output_kg = ?, total_byproduct_kg = ?, total_waste_kg = ?, moisture_loss_kg = ?,
         unexplained_loss_kg = ?, unexplained_loss_pct = ?, yield_pct = ?, milled_recovery_pct = ?, review_required = ? WHERE id = ?`,
      [data.output_moisture_pct || null, bal.main_kg, bal.byproduct_kg, bal.waste_kg, bal.moisture_loss_kg, bal.unexplained_loss_kg, bal.unexplained_loss_pct,
        bal.yield_pct, bal.milled_recovery_pct, bal.review_required ? 1 : 0, id]
    );
    await audit.log(tx, ctx, { action: 'production.outputs_recorded', entityType: 'production_batch', entityId: id, after: { outputs: data.outputs, balance: bal } });
    return bal;
  });
}

async function submitForInspection(ctx, id) {
  await db.withTransaction(async (tx) => {
    const batch = await lockBatch(tx, id, ['IN_PROGRESS']);
    const outs = await tx.query('SELECT COUNT(*) AS c FROM production_outputs WHERE production_batch_id = ?', [id]);
    if (!Number(outs[0].c)) throw new ValidationError({ _form: 'Record the measured outputs before sending the batch to quality inspection.' });
    await tx.query("UPDATE production_batches SET status = 'QUALITY_INSPECTION', inspection_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    await audit.log(tx, ctx, { action: 'production.sent_to_inspection', entityType: 'production_batch', entityId: id, after: { review_required: Boolean(Number(batch.review_required)) } });
  });
  notifications.scanPendingApprovals().catch(() => {});
}

async function returnToProduction(ctx, id, reason) {
  await db.withTransaction(async (tx) => {
    await lockBatch(tx, id, ['QUALITY_INSPECTION']);
    await tx.query("UPDATE production_batches SET status = 'IN_PROGRESS', reviewed_by = NULL, reviewed_at = NULL, review_notes = NULL WHERE id = ?", [id]);
    await audit.log(tx, ctx, { action: 'production.returned_to_production', entityType: 'production_batch', entityId: id, reason });
  });
  notifications.scanPendingApprovals().catch(() => {});
}

const qcSchema = v.z.object({
  moisture_pct: v.optDec(3, { max: 60, label: 'Moisture' }),
  broken_pct: v.optDec(3, { max: 100, label: 'Brokens' }),
  whiteness: v.optDec(2, { max: 100, label: 'Whiteness' }),
  foreign_matter_pct: v.optDec(3, { max: 100, label: 'Foreign matter' }),
  result: v.enumOf(['PASSED', 'CONDITIONAL', 'FAILED'], 'Result'),
  remarks: v.optStr(255),
});

async function addQualityCheck(ctx, id, body) {
  const data = v.parse(qcSchema, body);
  await db.withTransaction(async (tx) => {
    await lockBatch(tx, id, ['QUALITY_INSPECTION']);
    await tx.query('INSERT INTO production_quality_checks (production_batch_id, checked_by, moisture_pct, broken_pct, whiteness, foreign_matter_pct, result, remarks) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, ctx.userId, data.moisture_pct || null, data.broken_pct || null, data.whiteness || null, data.foreign_matter_pct || null, data.result, data.remarks || null]);
    await audit.log(tx, ctx, { action: 'production.quality_checked', entityType: 'production_batch', entityId: id, after: data });
  });
}

async function review(ctx, id, notes) {
  if (!notes || String(notes).trim().length < 5) throw new ValidationError({ reason: 'Review notes are required (min. 5 characters) explaining the loss variance.' });
  await db.withTransaction(async (tx) => {
    const b = await lockBatch(tx, id, ['QUALITY_INSPECTION']);
    if (!Number(b.review_required)) throw new ConflictError('This batch is within tolerance and does not need a manager review.');
    await tx.query('UPDATE production_batches SET reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(), review_notes = ? WHERE id = ?', [ctx.userId, String(notes).slice(0, 500), id]);
    await audit.log(tx, ctx, { action: 'production.loss_reviewed', entityType: 'production_batch', entityId: id, reason: notes, approvedBy: ctx.userId,
      after: { unexplained_loss_kg: b.unexplained_loss_kg, unexplained_loss_pct: b.unexplained_loss_pct } });
  });
}

async function complete(ctx, id) {
  const result = await db.withTransaction(async (tx) => {
    const batch = await lockBatch(tx, id, ['QUALITY_INSPECTION']);
    const checks = await tx.query('SELECT result FROM production_quality_checks WHERE production_batch_id = ? ORDER BY id DESC LIMIT 1', [id]);
    if (!checks.length) throw new ValidationError({ _form: 'Record a quality check before completing the batch.' });
    if (checks[0].result === 'FAILED') throw new ValidationError({ _form: 'The latest quality check FAILED. Return the batch to production or record a new passing check.' });
    if (Number(batch.review_required) && !batch.reviewed_by) throw new ValidationError({ _form: 'Unexplained loss exceeds the tolerance: a manager review is required before completion.' });

    const inputs = await tx.query('SELECT * FROM production_inputs WHERE production_batch_id = ? ORDER BY id', [id]);
    const outputs = await tx.query(
      `SELECT o.*, p.selling_price, p.shelf_life_days FROM production_outputs o LEFT JOIN products p ON p.id = o.product_id WHERE o.production_batch_id = ? ORDER BY o.id`, [id]
    );
    if (!outputs.length) throw new ValidationError({ _form: 'No outputs recorded.' });

    // Lock every product involved, in id order, before any sequence or balance row.
    await inventory.lockProducts(tx, [...inputs.map((i) => i.product_id), ...outputs.filter((o) => o.product_id).map((o) => o.product_id)]);

    const reference = { type: 'PRODUCTION', id, no: batch.batch_no };
    let inputCost = D(0);
    for (const inp of inputs) {
      let allocs;
      try {
        allocs = await inventory.stockOut(tx, ctx, {
          productId: inp.product_id, warehouseId: batch.input_warehouse_id, batchId: inp.inventory_batch_id, quantity: inp.quantity_kg, type: 'PRODUCTION_OUT', reference,
          reason: `Milled in ${batch.batch_no}`,
        });
      } catch (e) {
        if (e instanceof InsufficientStockError) throw new InsufficientStockError(`Cannot complete ${batch.batch_no}: ${e.message} Adjust the inputs and try again.`);
        throw e;
      }
      const cost = sum(allocs.map((a) => a.totalCost));
      inputCost = inputCost.plus(cost);
      await tx.query('UPDATE production_inputs SET unit_cost = ?, total_cost = ? WHERE id = ?', [allocs[0].unitCost, cost.toFixed(2), inp.id]);
    }

    const alloc = calc.allocateCost({
      inputCost: inputCost.toFixed(2), inputKg: batch.total_input_kg, conversionPerKg: await settings.getNumber('production.conversion_cost_per_kg', '0'),
      outputs: outputs.map((o) => ({ key: String(o.id), output_type: o.output_type, quantity_kg: o.quantity_kg, selling_price: o.selling_price })),
      byproductValuation: await settings.get('production.byproduct_valuation', 'SELLING_PRICE'),
    });

    for (const o of outputs) {
      if (o.output_type === 'WASTE' || !o.product_id) continue;
      const a = alloc.allocations[String(o.id)];
      const lot = await inventory.createBatch(tx, {
        productId: o.product_id, sourceType: 'PRODUCTION', sourceRef: batch.batch_no, receivedDate: batch.production_date, unitCost: a.unitCost,
        moisturePct: batch.output_moisture_pct, inspectionDate: batch.production_date,
        expiryDate: o.shelf_life_days ? addDays(batch.production_date, Number(o.shelf_life_days)) : null,
      });
      await inventory.stockIn(tx, ctx, {
        productId: o.product_id, warehouseId: batch.output_warehouse_id, batchId: lot.id, quantity: o.quantity_kg, unitCost: a.unitCost, type: 'PRODUCTION_IN', reference,
        reason: `${o.output_type.toLowerCase()} output of ${batch.batch_no}`, enteredUom: o.sacks ? 'SACK' : 'KG', enteredQty: o.sacks || o.quantity_kg,
      });
      await tx.query('UPDATE production_outputs SET unit_cost = ?, total_cost = ?, inventory_batch_id = ? WHERE id = ?', [a.unitCost, a.totalCost, lot.id, o.id]);
    }

    const bal = await balanceFor(tx, batch, outputs, batch.output_moisture_pct);
    await tx.query(
      `UPDATE production_batches SET status = 'COMPLETED', completed_at = UTC_TIMESTAMP(), completed_by = ?, input_cost = ?, conversion_cost = ?, byproduct_credit = ?, total_cost = ?,
         total_main_output_kg = ?, total_byproduct_kg = ?, total_waste_kg = ?, moisture_loss_kg = ?, unexplained_loss_kg = ?, unexplained_loss_pct = ?, yield_pct = ?, milled_recovery_pct = ?
       WHERE id = ? AND status = 'QUALITY_INSPECTION'`,
      [ctx.userId, inputCost.toFixed(2), alloc.conversionCost, alloc.byproductCredit, alloc.totalCost, bal.main_kg, bal.byproduct_kg, bal.waste_kg, bal.moisture_loss_kg,
        bal.unexplained_loss_kg, bal.unexplained_loss_pct, bal.yield_pct, bal.milled_recovery_pct, id]
    );
    await audit.log(tx, ctx, { action: 'production.completed', entityType: 'production_batch', entityId: id, approvedBy: batch.reviewed_by || null,
      after: { batch_no: batch.batch_no, balance: bal, input_cost: inputCost.toFixed(2), ...alloc } });
    return { batch, bal };
  });

  const minYield = await settings.getNumber('production.min_yield_pct', '0');
  if (result.bal.review_required || D(result.bal.milled_recovery_pct).lt(minYield)) {
    await notifications.raise(null, {
      type: 'PRODUCTION_LOSS', severity: 'WARNING', permission: 'production.review', dedupeKey: `production_loss:${id}`, link: `/production/${id}`,
      title: `Unusual production loss: ${result.batch.batch_no}`,
      message: `Milled recovery ${result.bal.milled_recovery_pct}% (minimum ${minYield}%), unexplained loss ${result.bal.unexplained_loss_kg} kg (${result.bal.unexplained_loss_pct}%).`, email: true,
    });
  }
  notifications.scanPendingApprovals().catch(() => {});
  notifications.scanLowStock().catch(() => {});
  return result.batch.batch_no;
}

async function close(ctx, id) {
  await db.withTransaction(async (tx) => {
    await lockBatch(tx, id, ['COMPLETED']);
    await tx.query("UPDATE production_batches SET status = 'CLOSED', closed_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    await audit.log(tx, ctx, { action: 'production.closed', entityType: 'production_batch', entityId: id });
  });
  await notifications.resolve(null, `production_loss:${id}`);
}

async function cancel(ctx, id, reason) {
  if (!reason || String(reason).trim().length < 3) throw new ValidationError({ reason: 'A reason is required.' });
  await db.withTransaction(async (tx) => {
    await lockBatch(tx, id, ['SCHEDULED', 'IN_PROGRESS', 'QUALITY_INSPECTION']);
    await tx.query("UPDATE production_batches SET status = 'CANCELLED', cancel_reason = ? WHERE id = ?", [String(reason).slice(0, 255), id]);
    await audit.log(tx, ctx, { action: 'production.cancelled', entityType: 'production_batch', entityId: id, reason });
  });
  notifications.scanPendingApprovals().catch(() => {});
}

async function get(id) {
  const b = await db.queryOne(
    `SELECT pb.*, pl.name AS line_name, op.full_name AS operator_name, rv.name AS variety_name, wi.code AS input_wh, wo.code AS output_wh,
       cu.full_name AS created_by_name, ru.full_name AS reviewed_by_name, fu.full_name AS completed_by_name
     FROM production_batches pb LEFT JOIN production_lines pl ON pl.id = pb.production_line_id LEFT JOIN users op ON op.id = pb.operator_id
     LEFT JOIN rice_varieties rv ON rv.id = pb.variety_id JOIN warehouses wi ON wi.id = pb.input_warehouse_id JOIN warehouses wo ON wo.id = pb.output_warehouse_id
     JOIN users cu ON cu.id = pb.created_by LEFT JOIN users ru ON ru.id = pb.reviewed_by LEFT JOIN users fu ON fu.id = pb.completed_by WHERE pb.id = ?`, [id]
  );
  if (!b) throw new NotFoundError('Production batch');
  b.inputs = await db.query(
    `SELECT i.*, p.sku, p.name AS product_name, ib.batch_no, ib.moisture_pct AS lot_moisture FROM production_inputs i JOIN products p ON p.id = i.product_id
     JOIN inventory_batches ib ON ib.id = i.inventory_batch_id WHERE i.production_batch_id = ? ORDER BY i.id`, [id]
  );
  b.outputs = await db.query(
    `SELECT o.*, p.sku, p.name AS product_name, ib.batch_no FROM production_outputs o LEFT JOIN products p ON p.id = o.product_id
     LEFT JOIN inventory_batches ib ON ib.id = o.inventory_batch_id WHERE o.production_batch_id = ? ORDER BY FIELD(o.output_type, 'MAIN', 'BROKEN', 'BY_PRODUCT', 'WASTE'), o.id`, [id]
  );
  b.checks = await db.query('SELECT q.*, u.full_name AS checked_by_name FROM production_quality_checks q JOIN users u ON u.id = q.checked_by WHERE q.production_batch_id = ? ORDER BY q.id', [id]);
  return b;
}

async function list(query) {
  const l = parseList(query, { sorts: { no: 'pb.batch_no', date: 'pb.production_date, pb.id', yield: 'pb.yield_pct', input: 'pb.total_input_kg' }, defaultSort: 'date' });
  const where = ['1=1'];
  const params = [];
  if (l.q) { where.push('(pb.batch_no LIKE ? OR rv.name LIKE ?)'); params.push(likeParam(l.q), likeParam(l.q)); }
  if (['SCHEDULED', 'IN_PROGRESS', 'QUALITY_INSPECTION', 'COMPLETED', 'CLOSED', 'CANCELLED'].includes(query.status)) { where.push('pb.status = ?'); params.push(query.status); }
  if (/^\d+$/.test(query.operator_id || '')) { where.push('pb.operator_id = ?'); params.push(Number(query.operator_id)); }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM production_batches pb LEFT JOIN rice_varieties rv ON rv.id = pb.variety_id ${w}`, params);
  const rows = await db.query(
    `SELECT pb.*, rv.name AS variety_name, op.full_name AS operator_name, pl.code AS line_code FROM production_batches pb LEFT JOIN rice_varieties rv ON rv.id = pb.variety_id
     LEFT JOIN users op ON op.id = pb.operator_id LEFT JOIN production_lines pl ON pl.id = pb.production_line_id ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params
  );
  return { rows, pg: pageInfo(l, Number(c)) };
}

async function lookups() {
  return {
    lines: await db.query('SELECT id, code, name FROM production_lines WHERE is_active = 1 ORDER BY code'),
    operators: await db.query(
      `SELECT DISTINCT u.id, u.full_name FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       WHERE u.is_active = 1 AND r.code IN ('PRODUCTION_OPERATOR','MANAGER','OWNER','SUPER_ADMIN') ORDER BY u.full_name`),
    varieties: await db.query('SELECT id, name FROM rice_varieties WHERE is_active = 1 ORDER BY name'),
    palayLots: await db.query(
      `SELECT ib.id, ib.batch_no, p.sku, p.name, b.warehouse_id, b.quantity, ib.moisture_pct FROM inventory_balances b JOIN inventory_batches ib ON ib.id = b.batch_id
       JOIN products p ON p.id = b.product_id JOIN product_categories c ON c.id = p.category_id WHERE c.category_class = 'RAW_MATERIAL' AND b.quantity > 0 ORDER BY ib.received_date, ib.id`),
    outputProducts: await db.query(
      `SELECT p.id, p.sku, p.name, c.category_class FROM products p JOIN product_categories c ON c.id = p.category_id JOIN units_of_measure u ON u.id = p.base_uom_id
       WHERE p.archived_at IS NULL AND u.code = 'KG' AND c.category_class IN ('FINISHED_GOOD','BY_PRODUCT') ORDER BY c.category_class, p.name`),
  };
}

module.exports = { SHIFTS, schedule, start, saveOutputs, submitForInspection, returnToProduction, addQualityCheck, review, complete, close, cancel, get, list, lookups };
