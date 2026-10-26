'use strict';

/**
 * Decimal helpers. All money, weight and percentage arithmetic goes through decimal.js; values are
 * persisted as fixed-scale strings matching the MySQL DECIMAL column scale.
 */
const Decimal = require('decimal.js');

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

const D = (v) => new Decimal(v === null || v === undefined || v === '' ? 0 : v);

const money = (v) => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const qty = (v) => D(v).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3);
const rate = (v, dp = 6) => D(v).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toFixed(dp);
const pct = (v) => D(v).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3);

const sum = (values) => values.reduce((acc, v) => acc.plus(D(v)), D(0));

/** Strict decimal string check: optional sign, digits, optional fraction with at most `dp` places. */
function isDecimalString(v, dp = 3) {
  return typeof v === 'string' && new RegExp(`^-?\\d{1,13}(\\.\\d{1,${dp}})?$`).test(v.trim());
}

module.exports = { Decimal, D, money, qty, rate, pct, sum, isDecimalString };
