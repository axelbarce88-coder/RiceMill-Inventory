'use strict';

/**
 * Milling material balance and yield (pure decimal functions).
 *
 *   Yield % (head / whole milled rice)   = MAIN rice output / palay input x 100
 *   Milled rice recovery %               = (MAIN + BROKEN rice) / palay input x 100
 *   Moisture (drying) loss               = input x (input MC - output MC) / (100 - output MC)   when both MCs are recorded and input MC > output MC
 *   Unexplained loss                     = input - MAIN - BROKEN - BY_PRODUCT - WASTE - moisture loss
 *   Unexplained loss %                   = unexplained / input x 100
 *   Manager review is required when |unexplained loss %| exceeds production.loss_tolerance_pct.
 *
 * Costing (assigned at completion):
 *   batch cost       = cost of palay consumed (weighted average) + input kg x production.conversion_cost_per_kg
 *   by-product value = BROKEN and BY_PRODUCT outputs x their selling price (when valuation = SELLING_PRICE), capped at batch cost
 *   MAIN outputs share (batch cost - by-product value) in proportion to weight. WASTE carries no cost.
 *   If there is no MAIN output, the whole batch cost is shared by weight across the remaining outputs.
 */
const { D, qty, pct, money, rate, sum } = require('../../utils/decimal');

function materialBalance({ inputKg, outputs, inputMoisture, outputMoisture, tolerancePct }) {
  const input = D(inputKg);
  const by = (type) => sum(outputs.filter((o) => o.output_type === type).map((o) => o.quantity_kg));
  const main = by('MAIN');
  const broken = by('BROKEN');
  const byp = by('BY_PRODUCT');
  const waste = by('WASTE');
  let moistureLoss = D(0);
  if (inputMoisture !== null && inputMoisture !== undefined && inputMoisture !== '' && outputMoisture !== null && outputMoisture !== undefined && outputMoisture !== '') {
    const mi = D(inputMoisture);
    const mo = D(outputMoisture);
    if (mi.gt(mo) && mo.lt(100)) moistureLoss = input.times(mi.minus(mo)).div(D(100).minus(mo));
  }
  moistureLoss = D(qty(moistureLoss));
  const unexplained = input.minus(main).minus(broken).minus(byp).minus(waste).minus(moistureLoss);
  const ratio = (x) => (input.gt(0) ? x.div(input).times(100) : D(0));
  const unexplainedPct = ratio(unexplained);
  return {
    input_kg: qty(input),
    main_kg: qty(main),
    broken_kg: qty(broken),
    byproduct_kg: qty(byp.plus(broken)),
    waste_kg: qty(waste),
    moisture_loss_kg: qty(moistureLoss),
    unexplained_loss_kg: qty(unexplained),
    unexplained_loss_pct: pct(unexplainedPct),
    yield_pct: pct(ratio(main)),
    milled_recovery_pct: pct(ratio(main.plus(broken))),
    review_required: unexplainedPct.abs().gt(D(tolerancePct || 0)),
  };
}

/**
 * @param outputs [{ key, output_type, quantity_kg, selling_price }]
 * @returns { conversionCost, totalCost, byproductCredit, allocations: { key: { unitCost, totalCost } } }
 */
function allocateCost({ inputCost, inputKg, conversionPerKg, outputs, byproductValuation }) {
  const conversion = D(inputKg).times(conversionPerKg || 0);
  const total = D(inputCost).plus(conversion);
  const costed = outputs.filter((o) => o.output_type !== 'WASTE');
  const mains = costed.filter((o) => o.output_type === 'MAIN');
  const others = costed.filter((o) => o.output_type !== 'MAIN');
  const allocations = {};
  let credit = D(0);

  if (mains.length) {
    if (byproductValuation === 'SELLING_PRICE') {
      for (const o of others) credit = credit.plus(D(o.quantity_kg).times(o.selling_price || 0));
      if (credit.gt(total)) credit = total;
    }
    // Spread the (possibly capped) credit across by-products proportionally to their market value.
    const marketTotal = sum(others.map((o) => D(o.quantity_kg).times(o.selling_price || 0)));
    for (const o of others) {
      const share = marketTotal.gt(0) ? credit.times(D(o.quantity_kg).times(o.selling_price || 0)).div(marketTotal) : D(0);
      allocations[o.key] = { totalCost: money(share), unitCost: rate(D(o.quantity_kg).gt(0) ? share.div(o.quantity_kg) : 0) };
    }
    const remaining = total.minus(credit);
    const mainKg = sum(mains.map((o) => o.quantity_kg));
    for (const o of mains) {
      const share = mainKg.gt(0) ? remaining.times(o.quantity_kg).div(mainKg) : D(0);
      allocations[o.key] = { totalCost: money(share), unitCost: rate(share.div(o.quantity_kg)) };
    }
  } else {
    const kg = sum(others.map((o) => o.quantity_kg));
    for (const o of others) {
      const share = kg.gt(0) ? total.times(o.quantity_kg).div(kg) : D(0);
      allocations[o.key] = { totalCost: money(share), unitCost: rate(share.div(o.quantity_kg)) };
    }
  }
  return { conversionCost: money(conversion), totalCost: money(total), byproductCredit: money(credit), allocations };
}

module.exports = { materialBalance, allocateCost };
