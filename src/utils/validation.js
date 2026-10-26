'use strict';

/**
 * Zod helpers for HTML form input. Form values arrive as strings; these helpers trim, validate and
 * normalise them. Decimal fields stay strings (never floats). Unknown keys are stripped by z.object,
 * which protects against mass assignment.
 */
const { z } = require('zod');
const { D } = require('./decimal');
const { isValidDate } = require('./dates');
const { ValidationError } = require('./errors');

const blankToUndef = (v) => (typeof v === 'string' && v.trim() === '' ? undefined : typeof v === 'string' ? v.trim() : v);

/** Decimal string with at most `dp` decimals. Options: min, max, gt (exclusive minimum). */
function dec(dp = 2, { min, max, gt, label = 'Value' } = {}) {
  const re = new RegExp(`^\\d{1,13}(\\.\\d{1,${dp}})?$`);
  // Zod runs every refinement even after the format check fails, so range checks skip malformed values.
  const ok = (v) => re.test(v);
  return z.preprocess(
    (v) => (typeof v === 'number' ? String(v) : blankToUndef(v)),
    z
      .string({ error: `${label} is required.` })
      .regex(re, `${label} must be a number with at most ${dp} decimal places.`)
      .refine((v) => !ok(v) || gt === undefined || D(v).gt(gt), `${label} must be greater than ${gt}.`)
      .refine((v) => !ok(v) || min === undefined || D(v).gte(min), `${label} must be at least ${min}.`)
      .refine((v) => !ok(v) || max === undefined || D(v).lte(max), `${label} must not exceed ${max}.`)
  );
}

const optDec = (dp, opts) => z.preprocess(blankToUndef, dec(dp, opts).optional());

const id = (label = 'Selection') =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v === '' ? undefined : v),
    z.number({ error: `${label} is required.` }).int(`${label} is invalid.`).positive(`${label} is required.`)
  );
const optId = (label) => z.preprocess(blankToUndef, id(label).optional());

const int = (label = 'Value', { min = 0, max = 1000000000 } = {}) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v === '' ? undefined : v),
    z.number({ error: `${label} is required.` }).int(`${label} must be a whole number.`).min(min, `${label} must be at least ${min}.`).max(max, `${label} is too large.`)
  );
const optInt = (label, opts) => z.preprocess(blankToUndef, int(label, opts).optional());

const str = (label = 'Field', max = 255, min = 1) =>
  z.preprocess(
    blankToUndef,
    z.string({ error: `${label} is required.` }).min(min, `${label} is required.`).max(max, `${label} must be at most ${max} characters.`)
  );
const optStr = (max = 255, label = 'Field') =>
  z.preprocess(blankToUndef, z.string().max(max, `${label} must be at most ${max} characters.`).optional());

const date = (label = 'Date') =>
  z.preprocess(blankToUndef, z.string({ error: `${label} is required.` }).refine(isValidDate, `${label} must be a valid date.`));
const optDate = (label = 'Date') => z.preprocess(blankToUndef, z.string().refine(isValidDate, `${label} must be a valid date.`).optional());

const email = () =>
  z.preprocess(blankToUndef, z.string().max(150).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid e-mail address.').optional());

const checkbox = () => z.preprocess((v) => v === 'on' || v === '1' || v === 'true' || v === true, z.boolean());

const enumOf = (values, label = 'Value') =>
  z.preprocess(blankToUndef, z.enum(values, { error: `${label} is invalid.` }));

/** Form arrays: qs turns items[0][x]... into arrays, or into objects for large indices. Normalise to an array. */
function toRows(v) {
  if (!v) return [];
  const rows = Array.isArray(v) ? v : typeof v === 'object' ? Object.values(v) : [];
  return rows.filter((r) => r && typeof r === 'object' && Object.values(r).some((x) => typeof x === 'string' && x.trim() !== ''));
}

const rows = (rowSchema, { min = 1, label = 'line' } = {}) =>
  z.preprocess(toRows, z.array(rowSchema).min(min, `Add at least ${min} ${label}${min > 1 ? 's' : ''}.`).max(200, 'Too many lines.'));

function fieldErrors(error) {
  const out = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_form';
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

/** Parses or throws ValidationError with a { field: message } map. */
function parse(schema, data) {
  const r = schema.safeParse(data || {});
  if (!r.success) throw new ValidationError(fieldErrors(r.error));
  return r.data;
}

module.exports = { z, dec, optDec, id, optId, int, optInt, str, optStr, date, optDate, email, checkbox, enumOf, rows, toRows, parse, fieldErrors };
