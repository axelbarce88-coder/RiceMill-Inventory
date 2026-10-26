'use strict';

const express = require('express');
const db = require('../../database/pool');
const settings = require('../../services/settingsService');
const { requirePermission } = require('../../middleware/auth');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');
const { resolveRange, utcBounds } = require('../../utils/dates');
const { intParam } = require('../../utils/http');
const { NotFoundError } = require('../../utils/errors');

// Read-only by design: there are no routes that update or delete audit entries.
const router = express.Router();
router.use(requirePermission('audit.view'));

router.get('/', async (req, res) => {
  const tz = await settings.get('locale.timezone', 'Asia/Manila');
  const r = resolveRange(req.query, tz, 'week');
  const b = utcBounds(r.from, r.to, tz);
  const l = parseList(req.query, { sorts: { when: 'a.id' }, defaultSort: 'when' });
  const where = ['a.created_at >= ?', 'a.created_at < ?'];
  const params = [b.start, b.end];
  if (l.q) {
    where.push('(a.action LIKE ? OR a.username LIKE ? OR a.entity_type LIKE ? OR a.entity_id = ? OR a.request_id = ?)');
    params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q), l.q, l.q);
  }
  if (intParam(req.query.user_id)) {
    where.push('a.user_id = ?');
    params.push(Number(req.query.user_id));
  }
  if (typeof req.query.entity_type === 'string' && /^[a-z_]{2,40}$/.test(req.query.entity_type)) {
    where.push('a.entity_type = ?');
    params.push(req.query.entity_type);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM audit_logs a ${w}`, params);
  const rows = await db.query(`SELECT a.id, a.user_id, a.username, a.action, a.entity_type, a.entity_id, a.ip_address, a.reason, a.created_at FROM audit_logs a ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params);
  const users = await db.query('SELECT id, full_name, username FROM users ORDER BY full_name');
  const types = await db.query('SELECT DISTINCT entity_type FROM audit_logs WHERE entity_type IS NOT NULL ORDER BY entity_type');
  res.page('audit/index', { title: 'Audit trail', crumbs: [['Audit trail']], rows, pg: pageInfo(l, Number(c)), r, users, types: types.map((t) => t.entity_type) });
});

router.get('/:id', async (req, res) => {
  if (!/^\d{1,19}$/.test(req.params.id)) throw new NotFoundError('Audit entry');
  const entry = await db.queryOne('SELECT a.*, ap.full_name AS approver_name FROM audit_logs a LEFT JOIN users ap ON ap.id = a.approved_by WHERE a.id = ?', [req.params.id]);
  if (!entry) throw new NotFoundError('Audit entry');
  const pretty = (j) => (j ? JSON.stringify(typeof j === 'string' ? JSON.parse(j) : j, null, 2) : null);
  res.page('audit/show', { title: `Audit #${entry.id}`, crumbs: [['Audit trail', '/audit'], [`#${entry.id}`]], entry, before: pretty(entry.before_data), after: pretty(entry.after_data) });
});

module.exports = router;
