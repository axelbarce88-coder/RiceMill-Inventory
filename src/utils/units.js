'use strict';

const { D, qty } = require('./decimal');
const { ValidationError } = require('./errors');

/**
 * Explicit unit conversion rules (base unit = kg for weight products, pcs for count products):
 *   KG   -> 1 kg
 *   MT   -> 1,000 kg (fixed)
 *   SACK -> product.sack_weight_kg (each product defines its own sack weight; no global assumption)
 *   PCS  -> 1 pc (count products only)
 *   any other unit -> product_uom_conversions.factor_to_base for that product
 */
const KG_PER_MT = '1000';

function factorFor(product, uomCode, extraConversions = []) {
  const base = product.base_uom_code;
  const code = String(uomCode || '').toUpperCase();
  if (code === base) return D(1);
  if (base === 'KG') {
    if (code === 'MT') return D(KG_PER_MT);
    if (code === 'SACK') {
      if (!product.sack_weight_kg || D(product.sack_weight_kg).lte(0)) {
        throw new ValidationError({ uom: `Sack weight is not configured for ${product.sku}.` });
      }
      return D(product.sack_weight_kg);
    }
  }
  const custom = extraConversions.find((c) => c.uom_code === code);
  if (custom) return D(custom.factor_to_base);
  throw new ValidationError({ uom: `Unit ${code || '(blank)'} cannot be used for ${product.sku} (base unit ${base}).` });
}

/** Converts a quantity in `uomCode` to the product's base unit, as a 3-dp string. */
function toBase(product, uomCode, quantity, extraConversions) {
  return qty(D(quantity).times(factorFor(product, uomCode, extraConversions)));
}

/** Converts a base-unit quantity to `uomCode`. */
function fromBase(product, uomCode, baseQuantity, extraConversions) {
  return qty(D(baseQuantity).div(factorFor(product, uomCode, extraConversions)));
}

function allowedUnits(product) {
  if (product.base_uom_code === 'KG') return product.sack_weight_kg ? ['KG', 'SACK', 'MT'] : ['KG', 'MT'];
  return [product.base_uom_code];
}

module.exports = { toBase, fromBase, factorFor, allowedUnits, KG_PER_MT };
