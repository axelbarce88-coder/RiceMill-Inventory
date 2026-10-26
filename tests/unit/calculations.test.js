'use strict';

const receiving = require('../../src/modules/receiving/receivingCalc');
const production = require('../../src/modules/production/productionCalc');
const units = require('../../src/utils/units');
const { invoiceStatus } = require('../../src/modules/sales/salesStatus');
const { bucketFor } = require('../../src/modules/payments/financeService');
const { D, money, sum } = require('../../src/utils/decimal');

const RULES = { moistureStandard: '14', moistureMethod: 'SHRINK', moistureFactor: '1', impurityAllowance: '1', impurityMethod: 'EXCESS_PERCENT', maxMoisture: '25' };

describe('palay receiving calculation', () => {
  test('net, shrink moisture deduction, impurity allowance, accepted weight and amount', () => {
    const r = receiving.computeLine({ gross_kg: '10050', tare_kg: '50', moisture_pct: '20', impurity_pct: '2.5', rejected_kg: '100', price_per_kg: '21.75' }, RULES);
    // moisture: 10000 x 6 / 86 = 697.674 ; impurity: 10000 x 1.5% = 150 ; accepted = 10000 - 697.674 - 150 - 100
    expect(r).toEqual({ net_kg: '10000.000', moisture_deduction_kg: '697.674', impurity_deduction_kg: '150.000', accepted_kg: '9052.326', amount: '196888.09' });
  });

  test('no deductions at or below the standard', () => {
    const r = receiving.computeLine({ gross_kg: '1000', tare_kg: '0', moisture_pct: '14', impurity_pct: '1', price_per_kg: '20' }, RULES);
    expect(r.accepted_kg).toBe('1000.000');
    expect(r.amount).toBe('20000.00');
  });

  test('configurable methods: excess percent, full percent, none and multiplier', () => {
    const net = D(1000);
    expect(receiving.moistureDeduction(net, '18', { ...RULES, moistureMethod: 'EXCESS_PERCENT' }).toString()).toBe('40');
    expect(receiving.moistureDeduction(net, '18', { ...RULES, moistureMethod: 'EXCESS_PERCENT', moistureFactor: '1.5' }).toString()).toBe('60');
    expect(receiving.moistureDeduction(net, '18', { ...RULES, moistureMethod: 'NONE' }).toString()).toBe('0');
    expect(receiving.impurityDeduction(net, '3', { ...RULES, impurityMethod: 'FULL_PERCENT' }).toString()).toBe('30');
    expect(receiving.impurityDeduction(net, '3', { ...RULES, impurityMethod: 'NONE' }).toString()).toBe('0');
  });

  test('invalid weights are rejected', () => {
    expect(() => receiving.computeLine({ gross_kg: '100', tare_kg: '100', price_per_kg: '1' }, RULES)).toThrow();
    expect(() => receiving.computeLine({ gross_kg: '100', tare_kg: '0', rejected_kg: '101', price_per_kg: '1' }, RULES)).toThrow();
    expect(() => receiving.computeLine({ gross_kg: '100', tare_kg: '0', moisture_pct: '61', price_per_kg: '1' }, RULES)).toThrow();
  });

  test('money is computed in decimal, not floating point', () => {
    const r = receiving.computeLine({ gross_kg: '0.3', tare_kg: '0.1', price_per_kg: '0.1' }, { ...RULES, impurityMethod: 'NONE' });
    expect(r.net_kg).toBe('0.200');
    expect(r.amount).toBe('0.02');
    expect(money(sum(['0.1', '0.2']))).toBe('0.30');
  });
});

describe('milling material balance and yield', () => {
  const outputs = [
    { output_type: 'MAIN', quantity_kg: '6200' }, { output_type: 'BROKEN', quantity_kg: '500' },
    { output_type: 'BY_PRODUCT', quantity_kg: '900' }, { output_type: 'BY_PRODUCT', quantity_kg: '2100' }, { output_type: 'WASTE', quantity_kg: '150' },
  ];

  test('yield = head rice / palay input x 100; recovery includes brokens; unexplained loss is the remainder', () => {
    const b = production.materialBalance({ inputKg: '10000', outputs, tolerancePct: '2' });
    expect(b.yield_pct).toBe('62.000');
    expect(b.milled_recovery_pct).toBe('67.000');
    expect(b.unexplained_loss_kg).toBe('150.000');
    expect(b.unexplained_loss_pct).toBe('1.500');
    expect(b.review_required).toBe(false);
  });

  test('moisture-related difference is separated from unexplained loss', () => {
    const b = production.materialBalance({ inputKg: '10000', outputs, inputMoisture: '16', outputMoisture: '14', tolerancePct: '2' });
    // 10000 x (16 - 14) / (100 - 14) = 232.558
    expect(b.moisture_loss_kg).toBe('232.558');
    expect(b.unexplained_loss_kg).toBe('-82.558');
  });

  test('loss beyond tolerance requires review (both directions)', () => {
    expect(production.materialBalance({ inputKg: '1000', outputs: [{ output_type: 'MAIN', quantity_kg: '600' }], tolerancePct: '2' }).review_required).toBe(true);
    expect(production.materialBalance({ inputKg: '1000', outputs: [{ output_type: 'MAIN', quantity_kg: '1050' }], tolerancePct: '2' }).review_required).toBe(true);
  });

  test('cost allocation: by-products at selling price, the rest to main rice, waste carries no cost', () => {
    const a = production.allocateCost({
      inputCost: '215000', inputKg: '10000', conversionPerKg: '1.5', byproductValuation: 'SELLING_PRICE',
      outputs: [
        { key: 'm', output_type: 'MAIN', quantity_kg: '6200', selling_price: '46' }, { key: 'b', output_type: 'BROKEN', quantity_kg: '500', selling_price: '30' },
        { key: 'r', output_type: 'BY_PRODUCT', quantity_kg: '900', selling_price: '14' }, { key: 'w', output_type: 'WASTE', quantity_kg: '150', selling_price: '0' },
      ],
    });
    expect(a.conversionCost).toBe('15000.00');
    expect(a.totalCost).toBe('230000.00');
    expect(a.byproductCredit).toBe('27600.00');
    expect(a.allocations.m.totalCost).toBe('202400.00');
    expect(a.allocations.w).toBeUndefined();
    const allocated = sum(Object.values(a.allocations).map((x) => x.totalCost));
    expect(money(allocated)).toBe(a.totalCost);
  });

  test('by-product credit is capped at the batch cost', () => {
    const a = production.allocateCost({ inputCost: '100', inputKg: '100', conversionPerKg: '0', byproductValuation: 'SELLING_PRICE',
      outputs: [{ key: 'm', output_type: 'MAIN', quantity_kg: '60', selling_price: '1' }, { key: 'b', output_type: 'BY_PRODUCT', quantity_kg: '30', selling_price: '100' }] });
    expect(a.byproductCredit).toBe('100.00');
    expect(a.allocations.m.totalCost).toBe('0.00');
  });
});

describe('unit conversion', () => {
  const rice = { sku: 'RICE', base_uom_code: 'KG', sack_weight_kg: '25.000' };
  const palay = { sku: 'PALAY', base_uom_code: 'KG', sack_weight_kg: null };
  const sacks = { sku: 'SACK', base_uom_code: 'PCS' };

  test('1 metric ton = 1,000 kg and sacks use the product sack weight', () => {
    expect(units.toBase(rice, 'MT', '2.5')).toBe('2500.000');
    expect(units.toBase(rice, 'SACK', '4')).toBe('100.000');
    expect(units.fromBase(rice, 'SACK', '110')).toBe('4.400');
    expect(units.toBase(rice, 'KG', '12.345')).toBe('12.345');
  });

  test('incorrect conversions are refused', () => {
    const uomError = (fn) => { try { fn(); } catch (e) { return e.fieldErrors.uom; } return null; };
    expect(uomError(() => units.toBase(palay, 'SACK', '1'))).toMatch(/Sack weight is not configured/);
    expect(uomError(() => units.toBase(sacks, 'KG', '1'))).toMatch(/cannot be used/);
    expect(uomError(() => units.toBase(rice, 'LITER', '1'))).toMatch(/cannot be used/);
    expect(units.allowedUnits(palay)).toEqual(['KG', 'MT']);
  });
});

describe('receivable status and aging', () => {
  test('invoice status from paid and credited amounts', () => {
    expect(invoiceStatus('1000.00', '0.00', '0.00')).toBe('OPEN');
    expect(invoiceStatus('1000.00', '400.00', '0.00')).toBe('PARTIALLY_PAID');
    expect(invoiceStatus('1000.00', '600.00', '400.00')).toBe('PAID');
  });

  test('aging buckets by days past due', () => {
    expect(bucketFor('2026-10-26', '2026-10-26')).toBe('current');
    expect(bucketFor('2026-10-25', '2026-10-26')).toBe('d1_30');
    expect(bucketFor('2026-09-26', '2026-10-26')).toBe('d1_30');
    expect(bucketFor('2026-09-25', '2026-10-26')).toBe('d31_60');
    expect(bucketFor('2026-07-28', '2026-10-26')).toBe('d61_90');
    expect(bucketFor('2026-07-27', '2026-10-26')).toBe('d90');
    expect(bucketFor('2026-07-01', '2026-10-26')).toBe('d90');
  });
});
