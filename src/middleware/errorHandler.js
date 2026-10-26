'use strict';

const logger = require('../utils/logger');
const { wantsJson } = require('./auth');

function notFound(req, res, next) {
  const err = new Error('The page you requested was not found.');
  err.status = 404;
  err.expose = true;
  next(err);
}

/**
 * Final error handler. Clients only ever receive safe messages: stack traces, SQL text and driver
 * details are logged server-side (with the request id) and never rendered.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let status = Number(err.status || err.statusCode) || 500;
  if (err.code === 'ER_DUP_ENTRY') status = 409;
  if (err.type === 'entity.too.large') status = 413;
  const expose = Boolean(err.expose) && status < 500;

  let message = expose ? err.message : 'Something went wrong while processing your request.';
  if (err.code === 'ER_DUP_ENTRY') message = 'A record with the same unique value (code, number or reference) already exists.';
  if (status === 413) message = 'The request is too large.';
  if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED' || err.errno === 3819) {
    status = 409;
    message = 'The operation would violate a data integrity rule (for example negative stock or over-allocation).';
  }

  if (status >= 500) logger.error({ err, reqId: req.id, path: req.path, method: req.method }, 'request failed');
  else logger.info({ reqId: req.id, status, code: err.code, path: req.path }, 'request rejected');

  if (res.headersSent) return undefined;
  res.status(status);
  if (wantsJson(req)) return res.json({ error: message, code: err.code || undefined, fields: err.fieldErrors, requestId: req.id });

  // Validation errors on a form post go back to the referring page with the message when no view re-rendered it.
  const titles = { 400: 'Bad request', 403: 'Access denied', 404: 'Not found', 409: 'Could not complete the action', 413: 'Too large', 422: 'Invalid input', 429: 'Too many requests' };
  return res.render('errors/error', { status, title: titles[status] || 'Server error', message, requestId: req.id, fieldErrors: err.fieldErrors || null });
}

module.exports = { notFound, errorHandler };
