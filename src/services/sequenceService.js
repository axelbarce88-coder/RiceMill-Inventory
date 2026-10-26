'use strict';

const settings = require('./settingsService');
const { today } = require('../utils/dates');

/**
 * Gap-free, per-year document numbers (e.g. PO-2026-000123). Must be called inside a transaction:
 * the sequence row is locked with SELECT ... FOR UPDATE so concurrent requests never get the same number,
 * and a rolled-back transaction releases its number. Unique constraints on every *_no column are the backstop.
 */
async function next(tx, docType, year = Number(today().slice(0, 4))) {
  await tx.query('INSERT IGNORE INTO document_sequences (doc_type, period_year, next_value) VALUES (?, ?, 1)', [docType, year]);
  const row = await tx.queryOne(
    'SELECT next_value FROM document_sequences WHERE doc_type = ? AND period_year = ? FOR UPDATE',
    [docType, year]
  );
  const value = Number(row.next_value);
  await tx.query('UPDATE document_sequences SET next_value = next_value + 1 WHERE doc_type = ? AND period_year = ?', [docType, year]);
  const prefix = await settings.get(`doc.prefix.${docType}`, docType);
  return `${prefix}-${year}-${String(value).padStart(6, '0')}`;
}

module.exports = { next };
