'use strict';

const db = require('../database/pool');
const logger = require('../utils/logger');

const SENSITIVE = /pass(word)?|secret|token|session|hash|cookie|csrf/i;

/** Removes secrets from before/after snapshots so they are never written to the audit trail. */
function scrub(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(scrub);
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE.test(k) ? '[redacted]' : scrub(v);
    return out;
  }
  return value;
}

/** Builds the actor context from a request (or a system job). */
function actor(req) {
  if (!req) return { userId: null, username: 'system', requestId: null, ip: null };
  return {
    userId: req.user ? req.user.id : null,
    username: req.user ? req.user.username : null,
    requestId: req.id || null,
    ip: req.ip || null,
  };
}

/**
 * Appends an audit entry. Pass `tx` to make the entry part of the business transaction (it is then
 * rolled back together with a failed operation). Audit rows are never updated or deleted.
 */
async function log(tx, ctx, { action, entityType = null, entityId = null, before = null, after = null, reason = null, approvedBy = null }) {
  const runner = tx || db;
  const params = [
    ctx.userId ?? null,
    ctx.username ?? null,
    action,
    entityType,
    entityId === null || entityId === undefined ? null : String(entityId),
    ctx.requestId ?? null,
    ctx.ip ?? null,
    before ? JSON.stringify(scrub(before)) : null,
    after ? JSON.stringify(scrub(after)) : null,
    reason ? String(reason).slice(0, 500) : null,
    approvedBy,
  ];
  const sql = `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, request_id, ip_address, before_data, after_data, reason, approved_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  try {
    await runner.query(sql, params);
  } catch (err) {
    logger.error({ err, action }, 'audit write failed');
    throw err;
  }
}

/** Convenience for audits outside a business transaction (login, exports, ...). */
const record = (req, entry) => log(null, actor(req), entry);

module.exports = { log, record, actor, scrub };
