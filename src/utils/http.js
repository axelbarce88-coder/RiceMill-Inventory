'use strict';

const { AppError, ValidationError } = require('./errors');

/**
 * For form POST handlers: converts a validation or business-rule error into the `errors` map used by
 * the view so the form can be re-rendered with the user's input. Unexpected errors are re-thrown.
 */
function formErrors(err) {
  if (err instanceof ValidationError) return { ...err.fieldErrors, _form: err.fieldErrors._form || err.message };
  if (err instanceof AppError && err.status < 500) return { _form: err.message };
  if (err && err.code === 'ER_DUP_ENTRY') return { _form: 'A record with the same unique value (code, number or reference) already exists.' };
  if (err && (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED' || err.errno === 3819)) return { _form: 'The operation would violate a data integrity rule.' };
  throw err;
}

/** Parses a positive integer route parameter or returns null. */
function intParam(v) {
  return /^\d{1,10}$/.test(String(v)) && Number(v) > 0 ? Number(v) : null;
}

module.exports = { formErrors, intParam };
