'use strict';

const db = require('../database/pool');
const { D } = require('../utils/decimal');
const { ValidationError } = require('../utils/errors');

let cache = null;
let loadedAt = 0;
const TTL_MS = 30000;

async function loadAll() {
  if (cache && Date.now() - loadedAt < TTL_MS) return cache;
  const rows = await db.query('SELECT * FROM system_settings ORDER BY category, sort_order');
  cache = new Map(rows.map((r) => [r.setting_key, r]));
  loadedAt = Date.now();
  return cache;
}

function invalidate() {
  cache = null;
}

function coerce(row) {
  if (!row) return undefined;
  const v = row.setting_value;
  if (row.value_type === 'boolean') return v === 'true';
  return v ?? '';
}

async function get(key, fallback) {
  const all = await loadAll();
  const row = all.get(key);
  return row ? coerce(row) : fallback;
}

/** Numeric settings are returned as decimal strings, never floats. */
async function getNumber(key, fallback = '0') {
  const v = await get(key, fallback);
  return v === '' || v === undefined ? fallback : String(v);
}

async function getMany(keys) {
  const out = {};
  for (const k of keys) out[k] = await get(k);
  return out;
}

async function listByCategory() {
  const all = await loadAll();
  const groups = {};
  for (const row of all.values()) (groups[row.category] ||= []).push(row);
  return groups;
}

function validateValue(row, raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  switch (row.value_type) {
    case 'boolean':
      return raw === 'on' || raw === 'true' || raw === '1' ? 'true' : 'false';
    case 'number': {
      if (!/^\d{1,12}(\.\d{1,4})?$/.test(value)) throw new ValidationError({ [row.setting_key]: `${row.label} must be a non-negative number.` });
      if (row.min_value !== null && D(value).lt(row.min_value)) throw new ValidationError({ [row.setting_key]: `${row.label} must be at least ${D(row.min_value)}.` });
      if (row.max_value !== null && D(value).gt(row.max_value)) throw new ValidationError({ [row.setting_key]: `${row.label} must be at most ${D(row.max_value)}.` });
      return value;
    }
    case 'enum': {
      const options = (row.options || '').split(',');
      if (!options.includes(value)) throw new ValidationError({ [row.setting_key]: `${row.label} must be one of ${options.join(', ')}.` });
      return value;
    }
    case 'text':
      if (value.length > 2000) throw new ValidationError({ [row.setting_key]: `${row.label} is too long.` });
      return value;
    default: {
      if (value.length > 255) throw new ValidationError({ [row.setting_key]: `${row.label} is too long.` });
      if (row.setting_key === 'locale.timezone') {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: value });
        } catch (_) {
          throw new ValidationError({ [row.setting_key]: 'Unknown timezone (use an IANA name such as Asia/Manila).' });
        }
      }
      if (row.setting_key.startsWith('doc.prefix.') && !/^[A-Z0-9-]{1,8}$/.test(value)) {
        throw new ValidationError({ [row.setting_key]: 'Prefixes may contain only A-Z, 0-9 and dashes (max 8).' });
      }
      return value;
    }
  }
}

/**
 * Validates and saves changed settings within the given transaction. Returns [{key, before, after}].
 * Only keys that already exist can be updated (no arbitrary key creation).
 */
async function update(tx, values, userId, { category } = {}) {
  const rows = await tx.query('SELECT * FROM system_settings' + (category ? ' WHERE category = ?' : ''), category ? [category] : []);
  const changes = [];
  const errors = {};
  for (const row of rows) {
    if (row.setting_key === 'company.logo') continue;
    if (row.value_type !== 'boolean' && !(row.setting_key in values)) continue;
    let next;
    try {
      next = validateValue(row, values[row.setting_key]);
    } catch (e) {
      Object.assign(errors, e.fieldErrors);
      continue;
    }
    if (next !== (row.setting_value ?? '')) changes.push({ key: row.setting_key, before: row.setting_value, after: next });
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  for (const c of changes) {
    await tx.query('UPDATE system_settings SET setting_value = ?, updated_by = ? WHERE setting_key = ?', [c.after, userId, c.key]);
  }
  invalidate();
  return changes;
}

async function setRaw(tx, key, value, userId) {
  await tx.query('UPDATE system_settings SET setting_value = ?, updated_by = ? WHERE setting_key = ?', [value, userId, key]);
  invalidate();
}

module.exports = { get, getNumber, getMany, listByCategory, update, setRaw, invalidate, validateValue };
