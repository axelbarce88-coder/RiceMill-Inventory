'use strict';

/**
 * DEMO DATA set (codes prefixed DEMO-, names marked "(demo)"). Built through the application services so every
 * stock movement, bill, invoice and payment is consistent with the ledger. Used by `npm run seed` and the tests.
 */
const crypto = require('crypto');
const db = require('../../database/pool');
const auth = require('../../modules/auth/authService');
const products = require('../../modules/inventory/productService');
const stock = require('../../modules/inventory/stockService');
const suppliers = require('../../modules/suppliers/supplierService');
const customers = require('../../modules/customers/customerService');
const purchasing = require('../../modules/purchasing/purchaseService');
const receiving = require('../../modules/receiving/receivingService');
const production = require('../../modules/production/productionService');
const sales = require('../../modules/sales/salesService');
const payments = require('../../modules/payments/paymentService');
const finance = require('../../modules/payments/financeService');
const expenses = require('../../modules/expenses/expenseService');
const notifications = require('../../services/notificationService');
const { ALL_PERMISSION_CODES } = require('../../config/permissions');
const { today, addDays } = require('../../utils/dates');

const T = today();
const day = (n) => addDays(T, n);
const ctxOf = (u) => ({ userId: u.id, username: u.username, requestId: 'seed', ip: null });
const ALL = new Set(ALL_PERMISSION_CODES);

async function idOf(table, code) {
  const r = await db.queryOne(`SELECT id FROM ${table} WHERE code = ?`, [code]);
  if (!r) throw new Error(`${table} ${code} missing (run npm run migrate first)`);
  return r.id;
}

async function demoUsers() {
  const roles = [
    ['demo.owner', 'Ramon Villanueva (demo)', 'OWNER'], ['demo.manager', 'Liza Mercado (demo)', 'MANAGER'],
    ['demo.inventory', 'Jun Pascual (demo)', 'INVENTORY_OFFICER'], ['demo.purchasing', 'Carlo Reyes (demo)', 'PURCHASING_OFFICER'],
    ['demo.operator', 'Edwin Bautista (demo)', 'PRODUCTION_OPERATOR'], ['demo.cashier', 'Grace Tolentino (demo)', 'CASHIER'],
    ['demo.accountant', 'Ana Dizon (demo)', 'ACCOUNTANT'], ['demo.auditor', 'Mark Salazar (demo)', 'AUDITOR'],
  ];
  const password = process.env.SEED_DEMO_PASSWORD || `Demo-${crypto.randomBytes(6).toString('base64url')}9`;
  auth.validatePassword(password);
  const hash = await auth.hashPassword(password);
  const out = {};
  for (const [username, name, role] of roles) {
    const r = await db.query('INSERT INTO users (username, full_name, password_hash, must_change_password, password_changed_at) VALUES (?, ?, ?, 1, UTC_TIMESTAMP())', [username, name, hash]);
    await db.query('INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = ?', [r.insertId, role]);
    out[role] = { id: r.insertId, username };
  }
  return { users: out, password };
}

async function masterData() {
  const ins = (sql, params) => db.query(sql, params).then((r) => r.insertId);
  const wh = {
    palay: await ins("INSERT INTO warehouses (code, name, warehouse_type, address) VALUES ('DEMO-PALAY', 'Palay bodega (demo)', 'RAW_MATERIAL', 'Brgy. San Isidro, Cabanatuan City, Nueva Ecija')"),
    rice: await ins("INSERT INTO warehouses (code, name, warehouse_type, address) VALUES ('DEMO-RICE', 'Milled rice warehouse (demo)', 'FINISHED_GOODS', 'Brgy. San Isidro, Cabanatuan City, Nueva Ecija')"),
    supplies: await ins("INSERT INTO warehouses (code, name, warehouse_type) VALUES ('DEMO-SUP', 'Supplies store room (demo)', 'GENERAL')"),
  };
  await db.query('INSERT INTO warehouse_locations (warehouse_id, code, name) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)',
    [wh.palay, 'BAY-A', 'Bay A (wet palay)', wh.palay, 'BAY-B', 'Bay B (dried palay)', wh.rice, 'RACK-1', 'Rack 1 (50 kg sacks)']);
  const v = {};
  for (const [code, name, desc] of [['RC222', 'NSIC Rc 222', 'High-yielding inbred'], ['RC160', 'NSIC Rc 160', 'Premium inbred'], ['DINORADO', 'Dinorado', 'Aromatic traditional variety'], ['JASMINE', 'Jasmine (local)', 'Aromatic long grain']]) {
    v[code] = await ins('INSERT INTO rice_varieties (code, name, description) VALUES (?, ?, ?)', [`DEMO-${code}`, `${name} (demo)`, desc]);
  }
  const lines = {
    l1: await ins("INSERT INTO production_lines (code, name, capacity_kg_per_hour) VALUES ('DEMO-L1', 'Line 1 — Satake rubber-roll huller (demo)', 2000)"),
    l2: await ins("INSERT INTO production_lines (code, name, capacity_kg_per_hour) VALUES ('DEMO-L2', 'Line 2 — compact mill (demo)', 800)"),
  };
  return { wh, v, lines };
}

async function catalog(ctx, m) {
  const cat = {};
  for (const c of ['PALAY', 'RICE', 'BROKEN', 'BRAN', 'HUSK', 'SACKS']) cat[c] = await idOf('product_categories', c);
  const mk = (b) => products.create(ctx, { is_sellable: 'off', is_purchasable: 'off', requires_inspection: 'off', reorder_level: '0', purchase_cost: '0', selling_price: '0', base_uom: 'KG', ...b });
  const p = {};
  p.palayRc222 = await mk({ sku: 'DEMO-PAL-RC222', name: 'Palay NSIC Rc 222 (demo)', category_id: cat.PALAY, variety_id: m.v.RC222, sack_weight_kg: '50', purchase_cost: '21.50', reorder_level: '5000', is_purchasable: 'on', requires_inspection: 'on' });
  p.palayRc160 = await mk({ sku: 'DEMO-PAL-RC160', name: 'Palay NSIC Rc 160 (demo)', category_id: cat.PALAY, variety_id: m.v.RC160, sack_weight_kg: '50', purchase_cost: '23.00', reorder_level: '5000', is_purchasable: 'on', requires_inspection: 'on' });
  p.palayDino = await mk({ sku: 'DEMO-PAL-DINO', name: 'Palay Dinorado (demo)', category_id: cat.PALAY, variety_id: m.v.DINORADO, sack_weight_kg: '50', purchase_cost: '27.00', reorder_level: '2000', is_purchasable: 'on', requires_inspection: 'on' });
  p.riceRc222 = await mk({ sku: 'DEMO-WMR-RC222-50', name: 'Well-milled rice Rc 222, 50 kg (demo)', category_id: cat.RICE, variety_id: m.v.RC222, grade: 'Well-milled', sack_weight_kg: '50', selling_price: '46.00', reorder_level: '2000', is_sellable: 'on', shelf_life_days: '180' });
  p.riceRc160 = await mk({ sku: 'DEMO-PRM-RC160-25', name: 'Premium rice Rc 160, 25 kg (demo)', category_id: cat.RICE, variety_id: m.v.RC160, grade: 'Premium', sack_weight_kg: '25', selling_price: '52.00', reorder_level: '1000', is_sellable: 'on', shelf_life_days: '180' });
  p.riceDino = await mk({ sku: 'DEMO-DIN-25', name: 'Dinorado rice, 25 kg (demo)', category_id: cat.RICE, variety_id: m.v.DINORADO, grade: 'Special', sack_weight_kg: '25', selling_price: '62.00', reorder_level: '500', is_sellable: 'on', shelf_life_days: '180' });
  p.broken = await mk({ sku: 'DEMO-BRK', name: 'Broken rice / binlid (demo)', category_id: cat.BROKEN, sack_weight_kg: '50', selling_price: '30.00', reorder_level: '0', is_sellable: 'on' });
  p.bran = await mk({ sku: 'DEMO-BRAN', name: 'Rice bran / darak (demo)', category_id: cat.BRAN, sack_weight_kg: '40', selling_price: '14.00', is_sellable: 'on' });
  p.husk = await mk({ sku: 'DEMO-HUSK', name: 'Rice husk / ipa (demo)', category_id: cat.HUSK, selling_price: '1.50', is_sellable: 'on' });
  p.sacks = await mk({ sku: 'DEMO-SACK-50', name: 'Empty woven sack, 50 kg (demo)', category_id: cat.SACKS, base_uom: 'PCS', purchase_cost: '9.50', reorder_level: '500', is_purchasable: 'on' });
  return p;
}

async function parties(ctx) {
  const s = {};
  const sup = (b) => suppliers.create(ctx, { status: 'ACTIVE', ...b });
  s.coop = await sup({ code: 'DEMO-S001', name: 'Talavera Farmers Multi-Purpose Cooperative (demo)', supplier_type: 'COOPERATIVE', contact_person: 'Rodel Santos', phone: '0917 555 0101', address: 'Talavera, Nueva Ecija', payment_terms_days: '15' });
  s.farmer1 = await sup({ code: 'DEMO-S002', name: 'Mang Ernesto Dela Cruz (demo)', supplier_type: 'FARMER', phone: '0918 555 0102', address: 'Brgy. Bantug, Science City of Muñoz', payment_terms_days: '0' });
  s.farmer2 = await sup({ code: 'DEMO-S003', name: 'Aling Rosario Manalo (demo)', supplier_type: 'FARMER', phone: '0919 555 0103', address: 'Brgy. Sto. Tomas, Aliaga', payment_terms_days: '0' });
  s.trader = await sup({ code: 'DEMO-S004', name: 'Gapan Palay Trading (demo)', supplier_type: 'TRADER', contact_person: 'Benjie Ong', phone: '(044) 555 0104', address: 'Gapan City, Nueva Ecija', payment_terms_days: '30' });
  s.vendor = await sup({ code: 'DEMO-S005', name: 'Central Luzon Packaging Supply (demo)', supplier_type: 'SUPPLIES_VENDOR', phone: '(045) 555 0105', address: 'San Fernando, Pampanga', payment_terms_days: '30' });
  const c = {};
  const cus = (b) => customers.create(ctx, { status: 'ACTIVE', ...b });
  c.walkin = await cus({ code: 'DEMO-C001', name: 'Walk-in customer (demo)', customer_type: 'WALK_IN', payment_terms_days: '0' });
  c.store = await cus({ code: 'DEMO-C002', name: 'Aling Nena Sari-sari Store (demo)', customer_type: 'RETAIL', phone: '0920 555 0201', address: 'Cabanatuan City', payment_terms_days: '7', credit_limit: '50000' });
  c.wholesale = await cus({ code: 'DEMO-C003', name: 'Bigasan ni Mang Tonyo (demo)', customer_type: 'WHOLESALE', contact_person: 'Antonio Ramos', phone: '0921 555 0202', address: 'Public Market, San Jose City', payment_terms_days: '15', credit_limit: '300000' });
  c.dist = await cus({ code: 'DEMO-C004', name: 'NorthStar Rice Distributors Inc. (demo)', customer_type: 'DISTRIBUTOR', contact_person: 'Michelle Tan', phone: '(02) 8555 0203', address: 'Valenzuela City, Metro Manila', payment_terms_days: '30', credit_limit: '1000000' });
  c.school = await cus({ code: 'DEMO-C005', name: 'St. Joseph Academy Canteen (demo)', customer_type: 'INSTITUTIONAL', phone: '(044) 555 0204', address: 'Cabanatuan City', payment_terms_days: '30', credit_limit: '150000' });
  return { s, c };
}

/** PO -> submit -> approve -> receive (with inspection) -> confirm. Returns the confirmed receipt id. */
async function buyPalay(u, m, { supplier, product, kg, price, orderDay, receiveDay, moisture, impurity, plate }) {
  const po = await purchasing.create(ctxOf(u.PURCHASING_OFFICER), { supplier_id: supplier, warehouse_id: m.wh.palay, order_date: day(orderDay), expected_date: day(receiveDay), notes: 'Demo purchase order',
    items: [{ product_id: product, quantity_kg: String(kg), price_per_kg: price }] });
  await purchasing.submit(ctxOf(u.PURCHASING_OFFICER), po);
  const p = await purchasing.get(po);
  if (p.status === 'PENDING_APPROVAL') await purchasing.decide(ctxOf(u.MANAGER), po, true, 'Price within the buying range for the week.');
  const sacks = Math.round(kg / 50);
  const gr = await receiving.saveDraft(ctxOf(u.INVENTORY_OFFICER), {
    purchase_order_id: po, supplier_id: supplier, warehouse_id: m.wh.palay, receipt_date: day(receiveDay), vehicle_plate: plate, driver_name: 'Demo driver', delivery_ref: `DR-${plate.replace(/\W/g, '')}`,
    items: [{ purchase_order_item_id: p.items[0].id, product_id: product, sacks: String(sacks), gross_kg: String(kg + sacks * 0.2), tare_kg: String((sacks * 0.2).toFixed(1)), moisture_pct: moisture, impurity_pct: impurity,
      rejected_kg: '0', price_per_kg: price, grain_quality: 'Good', inspection_result: 'PASSED', inspection_remarks: 'Demo inspection' }],
  });
  await receiving.confirm(ctxOf(u.INVENTORY_OFFICER), gr);
  return gr;
}

async function lotOf(gr) {
  return (await db.queryOne('SELECT batch_id, accepted_kg FROM goods_receipt_items WHERE goods_receipt_id = ?', [gr]));
}

async function mill(u, m, p, { lot, kg, dayN, variety, rice, ratios, complete = true, line = 'l1' }) {
  const op = ctxOf(u.PRODUCTION_OPERATOR);
  const id = await production.schedule(op, { production_date: day(dayN), shift: 'MORNING', production_line_id: m.lines[line], operator_id: u.PRODUCTION_OPERATOR.id, variety_id: variety,
    input_warehouse_id: m.wh.palay, output_warehouse_id: m.wh.rice, input_moisture_pct: '14', notes: 'Demo milling batch', inputs: [{ inventory_batch_id: lot, quantity_kg: String(kg) }] });
  await production.start(op, id);
  if (!complete) return id;
  const q = (r) => (kg * r).toFixed(3);
  await production.saveOutputs(op, id, { output_moisture_pct: '14', outputs: [
    { output_type: 'MAIN', product_id: rice, quantity_kg: q(ratios.main), sacks: String(Math.floor((kg * ratios.main) / 50)) },
    { output_type: 'BROKEN', product_id: p.broken, quantity_kg: q(ratios.broken) },
    { output_type: 'BY_PRODUCT', product_id: p.bran, quantity_kg: q(ratios.bran), description: 'Bran' },
    { output_type: 'BY_PRODUCT', product_id: p.husk, quantity_kg: q(ratios.husk), description: 'Husk' },
    { output_type: 'WASTE', quantity_kg: q(ratios.waste), description: 'Dust and chaff' },
  ] });
  await production.submitForInspection(op, id);
  await production.addQualityCheck(op, id, { moisture_pct: '13.8', broken_pct: '8.5', whiteness: '42', foreign_matter_pct: '0.2', result: 'PASSED', remarks: 'Demo QC' });
  const b = await production.get(id);
  if (Number(b.review_required)) await production.review(ctxOf(u.MANAGER), id, 'Reviewed: husk weighed after partial bagging; variance accepted (demo).');
  await production.complete(ctxOf(u.MANAGER), id);
  return id;
}

async function sell(u, m, { customer, type, dayN, lines, deliver = true, pay = null, payMethod = 'CASH', ref }) {
  const cashier = ctxOf(u.CASHIER);
  const { id } = await sales.create(cashier, ALL, { customer_id: customer, warehouse_id: m.wh.rice, order_date: day(dayN), sale_type: type, delivery_charge: type === 'CREDIT' ? '500' : '0',
    items: lines.map((l) => ({ product_id: l.product, uom_code: l.uom, quantity: String(l.qty), unit_price: l.price, discount_pct: l.disc || '0' })) });
  await sales.confirm(cashier, id);
  if (deliver) await sales.deliver(cashier, id, { delivery_date: day(dayN), driver_name: 'Demo driver', vehicle_plate: 'DEM 1234', deliver_all: '1' });
  if (pay) {
    await payments.receive(cashier, { customer_id: customer, payment_date: day(dayN + (type === 'CREDIT' ? 5 : 0)), method: payMethod, reference_no: ref, amount: pay, notes: 'Demo payment' });
  }
  return id;
}

/** Loads the demo data set into an empty database. Returns the created ids and the demo password. */
async function loadDemo() {
  const { users: u, password } = await demoUsers();
  const admin = ctxOf(u.OWNER);
  const m = await masterData();
  const p = await catalog(admin, m);
  const { s, c } = await parties(admin);

  // Opening stock of supplies.
  await stock.createAdjustment(ctxOf(u.INVENTORY_OFFICER), { adjustment_date: day(-45), warehouse_id: m.wh.supplies, product_id: p.sacks, direction: 'IN', uom_code: 'PCS', quantity: '2000',
    unit_cost: '9.50', reason_code: 'OPENING_BALANCE', reason: 'Opening balance of empty sacks (demo)' });

  // Palay purchasing and receiving.
  const gr1 = await buyPalay(u, m, { supplier: s.coop, product: p.palayRc222, kg: 20000, price: '21.50', orderDay: -42, receiveDay: -40, moisture: '18', impurity: '1.5', plate: 'NBC 4521' });
  const gr2 = await buyPalay(u, m, { supplier: s.farmer1, product: p.palayRc160, kg: 8000, price: '23.00', orderDay: -35, receiveDay: -34, moisture: '15.5', impurity: '1', plate: 'RFT 882' });
  const gr3 = await buyPalay(u, m, { supplier: s.trader, product: p.palayDino, kg: 6000, price: '27.00', orderDay: -28, receiveDay: -26, moisture: '14', impurity: '2', plate: 'CAB 1190' });
  const gr4 = await buyPalay(u, m, { supplier: s.farmer2, product: p.palayRc222, kg: 12000, price: '21.00', orderDay: -12, receiveDay: -10, moisture: '20', impurity: '1.2', plate: 'NEC 3307' });
  // An approved PO still waiting for delivery, and one awaiting approval.
  const openPo = await purchasing.create(ctxOf(u.PURCHASING_OFFICER), { supplier_id: s.coop, warehouse_id: m.wh.palay, order_date: day(-2), expected_date: day(3), items: [{ product_id: p.palayRc222, quantity_kg: '15000', price_per_kg: '21.75' }] });
  await purchasing.submit(ctxOf(u.PURCHASING_OFFICER), openPo);
  await purchasing.decide(ctxOf(u.MANAGER), openPo, true, 'Approved for next week (demo).');
  const pendingPo = await purchasing.create(ctxOf(u.PURCHASING_OFFICER), { supplier_id: s.trader, warehouse_id: m.wh.palay, order_date: day(-1), expected_date: day(6), items: [{ product_id: p.palayDino, quantity_kg: '5000', price_per_kg: '27.50' }] });
  await purchasing.submit(ctxOf(u.PURCHASING_OFFICER), pendingPo);

  // Milling.
  const l1 = await lotOf(gr1);
  const l2 = await lotOf(gr2);
  const l3 = await lotOf(gr3);
  const l4 = await lotOf(gr4);
  const normal = { main: 0.6, broken: 0.05, bran: 0.09, husk: 0.22, waste: 0.025 };
  await mill(u, m, p, { lot: l1.batch_id, kg: 10000, dayN: -38, variety: m.v.RC222, rice: p.riceRc222, ratios: normal });
  await mill(u, m, p, { lot: l2.batch_id, kg: 6000, dayN: -32, variety: m.v.RC160, rice: p.riceRc160, ratios: { main: 0.62, broken: 0.04, bran: 0.085, husk: 0.22, waste: 0.02 }, line: 'l2' });
  await mill(u, m, p, { lot: l1.batch_id, kg: 8000, dayN: -20, variety: m.v.RC222, rice: p.riceRc222, ratios: { main: 0.59, broken: 0.055, bran: 0.09, husk: 0.21, waste: 0.02 } });
  await mill(u, m, p, { lot: l3.batch_id, kg: 5000, dayN: -18, variety: m.v.DINORADO, rice: p.riceDino, ratios: { main: 0.58, broken: 0.06, bran: 0.09, husk: 0.22, waste: 0.025 }, line: 'l2' });
  await mill(u, m, p, { lot: l4.batch_id, kg: 6000, dayN: 0, variety: m.v.RC222, rice: p.riceRc222, ratios: normal, complete: false });

  // Sales.
  await sell(u, m, { customer: c.walkin, type: 'CASH', dayN: -30, lines: [{ product: p.riceRc222, uom: 'SACK', qty: 10, price: '2300' }], pay: '23000' });
  await sell(u, m, { customer: c.wholesale, type: 'CREDIT', dayN: -28, lines: [{ product: p.riceRc222, uom: 'SACK', qty: 40, price: '2250' }, { product: p.broken, uom: 'KG', qty: 300, price: '30' }], pay: '50000', payMethod: 'BANK_TRANSFER', ref: 'BDO-778812' });
  const distOrder = await sell(u, m, { customer: c.dist, type: 'CREDIT', dayN: -25, lines: [{ product: p.riceRc160, uom: 'SACK', qty: 100, price: '1275', disc: '2' }, { product: p.bran, uom: 'KG', qty: 400, price: '14' }] });
  await sell(u, m, { customer: c.school, type: 'CREDIT', dayN: -15, lines: [{ product: p.riceDino, uom: 'SACK', qty: 20, price: '1550' }], pay: '15000', payMethod: 'CHECK', ref: 'CHK-004512' });
  await sell(u, m, { customer: c.store, type: 'CREDIT', dayN: -8, lines: [{ product: p.riceRc222, uom: 'SACK', qty: 15, price: '2300' }, { product: p.riceDino, uom: 'SACK', qty: 5, price: '1550' }] });
  await sell(u, m, { customer: c.walkin, type: 'CASH', dayN: 0, lines: [{ product: p.riceRc222, uom: 'SACK', qty: 6, price: '2300' }, { product: p.husk, uom: 'KG', qty: 500, price: '1.50' }], pay: '14550', payMethod: 'GCASH', ref: 'GC-91002231' });
  await sell(u, m, { customer: c.wholesale, type: 'CREDIT', dayN: -1, lines: [{ product: p.riceRc222, uom: 'SACK', qty: 30, price: '2250' }], deliver: false });
  // A sales return (5 damaged sacks) on the distributor order.
  const distItems = await db.query('SELECT id, product_id FROM sales_order_items WHERE sales_order_id = ?', [distOrder]);
  await sales.createReturn(ctxOf(u.MANAGER), distOrder, { return_date: day(-22), reason: 'Sacks torn in transit (demo)', [`ret_${distItems[0].id}`]: '5', [`cond_${distItems[0].id}`]: 'DAMAGED' });

  // Supplier payments and a manual bill.
  const acct = ctxOf(u.ACCOUNTANT);
  await payments.disburse(acct, { supplier_id: s.farmer1, payment_date: day(-34), method: 'CASH', amount: (await db.queryOne('SELECT amount FROM supplier_bills WHERE goods_receipt_id = ?', [gr2])).amount, notes: 'Paid on delivery (demo)' });
  await payments.disburse(acct, { supplier_id: s.coop, payment_date: day(-20), method: 'BANK_TRANSFER', reference_no: 'LBP-20441', amount: '250000', notes: 'Partial payment (demo)' });
  await finance.createBill(acct, { supplier_id: s.vendor, supplier_invoice_ref: 'CLPS-1188', bill_date: day(-14), amount: '18500', notes: 'Printed 25 kg laminated sacks, 1,000 pcs (demo)' });

  // Expenses.
  const exp = async (b, approve = true, pay = true) => {
    const id = await expenses.create(acct, { payment_method: 'CASH', ...b });
    const st = await expenses.submit(acct, id);
    if (st === 'PENDING_APPROVAL' && approve) await expenses.decide(ctxOf(u.MANAGER), id, true, 'OK (demo)');
    if (approve && pay) await expenses.pay(acct, id, { paid_date: b.expense_date, reference_no: b.reference_no });
    return id;
  };
  const cats = Object.fromEntries((await db.query('SELECT id, code FROM expense_categories')).map((r) => [r.code, r.id]));
  await exp({ expense_date: day(-31), category_id: cats.ELECTRICITY, description: 'NEECO electricity bill — mill (demo)', payee: 'NEECO II Area 1', amount: '68450.75', payment_method: 'BANK_TRANSFER', reference_no: 'NEECO-0931' });
  await exp({ expense_date: day(-26), category_id: cats.FUEL, description: 'Diesel for dryer and generator (demo)', payee: 'Petron Cabanatuan', amount: '12800' });
  await exp({ expense_date: day(-24), category_id: cats.LABOR, description: 'Weekly wages — 8 mill helpers (demo)', payee: 'Mill payroll', amount: '28000' });
  await exp({ expense_date: day(-16), category_id: cats.MAINTENANCE, description: 'Replace rubber rolls, Line 1 (demo)', payee: 'Agri-Mill Parts Center', amount: '15600', payment_method: 'CHECK', reference_no: 'CHK-004498' });
  await exp({ expense_date: day(-9), category_id: cats.TRANSPORT, description: 'Truck rental, deliveries to Valenzuela (demo)', payee: 'JRS Trucking', amount: '4500' });
  await exp({ expense_date: day(-5), category_id: cats.OFFICE, description: 'Receipt booklets and printer ink (demo)', payee: 'National Book Store', amount: '1850' });
  await exp({ expense_date: day(-1), category_id: cats.RENT, description: 'Warehouse rent, this month (demo)', payee: 'Sps. Lim (lessor)', amount: '35000' }, false);

  await notifications.scanAll();
  return { users: u, password, m, p, s, c };
}

module.exports = { loadDemo, ctxOf };
