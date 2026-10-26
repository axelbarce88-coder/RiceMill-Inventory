'use strict';

const db = require('../../database/pool');
const audit = require('../../services/auditService');
const { NotFoundError, ValidationError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');
const { allowedUnits } = require('../../utils/units');

const schema = v.z.object({
  sku: v.z.preprocess((x) => (typeof x === 'string' ? x.trim().toUpperCase() : x), v.z.string({ error: 'SKU is required.' }).regex(/^[A-Z0-9-]{2,40}$/, 'SKU: 2-40 letters, digits or dashes.')),
  barcode: v.z.preprocess((x) => (typeof x === 'string' && x.trim() === '' ? undefined : x), v.z.string().regex(/^[0-9A-Za-z-]{4,64}$/, 'Barcode: 4-64 letters/digits.').optional()),
  name: v.str('Name', 150),
  description: v.optStr(500),
  category_id: v.id('Category'),
  variety_id: v.optId('Variety'),
  grade: v.optStr(40),
  base_uom: v.enumOf(['KG', 'PCS'], 'Base unit'),
  sack_weight_kg: v.optDec(3, { gt: 0, label: 'Sack weight' }),
  purchase_cost: v.dec(4, { label: 'Purchase cost' }),
  selling_price: v.dec(4, { label: 'Selling price' }),
  reorder_level: v.dec(3, { label: 'Reorder level' }),
  shelf_life_days: v.optInt('Shelf life', { min: 1, max: 3650 }),
  is_sellable: v.checkbox(),
  is_purchasable: v.checkbox(),
  requires_inspection: v.checkbox(),
});

const SELECT = `SELECT p.*, u.code AS base_uom_code, c.name AS category_name, c.category_class, rv.name AS variety_name,
  (SELECT COALESCE(SUM(b.quantity), 0) FROM inventory_balances b WHERE b.product_id = p.id) AS on_hand
  FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id JOIN product_categories c ON c.id = p.category_id
  LEFT JOIN rice_varieties rv ON rv.id = p.variety_id`;

async function list(query) {
  const l = parseList(query, { sorts: { sku: 'p.sku', name: 'p.name', on_hand: 'on_hand', price: 'p.selling_price' }, defaultSort: 'name', defaultDir: 'asc' });
  const where = [query.archived === '1' ? 'p.archived_at IS NOT NULL' : 'p.archived_at IS NULL'];
  const params = [];
  if (l.q) {
    where.push('(p.sku LIKE ? OR p.name LIKE ? OR p.barcode = ?)');
    params.push(likeParam(l.q), likeParam(l.q), l.q);
  }
  if (['RAW_MATERIAL', 'FINISHED_GOOD', 'BY_PRODUCT', 'SUPPLY'].includes(query.class)) {
    where.push('c.category_class = ?');
    params.push(query.class);
  }
  if (/^\d+$/.test(query.variety_id || '')) {
    where.push('p.variety_id = ?');
    params.push(Number(query.variety_id));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM products p JOIN product_categories c ON c.id = p.category_id ${w}`, params);
  const rows = await db.query(`${SELECT} ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params);
  return { rows, pg: pageInfo(l, Number(c)) };
}

async function get(id, runner = db) {
  const row = await runner.queryOne(`${SELECT} WHERE p.id = ?`, [id]);
  if (!row) throw new NotFoundError('Product');
  return row;
}

async function details(id) {
  const product = await get(id);
  const balances = await db.query(
    `SELECT w.id AS warehouse_id, w.code, w.name, COALESCE(SUM(b.quantity), 0) AS quantity FROM inventory_balances b JOIN warehouses w ON w.id = b.warehouse_id
     WHERE b.product_id = ? GROUP BY w.id, w.code, w.name HAVING quantity <> 0 ORDER BY w.code`, [id]
  );
  const batches = await db.query(
    `SELECT ib.*, w.code AS warehouse_code, b.quantity FROM inventory_balances b JOIN inventory_batches ib ON ib.id = b.batch_id JOIN warehouses w ON w.id = b.warehouse_id
     WHERE b.product_id = ? AND b.quantity > 0 ORDER BY ib.expiry_date IS NULL, ib.expiry_date, ib.received_date, ib.id`, [id]
  );
  const movements = await db.query(
    `SELECT m.*, w.code AS warehouse_code, ib.batch_no, u.full_name AS user_name FROM inventory_movements m JOIN warehouses w ON w.id = m.warehouse_id
     JOIN inventory_batches ib ON ib.id = m.batch_id LEFT JOIN users u ON u.id = m.created_by WHERE m.product_id = ? ORDER BY m.id DESC LIMIT 25`, [id]
  );
  const reserved = await db.queryOne(
    `SELECT COALESCE(SUM(i.quantity_base - i.qty_delivered_base), 0) AS q FROM sales_order_items i JOIN sales_orders o ON o.id = i.sales_order_id
     WHERE i.product_id = ? AND o.status IN ('CONFIRMED','PACKED','PARTIALLY_DELIVERED')`, [id]
  );
  return { product, balances, batches, movements, reserved: reserved.q };
}

async function lookups() {
  const [categories, varieties] = await Promise.all([
    db.query('SELECT id, name, category_class FROM product_categories ORDER BY category_class, name'),
    db.query('SELECT id, name FROM rice_varieties WHERE is_active = 1 ORDER BY name'),
  ]);
  return { categories, varieties };
}

function columnsFrom(data, uomId) {
  return {
    sku: data.sku, barcode: data.barcode || null, name: data.name, description: data.description || null, category_id: data.category_id,
    variety_id: data.variety_id || null, grade: data.grade || null, base_uom_id: uomId, sack_weight_kg: data.base_uom === 'KG' ? data.sack_weight_kg || null : null,
    purchase_cost: data.purchase_cost, selling_price: data.selling_price, reorder_level: data.reorder_level, shelf_life_days: data.shelf_life_days || null,
    is_sellable: data.is_sellable ? 1 : 0, is_purchasable: data.is_purchasable ? 1 : 0, requires_inspection: data.requires_inspection ? 1 : 0,
  };
}

async function uomId(tx, code) {
  const r = await tx.queryOne('SELECT id FROM units_of_measure WHERE code = ?', [code]);
  if (!r) throw new ValidationError({ base_uom: 'Unknown unit.' });
  return r.id;
}

async function create(ctx, body) {
  const data = v.parse(schema, body);
  return db.withTransaction(async (tx) => {
    const cols = columnsFrom(data, await uomId(tx, data.base_uom));
    cols.created_by = ctx.userId;
    const keys = Object.keys(cols);
    const r = await tx.query(`INSERT INTO products (${keys.join(', ')}) VALUES (${db.placeholders(keys.length)})`, keys.map((k) => cols[k]));
    await audit.log(tx, ctx, { action: 'product.created', entityType: 'product', entityId: r.insertId, after: data });
    return r.insertId;
  });
}

async function update(ctx, id, body) {
  const data = v.parse(schema, body);
  return db.withTransaction(async (tx) => {
    const before = await tx.queryOne('SELECT p.*, u.code AS base_uom_code FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id WHERE p.id = ? FOR UPDATE', [id]);
    if (!before) throw new NotFoundError('Product');
    if (before.base_uom_code !== data.base_uom) {
      const used = await tx.queryOne('SELECT 1 AS x FROM inventory_movements WHERE product_id = ? LIMIT 1', [id]);
      if (used) throw new ValidationError({ base_uom: 'The base unit cannot change once the product has stock movements.' });
    }
    const cols = columnsFrom(data, await uomId(tx, data.base_uom));
    const keys = Object.keys(cols);
    await tx.query(`UPDATE products SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => cols[k]), id]);
    const priceChanged = String(before.selling_price) !== String(cols.selling_price) || String(before.purchase_cost) !== String(cols.purchase_cost);
    await audit.log(tx, ctx, { action: priceChanged ? 'product.price_changed' : 'product.updated', entityType: 'product', entityId: id, before, after: data });
  });
}

async function setArchived(ctx, id, archived) {
  await get(id);
  await db.withTransaction(async (tx) => {
    await tx.query(`UPDATE products SET archived_at = ${archived ? 'UTC_TIMESTAMP()' : 'NULL'} WHERE id = ?`, [id]);
    await audit.log(tx, ctx, { action: archived ? 'product.archived' : 'product.restored', entityType: 'product', entityId: id });
  });
}

/** Product options for document line pickers, with allowed units and default price. */
async function options({ sellable, purchasable, classes, warehouseId } = {}) {
  const where = ['p.archived_at IS NULL'];
  const params = [];
  if (sellable) where.push('p.is_sellable = 1');
  if (purchasable) where.push('p.is_purchasable = 1');
  if (classes && classes.length) {
    where.push(`c.category_class IN (${db.placeholders(classes.length)})`);
    params.push(...classes);
  }
  const stockExpr = warehouseId
    ? '(SELECT COALESCE(SUM(b.quantity), 0) FROM inventory_balances b WHERE b.product_id = p.id AND b.warehouse_id = ?)'
    : '(SELECT COALESCE(SUM(b.quantity), 0) FROM inventory_balances b WHERE b.product_id = p.id)';
  const rows = await db.query(
    `SELECT p.id, p.sku, p.name, p.selling_price, p.purchase_cost, p.sack_weight_kg, p.variety_id, u.code AS base_uom_code, c.category_class, ${stockExpr} AS on_hand
     FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id JOIN product_categories c ON c.id = p.category_id
     WHERE ${where.join(' AND ')} ORDER BY c.category_class, p.name`,
    warehouseId ? [warehouseId, ...params] : params
  );
  return rows.map((r) => ({ ...r, units: allowedUnits(r) }));
}

module.exports = { list, get, details, lookups, create, update, setArchived, options, schema };
