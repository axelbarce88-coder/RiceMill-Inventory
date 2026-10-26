'use strict';

/** Errors carrying a safe, user-facing message. Anything else is reported to clients as a generic 500. */
class AppError extends Error {
  constructor(message, status = 400, code = 'BAD_REQUEST', details = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = true;
  }
}

class ValidationError extends AppError {
  /** @param {Record<string,string>} fieldErrors */
  constructor(fieldErrors, message = 'Please correct the highlighted fields.') {
    super(message, 422, 'VALIDATION_FAILED', fieldErrors);
    this.fieldErrors = fieldErrors;
  }
}

class NotFoundError extends AppError {
  constructor(what = 'Record') {
    super(`${what} not found.`, 404, 'NOT_FOUND');
  }
}

class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action.') {
    super(message, 403, 'FORBIDDEN');
  }
}

class ConflictError extends AppError {
  constructor(message) {
    super(message, 409, 'CONFLICT');
  }
}

class InsufficientStockError extends AppError {
  constructor(message) {
    super(message, 409, 'INSUFFICIENT_STOCK');
  }
}

module.exports = { AppError, ValidationError, NotFoundError, ForbiddenError, ConflictError, InsufficientStockError };
