'use strict';

/** Business rules exercised through the service layer against MySQL (InnoDB transactions and row locks). */
const { resetDatabase, createUser, ctx, setSetting, db } = require('../helpers/db');
const { loadDemo } = require('../../src/database/seeds/demo');
const stock = require('../../src/modules/inventory/stockService');
const inventory = require('../../src/services/inventoryService');
const purchasing = require('../../src/modules/purchasing/purchaseService');
const receiving = require('../../src/modules/receiving/receivingService');
const production = require('../../src/modules/production/productionService');
const sales = require('../../src/modules/sales/salesService');
const payments = require('../../src/modules/payments/paymentService');
const finance = require('../../src/modules/payments/financeService');
const expenses = require('../../src/modules/expenses/expenseService');
const { ALL_PERMISSION_CODES } = require('../../src/config/permissions');
const { D } = require('../../src/utils/decimal');
const { today } = require('../../src/utils/dates');

const ALL = new Set(ALL_PERMISSION_CODES);
let demo;
let mgr;
let clerk;
const T = today();

const onHand = async (productId, warehouseId) => D((await db.queryOne('SELECT COALESCE(SUM(quantity), 0) AS q FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?', [productId, warehouseId])).q);
const count = async (sql, params = []) => Number((await db.queryOne(sql, params)).n);
const settle = (promises) => Promise.allSettled(promises);

beforeAll(async () => {
  await resetDatabase();
  demo = await loadDemo();
  mgr = await createUser('t.manager', 'MANAGER');
  clerk = await createUser('t.clerk', 'INVENTORY_OFFICER');
});
afterAll(() => db.closePool());

const adj = (direction, quantity, extra = {}) => stock.createAdjustment(ctx(clerk), {
  adjustment_date: T, warehouse_id: demo.m.wh.supplies, product_id: demo.p.sacks, direction, uom_code: 'PCS', quantity: String(quantity),
  unit_cost: '10', reason_code: direction === 'IN' ? 'FOUND' : 'DAMAGE', reason: 'Integration test adjustment', ...extra,
});

describe('inventory ledger', () => {
  test('stock-in and stock-out change the balance only through ledger movements', async () => {
    const before = await onHand(demo.p.sacks, demo.m.wh.supplies);
    const moves = await count('SELECT COUNT(*) AS n FROM inventory_movements WHERE product_id = ?', [demo.p.sacks]);
    await adj('IN', 100);
    await adj('OUT', 40);
    expect((await onHand(demo.p.sacks, demo.m.wh.supplies)).toString()).toBe(before.plus(60).toString());
    expect(await count('SELECT COUNT(*) AS n FROM inventory_movements WHERE product_id = ?', [demo.p.sacks])).toBe(moves + 2);
    const [sum] = await db.query('SELECT SUM(quantity) AS q FROM inventory_movements WHERE product_id = ? AND warehouse_id = ?', [demo.p.sacks, demo.m.wh.supplies]);
    expect(D(sum.q).toString()).toBe(before.plus(60).toString());
  });

  test('negative stock is prevented and nothing is written', async () => {
    const before = await onHand(demo.p.sacks, demo.m.wh.supplies);
    const moves = await count('SELECT COUNT(*) AS n FROM inventory_movements');
    await expect(adj('OUT', before.plus(1).toString())).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    expect((await onHand(demo.p.sacks, demo.m.wh.supplies)).toString()).toBe(before.toString());
    expect(await count('SELECT COUNT(*) AS n FROM inventory_movements')).toBe(moves);
  });

  test.each([['0'], ['-5'], ['1.2345'], ['abc'], ['1e3'], ['']])('rejects invalid quantity %p', async (q) => {
    await expect(adj('IN', q)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  test('adjustments require a reason', async () => {
    await expect(adj('IN', 5, { reason: '' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  test('concurrent stock-outs cannot oversell (row locking)', async () => {
    const qty = (await onHand(demo.p.sacks, demo.m.wh.supplies)).mul(0.6).floor().toString();
    const results = await settle([adj('OUT', qty), adj('OUT', qty), adj('OUT', qty)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    results.filter((r) => r.status === 'rejected').forEach((r) => expect(r.reason.code).toBe('INSUFFICIENT_STOCK'));
    expect((await onHand(demo.p.sacks, demo.m.wh.supplies)).gte(0)).toBe(true);
  });

  test('sack and metric-ton quantities convert with the product sack weight and 1 MT = 1,000 kg', async () => {
    const before = await onHand(demo.p.riceRc222, demo.m.wh.rice);
    await stock.createAdjustment(ctx(clerk), { adjustment_date: T, warehouse_id: demo.m.wh.rice, product_id: demo.p.riceRc222, direction: 'IN', uom_code: 'SACK', quantity: '3',
      unit_cost: '40', reason_code: 'FOUND', reason: 'Found 3 sacks during audit' });
    expect((await onHand(demo.p.riceRc222, demo.m.wh.rice)).minus(before).toString()).toBe('150');
    await stock.createAdjustment(ctx(clerk), { adjustment_date: T, warehouse_id: demo.m.wh.rice, product_id: demo.p.riceRc222, direction: 'IN', uom_code: 'MT', quantity: '0.25',
      unit_cost: '40', reason_code: 'FOUND', reason: 'Quarter ton found in bin' });
    expect((await onHand(demo.p.riceRc222, demo.m.wh.rice)).minus(before).toString()).toBe('400');
    // Sacks are not allowed for products without a sack weight.
    await expect(stock.createAdjustment(ctx(clerk), { adjustment_date: T, warehouse_id: demo.m.wh.supplies, product_id: demo.p.sacks, direction: 'IN', uom_code: 'SACK', quantity: '1',
      reason_code: 'FOUND', reason: 'Wrong unit for a piece item' })).rejects.toBeTruthy();
  });

  test('transfers move stock between warehouses atomically', async () => {
    const t0 = await onHand(demo.p.sacks, demo.m.wh.supplies);
    await stock.createTransfer(ctx(clerk), { transfer_date: T, from_warehouse_id: demo.m.wh.supplies, to_warehouse_id: demo.m.wh.rice, items: [{ product_id: demo.p.sacks, uom_code: 'PCS', quantity: '10' }] });
    expect((await onHand(demo.p.sacks, demo.m.wh.supplies)).toString()).toBe(t0.minus(10).toString());
    expect((await onHand(demo.p.sacks, demo.m.wh.rice)).toString()).toBe('10');
  });
});

describe('palay purchasing and receiving', () => {
  let poId;
  let grId;
  test('PO workflow requires approval by someone other than the preparer', async () => {
    const officer = await createUser('t.buyer', 'PURCHASING_OFFICER');
    poId = await purchasing.create(ctx(officer), { supplier_id: demo.s.coop, warehouse_id: demo.m.wh.palay, order_date: T, items: [{ product_id: demo.p.palayRc222, quantity_kg: '10000', price_per_kg: '22' }] });
    expect(await purchasing.submit(ctx(officer), poId)).toBe('PENDING_APPROVAL');
    await expect(purchasing.decide(ctx(officer), poId, true)).rejects.toMatchObject({ status: 403 });
    await expect(purchasing.decide(ctx(mgr), poId, false, '')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await purchasing.decide(ctx(mgr), poId, true, 'ok');
    expect((await purchasing.get(poId)).status).toBe('APPROVED');
  });

  test('receiving computes deductions, and confirmation posts a lot, a ledger movement and a payable exactly once', async () => {
    const po = await purchasing.get(poId);
    grId = await receiving.saveDraft(ctx(clerk), { purchase_order_id: poId, supplier_id: demo.s.coop, warehouse_id: demo.m.wh.palay, receipt_date: T,
      items: [{ purchase_order_item_id: po.items[0].id, product_id: demo.p.palayRc222, sacks: '100', gross_kg: '5020', tare_kg: '20', moisture_pct: '18', impurity_pct: '1',
        rejected_kg: '0', price_per_kg: '22', inspection_result: 'PASSED' }] });
    const before = await onHand(demo.p.palayRc222, demo.m.wh.palay);
    expect(await count('SELECT COUNT(*) AS n FROM inventory_movements WHERE reference_type = ? AND reference_id = ?', ['RECEIPT', grId])).toBe(0);
    await receiving.confirm(ctx(clerk), grId);
    const item = await db.queryOne('SELECT * FROM goods_receipt_items WHERE goods_receipt_id = ?', [grId]);
    // SHRINK method, 14% standard: 5000 x (18 - 14) / (100 - 14) = 232.558 kg; impurity 1% is within the 1% allowance.
    expect(item.net_kg).toBe('5000.000');
    expect(item.moisture_deduction_kg).toBe('232.558');
    expect(item.impurity_deduction_kg).toBe('0.000');
    expect(item.accepted_kg).toBe('4767.442');
    expect((await onHand(demo.p.palayRc222, demo.m.wh.palay)).minus(before).toString()).toBe('4767.442');
    const bill = await db.queryOne('SELECT * FROM supplier_bills WHERE goods_receipt_id = ?', [grId]);
    expect(bill.amount).toBe(item.amount);
    expect((await purchasing.get(poId)).status).toBe('PARTIALLY_RECEIVED');
    await expect(receiving.confirm(ctx(clerk), grId)).rejects.toMatchObject({ status: 409 });
    const both = await settle([receiving.confirm(ctx(clerk), grId), receiving.confirm(ctx(clerk), grId)]);
    expect(both.every((r) => r.status === 'rejected')).toBe(true);
    expect(await count('SELECT COUNT(*) AS n FROM supplier_bills WHERE goods_receipt_id = ?', [grId])).toBe(1);
  });

  test('lines needing inspection cannot be confirmed without a result', async () => {
    const id = await receiving.saveDraft(ctx(clerk), { supplier_id: demo.s.farmer1, warehouse_id: demo.m.wh.palay, receipt_date: T,
      items: [{ product_id: demo.p.palayRc160, gross_kg: '1000', tare_kg: '0', moisture_pct: '14', price_per_kg: '23' }] });
    await expect(receiving.confirm(ctx(clerk), id)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('production (milling)', () => {
  async function inspectedBatch(kg, lot) {
    const op = ctx(mgr);
    const id = await production.schedule(op, { production_date: T, shift: 'AFTERNOON', input_warehouse_id: demo.m.wh.palay, output_warehouse_id: demo.m.wh.rice, input_moisture_pct: '14',
      inputs: [{ inventory_batch_id: lot, quantity_kg: String(kg) }] });
    await production.start(op, id);
    await production.saveOutputs(op, id, { output_moisture_pct: '14', outputs: [
      { output_type: 'MAIN', product_id: demo.p.riceRc222, quantity_kg: String(kg * 0.6) },
      { output_type: 'BROKEN', product_id: demo.p.broken, quantity_kg: String(kg * 0.05) },
      { output_type: 'BY_PRODUCT', product_id: demo.p.bran, quantity_kg: String(kg * 0.1) },
      { output_type: 'BY_PRODUCT', product_id: demo.p.husk, quantity_kg: String(kg * 0.23) },
      { output_type: 'WASTE', quantity_kg: String(kg * 0.01) },
    ] });
    await production.submitForInspection(op, id);
    await production.addQualityCheck(op, id, { result: 'PASSED' });
    return id;
  }
  const palayLot = async () => (await db.queryOne(
    'SELECT b.batch_id, b.quantity FROM inventory_balances b WHERE b.product_id = ? AND b.warehouse_id = ? AND b.quantity > 0 ORDER BY b.quantity DESC LIMIT 1', [demo.p.palayRc222, demo.m.wh.palay]));

  test('completion consumes palay and adds rice and by-products in one transaction, with yield', async () => {
    const lot = await palayLot();
    const id = await inspectedBatch(1000, lot.batch_id);
    const rice0 = await onHand(demo.p.riceRc222, demo.m.wh.rice);
    const palay0 = await onHand(demo.p.palayRc222, demo.m.wh.palay);
    await production.complete(ctx(mgr), id);
    const b = await production.get(id);
    expect(b.status).toBe('COMPLETED');
    expect(b.yield_pct).toBe('60.000');
    expect(b.milled_recovery_pct).toBe('65.000');
    expect(b.unexplained_loss_kg).toBe('10.000');
    expect((await onHand(demo.p.palayRc222, demo.m.wh.palay)).toString()).toBe(palay0.minus(1000).toString());
    expect((await onHand(demo.p.riceRc222, demo.m.wh.rice)).minus(rice0).toString()).toBe('600');
    const outCost = D((await db.queryOne('SELECT SUM(total_cost) AS c FROM production_outputs WHERE production_batch_id = ?', [id])).c);
    expect(outCost.minus(b.total_cost).abs().lte(0.05)).toBe(true);
  });

  test('a batch cannot be completed twice, even concurrently', async () => {
    const lot = await palayLot();
    const id = await inspectedBatch(500, lot.batch_id);
    const results = await settle([production.complete(ctx(mgr), id), production.complete(ctx(mgr), id), production.complete(ctx(mgr), id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await count("SELECT COUNT(*) AS n FROM inventory_movements WHERE reference_type = 'PRODUCTION' AND reference_id = ? AND movement_type = 'PRODUCTION_OUT'", [id])).toBe(1);
    await expect(production.complete(ctx(mgr), id)).rejects.toMatchObject({ status: 409 });
  });

  test('a failure during completion rolls everything back (partial production failure)', async () => {
    const lot = await palayLot();
    const id = await inspectedBatch(800, lot.batch_id);
    // Drain the lot after scheduling so completion fails on the palay consumption step.
    const left = D((await db.queryOne('SELECT quantity FROM inventory_balances WHERE batch_id = ? AND warehouse_id = ?', [lot.batch_id, demo.m.wh.palay])).quantity);
    await stock.createAdjustment(ctx(clerk), { adjustment_date: T, warehouse_id: demo.m.wh.palay, product_id: demo.p.palayRc222, batch_id: lot.batch_id, direction: 'OUT', uom_code: 'KG',
      quantity: left.minus(100).toFixed(3), reason_code: 'SPOILAGE', reason: 'Wet palay spoiled (test)' });
    const moves = await count('SELECT COUNT(*) AS n FROM inventory_movements');
    const lots = await count('SELECT COUNT(*) AS n FROM inventory_batches');
    await expect(production.complete(ctx(mgr), id)).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    expect(await count('SELECT COUNT(*) AS n FROM inventory_movements')).toBe(moves);
    expect(await count('SELECT COUNT(*) AS n FROM inventory_batches')).toBe(lots);
    expect((await production.get(id)).status).toBe('QUALITY_INSPECTION');
  });

  test('batches beyond the loss tolerance need a manager review before completion', async () => {
    const lot = await palayLot();
    const op = ctx(mgr);
    const id = await production.schedule(op, { production_date: T, shift: 'NIGHT', input_warehouse_id: demo.m.wh.palay, output_warehouse_id: demo.m.wh.rice,
      inputs: [{ inventory_batch_id: lot.batch_id, quantity_kg: '50' }] });
    await production.start(op, id);
    await production.saveOutputs(op, id, { outputs: [{ output_type: 'MAIN', product_id: demo.p.riceRc222, quantity_kg: '25' }] });
    await production.submitForInspection(op, id);
    await production.addQualityCheck(op, id, { result: 'PASSED' });
    await expect(production.complete(op, id)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await production.review(op, id, 'Spillage during test run explained.');
    await production.complete(op, id);
    expect(await count("SELECT COUNT(*) AS n FROM notifications WHERE type = 'PRODUCTION_LOSS' AND dedupe_key = ?", [`production_loss:${id}`])).toBe(1);
  });
});

describe('sales, deliveries, returns and payments', () => {
  const order = (qty, customer = demo.c.wholesale, type = 'CREDIT') => sales.create(ctx(mgr), ALL, {
    customer_id: customer, warehouse_id: demo.m.wh.rice, order_date: T, sale_type: type, items: [{ product_id: demo.p.riceDino, uom_code: 'KG', quantity: String(qty), unit_price: '62' }],
  }).then((r) => r.id);

  test('concurrent confirmations cannot sell the same stock twice', async () => {
    const free = await inventory.available(db, demo.p.riceDino, demo.m.wh.rice, 0);
    const q = free.mul(0.7).floor();
    const a = await order(q);
    const b = await order(q);
    const results = await settle([sales.confirm(ctx(mgr), a), sales.confirm(ctx(mgr), b)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected').reason.code).toBe('INSUFFICIENT_STOCK');
    const loser = results[0].status === 'rejected' ? a : b;
    expect((await sales.get(loser)).status).toBe('DRAFT');
    await sales.cancel(ctx(mgr), results[0].status === 'fulfilled' ? a : b, 'Release reservation for later tests');
  });

  test('partial delivery deducts only what was dispatched; partial and over-payments update AR and credit', async () => {
    const id = await order(100);
    await sales.confirm(ctx(mgr), id);
    const so = await sales.get(id);
    const stock0 = await onHand(demo.p.riceDino, demo.m.wh.rice);
    await sales.deliver(ctx(mgr), id, { delivery_date: T, [`qty_${so.items[0].id}`]: '40' });
    expect((await sales.get(id)).status).toBe('PARTIALLY_DELIVERED');
    expect(stock0.minus(await onHand(demo.p.riceDino, demo.m.wh.rice)).toString()).toBe('40');

    const inv = await db.queryOne('SELECT * FROM invoices WHERE sales_order_id = ?', [id]);
    expect(inv.total_amount).toBe('6200.00');
    await payments.receive(ctx(mgr), { customer_id: demo.c.wholesale, payment_date: T, method: 'CASH', amount: '2000', [`alloc_${inv.id}`]: '2000' });
    let after = await db.queryOne('SELECT * FROM invoices WHERE id = ?', [inv.id]);
    expect(after.status).toBe('PARTIALLY_PAID');
    expect(after.amount_paid).toBe('2000.00');
    const credit0 = D((await db.queryOne('SELECT credit_balance FROM customers WHERE id = ?', [demo.c.wholesale])).credit_balance);
    await payments.receive(ctx(mgr), { customer_id: demo.c.wholesale, payment_date: T, method: 'CASH', amount: '5000', [`alloc_${inv.id}`]: '4200' });
    after = await db.queryOne('SELECT * FROM invoices WHERE id = ?', [inv.id]);
    expect(after.status).toBe('PAID');
    const credit1 = D((await db.queryOne('SELECT credit_balance FROM customers WHERE id = ?', [demo.c.wholesale])).credit_balance);
    expect(credit1.minus(credit0).toString()).toBe('800');
  });

  test('a cash sale (create, confirm, deliver, pay) is fully settled', async () => {
    const id = await order(25, demo.c.walkin, 'CASH');
    await sales.confirm(ctx(mgr), id);
    await sales.deliver(ctx(mgr), id, { delivery_date: T, deliver_all: '1' });
    await payments.receive(ctx(mgr), { customer_id: demo.c.walkin, payment_date: T, method: 'CASH', amount: '1550' });
    expect((await sales.get(id)).status).toBe('COMPLETED');
  });

  test('returns add stock back, issue a credit and never alter the original sale', async () => {
    const id = await order(50);
    await sales.confirm(ctx(mgr), id);
    await sales.deliver(ctx(mgr), id, { delivery_date: T, deliver_all: '1' });
    const so = await sales.get(id);
    const stock0 = await onHand(demo.p.riceDino, demo.m.wh.rice);
    await expect(sales.createReturn(ctx(mgr), id, { return_date: T, reason: 'Too much', [`ret_${so.items[0].id}`]: '60' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const r = await sales.createReturn(ctx(mgr), id, { return_date: T, reason: 'Wet sacks on arrival', [`ret_${so.items[0].id}`]: '10' });
    expect((await onHand(demo.p.riceDino, demo.m.wh.rice)).minus(stock0).toString()).toBe('10');
    const ret = await db.queryOne('SELECT * FROM sales_returns WHERE id = ?', [r.id]);
    expect(ret.credit_amount).toBe('620.00');
    const inv = await db.queryOne('SELECT * FROM invoices WHERE sales_order_id = ?', [id]);
    expect(inv.amount_credited).toBe('620.00');
    const line = await db.queryOne('SELECT * FROM sales_order_items WHERE id = ?', [so.items[0].id]);
    expect(line.quantity).toBe('50.000');
    expect(line.qty_returned_base).toBe('10.000');
    expect(await count("SELECT COUNT(*) AS n FROM inventory_movements WHERE movement_type = 'RETURN_IN' AND reference_id = ?", [r.id])).toBe(1);
  });

  test('payments are idempotent per form key and reject duplicate external references', async () => {
    const key = 'test-idem-key-0001';
    const body = { customer_id: demo.c.store, payment_date: T, method: 'BANK_TRANSFER', reference_no: 'BPI-TEST-1', amount: '100', _idem: key };
    const first = await payments.receive(ctx(mgr), body);
    const again = await payments.receive(ctx(mgr), body);
    expect(again.duplicate).toBe(true);
    expect(await count('SELECT COUNT(*) AS n FROM payments WHERE idempotency_key = ?', [key])).toBe(1);
    await expect(payments.receive(ctx(mgr), { ...body, _idem: 'test-idem-key-0002' })).rejects.toBeTruthy();
    await payments.voidPayment(ctx(mgr), first.id, 'Entered against the wrong customer');
    // Once voided, the reference may be used again.
    await payments.receive(ctx(mgr), { ...body, _idem: 'test-idem-key-0003' });
  });

  test('a reference number is required for non-cash methods', async () => {
    await expect(payments.receive(ctx(mgr), { customer_id: demo.c.store, payment_date: T, method: 'GCASH', amount: '10' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('payables, receivables and expenses', () => {
  test('supplier payments allocate oldest-first and aging buckets add up', async () => {
    const open = await finance.payables(T, demo.s.trader);
    const total = D(open.totals.total);
    expect(total.gt(0)).toBe(true);
    await payments.disburse(ctx(mgr), { supplier_id: demo.s.trader, payment_date: T, method: 'CASH', amount: '1000' });
    const after = await finance.payables(T, demo.s.trader);
    expect(total.minus(after.totals.total).toString()).toBe('1000');
    const sumBuckets = finance.BUCKETS.reduce((a, [k]) => a.plus(after.totals[k]), D(0));
    expect(sumBuckets.toString()).toBe(D(after.totals.total).toString());
    const ar = await finance.receivables(T);
    expect(ar.rows.every((r) => D(r.balance).gt(0))).toBe(true);
  });

  test('expense approval: threshold, no self-approval, reason to reject, payment on approval', async () => {
    await setSetting('approval.expense_threshold', '5000');
    const acct = await createUser('t.accountant', 'ACCOUNTANT');
    const base = { expense_date: T, category_id: (await db.queryOne("SELECT id FROM expense_categories WHERE code = 'FUEL'")).id, description: 'Diesel for genset', payee: 'Shell', payment_method: 'CASH' };
    const small = await expenses.create(ctx(acct), { ...base, amount: '1200' });
    expect(await expenses.submit(ctx(acct), small)).toBe('APPROVED');
    const big = await expenses.create(ctx(acct), { ...base, amount: '9000' });
    expect(await expenses.submit(ctx(acct), big)).toBe('PENDING_APPROVAL');
    await expect(expenses.decide(ctx(acct), big, true)).rejects.toMatchObject({ status: 403 });
    await expect(expenses.decide(ctx(mgr), big, false, '')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expenses.decide(ctx(mgr), big, true, 'Approved');
    await expect(expenses.pay(ctx(acct), small, { paid_date: T })).resolves.toBeTruthy();
    await expenses.pay(ctx(acct), big, { paid_date: T });
    await expect(expenses.pay(ctx(acct), big, { paid_date: T })).rejects.toMatchObject({ status: 409 });
    const e = await expenses.get(big);
    expect(e.status).toBe('PAID');
    expect(e.approvals.map((a) => a.decision)).toEqual(['SUBMITTED', 'APPROVED']);
    expect(await count("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'expense.approved' AND entity_id = ? AND approved_by = ?", [String(big), mgr.id])).toBe(1);
  });
});

describe('audit trail and transaction integrity', () => {
  test('key business actions are audited with user and entity', async () => {
    for (const action of ['po.approved', 'receipt.confirmed', 'production.completed', 'sales_order.confirmed', 'sales_return.posted', 'inventory.adjusted', 'payment.voided']) {
      const n = await count('SELECT COUNT(*) AS n FROM audit_logs WHERE action = ? AND user_id IS NOT NULL', [action]);
      expect([action, n > 0]).toEqual([action, true]);
    }
  });

  test('the application database user cannot modify or delete audit entries', async () => {
    await expect(db.query('UPDATE audit_logs SET action = ? WHERE id = 1', ['tampered'])).rejects.toBeTruthy();
    await expect(db.query('DELETE FROM audit_logs WHERE id = 1')).rejects.toBeTruthy();
    expect((await db.queryOne('SELECT action FROM audit_logs WHERE id = 1')).action).not.toBe('tampered');
  });

  test('an error inside a transaction rolls back every statement', async () => {
    const before = await count('SELECT COUNT(*) AS n FROM warehouses');
    await expect(db.withTransaction(async (tx) => {
      await tx.query("INSERT INTO warehouses (code, name) VALUES ('TX-TEST', 'Rollback test')");
      await tx.query("INSERT INTO warehouses (code, name) VALUES ('TX-TEST', 'Duplicate code')");
    })).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
    expect(await count('SELECT COUNT(*) AS n FROM warehouses')).toBe(before);
  });

  test('document numbers are unique', async () => {
    const po = await db.queryOne('SELECT po_no, supplier_id, warehouse_id, created_by FROM purchase_orders LIMIT 1');
    await expect(db.query('INSERT INTO purchase_orders (po_no, supplier_id, warehouse_id, order_date, created_by) VALUES (?, ?, ?, ?, ?)',
      [po.po_no, po.supplier_id, po.warehouse_id, T, po.created_by])).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
  });
});
