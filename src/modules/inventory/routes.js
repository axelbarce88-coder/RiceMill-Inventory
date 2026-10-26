'use strict';

const express = require('express');
const products = require('./productService');
const stock = require('./stockService');
const audit = require('../../services/auditService');
const settings = require('../../services/settingsService');
const { requirePermission } = require('../../middleware/auth');
const { idempotent } = require('../../middleware/idempotency');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError } = require('../../utils/errors');
const { today } = require('../../utils/dates');

const router = express.Router();
const C = (...extra) => [['Inventory', '/inventory'], ...extra];
router.param('id', (req, res, next, id) => (intParam(id) ? next() : next(new NotFoundError())));

// ---------- Stock on hand ----------
router.get('/', requirePermission('inventory.view'), async (req, res) => {
  const data = await stock.stockOnHand(req.query);
  res.page('inventory/stock', { title: 'Stock on hand', crumbs: C(['Stock on hand']), ...data, warehouses: await stock.warehouses(false) });
});

// ---------- Products ----------
router.get('/products', requirePermission('products.view'), async (req, res) => {
  const { rows, pg } = await products.list(req.query);
  res.page('inventory/products', { title: 'Products', crumbs: C(['Products']), rows, pg, ...(await products.lookups()) });
});

router.get('/products/new', requirePermission('products.manage'), async (req, res) => {
  const sack = await settings.get('units.default_sack_kg', '50');
  res.page('inventory/product-form', { title: 'New product', crumbs: C(['Products', '/inventory/products'], ['New']), product: null, ...(await products.lookups()),
    old: { base_uom: 'KG', sack_weight_kg: sack, purchase_cost: '0', selling_price: '0', reorder_level: '0', is_sellable: 1 } });
});

router.post('/products', requirePermission('products.manage'), async (req, res) => {
  try {
    const id = await products.create(audit.actor(req), req.body);
    res.flashRedirect(`/inventory/products/${id}`, 'Product created.');
  } catch (err) {
    res.status(422).page('inventory/product-form', { title: 'New product', crumbs: C(['Products', '/inventory/products'], ['New']), product: null, ...(await products.lookups()), old: req.body, errors: formErrors(err) });
  }
});

router.get('/products/:id', requirePermission('products.view'), async (req, res) => {
  const d = await products.details(req.params.id);
  res.page('inventory/product-show', { title: d.product.name, crumbs: C(['Products', '/inventory/products'], [d.product.sku]), ...d });
});

router.get('/products/:id/edit', requirePermission('products.manage'), async (req, res) => {
  const product = await products.get(req.params.id);
  res.page('inventory/product-form', { title: `Edit ${product.name}`, crumbs: C(['Products', '/inventory/products'], [product.sku, `/inventory/products/${product.id}`], ['Edit']), product, ...(await products.lookups()),
    old: { ...product, base_uom: product.base_uom_code } });
});

router.post('/products/:id', requirePermission('products.manage'), async (req, res) => {
  const product = await products.get(req.params.id);
  try {
    await products.update(audit.actor(req), product.id, req.body);
    res.flashRedirect(`/inventory/products/${product.id}`, 'Product updated.');
  } catch (err) {
    res.status(422).page('inventory/product-form', { title: `Edit ${product.name}`, crumbs: C(['Products', '/inventory/products'], [product.sku]), product, ...(await products.lookups()), old: req.body, errors: formErrors(err) });
  }
});

router.post('/products/:id/archive', requirePermission('products.manage'), async (req, res) => {
  await products.setArchived(audit.actor(req), req.params.id, true);
  res.flashRedirect(`/inventory/products/${req.params.id}`, 'Product archived.');
});
router.post('/products/:id/restore', requirePermission('products.manage'), async (req, res) => {
  await products.setArchived(audit.actor(req), req.params.id, false);
  res.flashRedirect(`/inventory/products/${req.params.id}`, 'Product restored.');
});

// ---------- Ledger & batches ----------
router.get('/movements', requirePermission('inventory.view'), async (req, res) => {
  const tz = await settings.get('locale.timezone', 'Asia/Manila');
  const data = await stock.movements(req.query, tz);
  res.page('inventory/movements', { title: 'Inventory movement ledger', crumbs: C(['Movement ledger']), ...data, warehouses: await stock.warehouses(false), productOptions: await products.options() });
});

router.get('/batches', requirePermission('inventory.view'), async (req, res) => {
  res.page('inventory/batches', { title: 'Batches / lots', crumbs: C(['Batches']), ...(await stock.batches(req.query)) });
});

router.get('/batches/:id', requirePermission('inventory.view'), async (req, res) => {
  const b = await stock.batch(req.params.id);
  res.page('inventory/batch-show', { title: b.batch_no, crumbs: C(['Batches', '/inventory/batches'], [b.batch_no]), b });
});

// ---------- Adjustments ----------
const adjustForm = async (res, extra) => res.page('inventory/adjustment-form', {
  title: 'New stock adjustment', crumbs: C(['Adjustments', '/inventory/adjustments'], ['New']), reasons: stock.REASONS,
  warehouses: await stock.warehouses(), productOptions: await products.options(), ...extra,
});

router.get('/adjustments', requirePermission('inventory.view'), async (req, res) => {
  res.page('inventory/adjustments', { title: 'Stock adjustments', crumbs: C(['Adjustments']), ...(await stock.listAdjustments(req.query)) });
});
router.get('/adjustments/new', requirePermission('inventory.adjust'), async (req, res) => {
  await adjustForm(res, { old: { adjustment_date: today(), direction: req.query.direction === 'IN' ? 'IN' : 'OUT', uom_code: 'KG', product_id: req.query.product_id || '' } });
});
router.post('/adjustments', requirePermission('inventory.adjust'), idempotent('inventory.adjust'), async (req, res) => {
  try {
    const r = await stock.createAdjustment(audit.actor(req), req.body);
    res.flashRedirect('/inventory/adjustments', `Adjustment ${r.no} posted to the ledger.`);
  } catch (err) {
    res.status(422);
    await adjustForm(res, { old: req.body, errors: formErrors(err) });
  }
});

// ---------- Transfers ----------
const transferForm = async (res, extra) => res.page('inventory/transfer-form', {
  title: 'New stock transfer', crumbs: C(['Transfers', '/inventory/transfers'], ['New']), warehouses: await stock.warehouses(), productOptions: await products.options(), ...extra,
});
router.get('/transfers', requirePermission('inventory.view'), async (req, res) => {
  res.page('inventory/transfers', { title: 'Stock transfers', crumbs: C(['Transfers']), ...(await stock.listTransfers(req.query)) });
});
router.get('/transfers/new', requirePermission('inventory.transfer'), async (req, res) => {
  await transferForm(res, { old: { transfer_date: today(), items: [{}] } });
});
router.post('/transfers', requirePermission('inventory.transfer'), idempotent('inventory.transfer'), async (req, res) => {
  try {
    const r = await stock.createTransfer(audit.actor(req), req.body);
    res.flashRedirect(`/inventory/transfers/${r.id}`, `Transfer ${r.no} posted.`);
  } catch (err) {
    res.status(422);
    await transferForm(res, { old: { ...req.body, items: require('../../utils/validation').toRows(req.body.items) }, errors: formErrors(err) });
  }
});
router.get('/transfers/:id', requirePermission('inventory.view'), async (req, res) => {
  const t = await stock.getTransfer(req.params.id);
  res.page('inventory/transfer-show', { title: t.transfer_no, crumbs: C(['Transfers', '/inventory/transfers'], [t.transfer_no]), t });
});

// ---------- Stock counts ----------
router.get('/counts', requirePermission('inventory.view'), async (req, res) => {
  res.page('inventory/counts', { title: 'Physical stock counts', crumbs: C(['Stock counts']), ...(await stock.listCounts(req.query)), warehouses: await stock.warehouses(), old: { count_date: today() } });
});
router.post('/counts', requirePermission('inventory.count'), async (req, res) => {
  try {
    const id = await stock.createCount(audit.actor(req), req.body);
    res.flashRedirect(`/inventory/counts/${id}`, 'Count sheet generated from current balances.');
  } catch (err) {
    res.status(422).page('inventory/counts', { title: 'Physical stock counts', crumbs: C(['Stock counts']), ...(await stock.listCounts({})), warehouses: await stock.warehouses(), old: req.body, errors: formErrors(err) });
  }
});
router.get('/counts/:id', requirePermission('inventory.view'), async (req, res) => {
  const count = await stock.getCount(req.params.id);
  res.page('inventory/count-show', { title: count.count_no, crumbs: C(['Stock counts', '/inventory/counts'], [count.count_no]), count });
});
router.post('/counts/:id', requirePermission('inventory.count'), async (req, res) => {
  try {
    await stock.saveCounts(audit.actor(req), req.params.id, req.body);
    res.flashRedirect(`/inventory/counts/${req.params.id}`, 'Counted quantities saved.');
  } catch (err) {
    const count = await stock.getCount(req.params.id);
    res.status(422).page('inventory/count-show', { title: count.count_no, crumbs: C(['Stock counts', '/inventory/counts'], [count.count_no]), count, errors: formErrors(err), old: req.body });
  }
});
router.post('/counts/:id/post', requirePermission('inventory.count.post'), idempotent('inventory.count.post'), async (req, res) => {
  try {
    const n = await stock.postCount(audit.actor(req), req.params.id, req.body.reason);
    res.flashRedirect(`/inventory/counts/${req.params.id}`, n ? `Count posted: ${n} variance line(s) adjusted in the ledger.` : 'Count posted: no variances.');
  } catch (err) {
    res.flashRedirect(`/inventory/counts/${req.params.id}`, Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
});
router.post('/counts/:id/cancel', requirePermission('inventory.count'), async (req, res) => {
  try {
    await stock.cancelCount(audit.actor(req), req.params.id, req.body.reason);
    res.flashRedirect(`/inventory/counts/${req.params.id}`, 'Count cancelled.');
  } catch (err) {
    res.flashRedirect(`/inventory/counts/${req.params.id}`, formErrors(err)._form, 'error');
  }
});

module.exports = router;
