'use strict';

/**
 * Palay receiving weight and price calculation. Pure functions over decimal strings so they can be unit tested.
 *
 *   net weight         = gross - tare
 *   moisture deduction = depends on receiving.moisture_method (applies only when moisture > standard):
 *        NONE            0
 *        EXCESS_PERCENT  net x (moisture - standard) / 100
 *        SHRINK          net x (moisture - standard) / (100 - standard)     (dry-matter equivalent)
 *      x receiving.moisture_factor
 *   impurity deduction = depends on receiving.impurity_method:
 *        NONE            0
 *        EXCESS_PERCENT  net x max(0, impurity - allowance) / 100
 *        FULL_PERCENT    net x impurity / 100
 *   accepted weight    = net - moisture deduction - impurity deduction - rejected
 *   amount             = accepted x price per kg   (rounded to centavos)
 */
const { D, qty, money } = require('../../utils/decimal');
const { ValidationError } = require('../../utils/errors');
const settings = require('../../services/settingsService');

async function currentRules() {
  return {
    moistureStandard: await settings.getNumber('receiving.moisture_standard_pct', '14'),
    moistureMethod: await settings.get('receiving.moisture_method', 'SHRINK'),
    moistureFactor: await settings.getNumber('receiving.moisture_factor', '1'),
    impurityAllowance: await settings.getNumber('receiving.impurity_allowance_pct', '1'),
    impurityMethod: await settings.get('receiving.impurity_method', 'EXCESS_PERCENT'),
    maxMoisture: await settings.getNumber('receiving.max_moisture_pct', '25'),
  };
}

function moistureDeduction(net, moisture, rules) {
  const m = D(moisture || 0);
  const std = D(rules.moistureStandard);
  if (m.lte(std)) return D(0);
  let d;
  if (rules.moistureMethod === 'EXCESS_PERCENT') d = net.times(m.minus(std)).div(100);
  else if (rules.moistureMethod === 'SHRINK') d = net.times(m.minus(std)).div(D(100).minus(std));
  else return D(0);
  return d.times(rules.moistureFactor || 1);
}

function impurityDeduction(net, impurity, rules) {
  const i = D(impurity || 0);
  if (rules.impurityMethod === 'EXCESS_PERCENT') {
    const excess = i.minus(rules.impurityAllowance);
    return excess.gt(0) ? net.times(excess).div(100) : D(0);
  }
  if (rules.impurityMethod === 'FULL_PERCENT') return net.times(i).div(100);
  return D(0);
}

/** @returns {{net_kg, moisture_deduction_kg, impurity_deduction_kg, accepted_kg, amount}} decimal strings */
function computeLine(line, rules, index = 0) {
  const gross = D(line.gross_kg);
  const tare = D(line.tare_kg || 0);
  const net = gross.minus(tare);
  const errs = {};
  if (net.lte(0)) errs[`items.${index}.tare_kg`] = 'Tare weight must be less than gross weight.';
  const m = D(line.moisture_pct || 0);
  const im = D(line.impurity_pct || 0);
  if (m.gt(60)) errs[`items.${index}.moisture_pct`] = 'Moisture must be 60% or less.';
  if (im.gt(100)) errs[`items.${index}.impurity_pct`] = 'Impurity must be 100% or less.';
  if (Object.keys(errs).length) throw new ValidationError(errs);

  const md = D(qty(moistureDeduction(net, m, rules)));
  const id = D(qty(impurityDeduction(net, im, rules)));
  const rejected = D(line.rejected_kg || 0);
  const accepted = net.minus(md).minus(id).minus(rejected);
  if (accepted.lt(0)) throw new ValidationError({ [`items.${index}.rejected_kg`]: 'Rejected weight exceeds the net weight after deductions.' });
  return {
    net_kg: qty(net),
    moisture_deduction_kg: qty(md),
    impurity_deduction_kg: qty(id),
    accepted_kg: qty(accepted),
    amount: money(accepted.times(line.price_per_kg || 0)),
  };
}

module.exports = { currentRules, computeLine, moistureDeduction, impurityDeduction };
