'use strict';

const express = require('express');
const db = require('../../database/pool');
const { REPORTS, byKey } = require('./definitions');
const exporters = require('./exporters');
const settings = require('../../services/settingsService');
const audit = require('../../services/auditService');
const fmt = require('../../utils/format');
const { exportLimiter } = require('../../middleware/rateLimits');
const { intParam } = require('../../utils/http');
const { NotFoundError, ForbiddenError } = require('../../utils/errors');
const { resolveRange, today, isValidDate, addDays, diffDays } = require('../../utils/dates');

const router = express.Router();

const SCREEN_LIMIT = 1000;
const EXPORT_LIMIT = 20000;
const MOVEMENT_TYPES = ['OPENING', 'RECEIPT', 'PRODUCTION_IN', 'PRODUCTION_OUT', 'SALE_OUT', 'RETURN_IN', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER_IN', 'TRANSFER_OUT', 'COUNT_IN', 'COUNT_OUT'];
const ID_FILTERS = { product: 'product_id', variety: 'variety_id', supplier: 'supplier_id', customer: 'customer_id', warehouse: 'warehouse_id', user: 'user_id', category: 'category_id' };

const canView = (user, report) => user.permissions.has(report.perm);

/** Validates and normalises the query string into report filters. Unknown or invalid values are ignored. */
async function parseFilters(report, query, limit) {
  const tz = await settings.get('locale.timezone', 'Asia/Manila');
  const f = { tz, limit: limit + 1, warnings: [] };
  if (report.filters.includes('range')) {
    const r = resolveRange(query, tz, 'month');
    const maxDays = Number(await settings.getNumber('reports.max_range_days', '731')) || 731;
    if (diffDays(r.from, r.to) + 1 > maxDays) {
      r.from = addDays(r.to, -(maxDays - 1));
      f.warnings.push(`The date range was limited to ${maxDays} days (setting "Maximum report/export date range"). Showing ${fmt.date(r.from)} – ${fmt.date(r.to)}.`);
    }
    Object.assign(f, { range: r.range, from: r.from, to: r.to });
  }
  if (report.filters.includes('as_of')) f.as_of = isValidDate(query.as_of) ? query.as_of : today(tz);
  for (const [name, key] of Object.entries(ID_FILTERS)) {
    if (report.filters.includes(name)) f[key] = intParam(query[key]) || null;
  }
  if (report.filters.includes('status')) f.status = (report.statuses || []).includes(query.status) ? query.status : null;
  if (report.filters.includes('movement_type')) f.movement_type = MOVEMENT_TYPES.includes(query.movement_type) ? query.movement_type : null;
  return f;
}

async function filterOptions(report) {
  const o = {};
  const need = (n) => report.filters.includes(n);
  if (need('product')) o.products = await db.query('SELECT id, sku, name FROM products ORDER BY archived_at IS NOT NULL, name');
  if (need('variety')) o.varieties = await db.query('SELECT id, name FROM rice_varieties ORDER BY name');
  if (need('supplier')) o.suppliers = await db.query('SELECT id, code, name FROM suppliers ORDER BY name');
  if (need('customer')) o.customers = await db.query('SELECT id, code, name FROM customers ORDER BY name');
  if (need('warehouse')) o.warehouses = await db.query('SELECT id, code, name FROM warehouses ORDER BY code');
  if (need('user')) o.users = await db.query('SELECT id, full_name FROM users ORDER BY full_name');
  if (need('category')) o.categories = await db.query('SELECT id, name FROM expense_categories ORDER BY name');
  if (need('movement_type')) o.movementTypes = MOVEMENT_TYPES;
  return o;
}

function periodText(f) {
  if (f.from) return `Period: ${fmt.date(f.from)} – ${fmt.date(f.to)}`;
  if (f.as_of) return `As of ${fmt.date(f.as_of)}`;
  return `As of ${fmt.date(today(f.tz))}`;
}

async function runReport(report, query, limit) {
  const f = await parseFilters(report, query, limit);
  const result = await report.run(f);
  const truncated = result.rows.length > limit;
  if (truncated) result.rows = result.rows.slice(0, limit);
  return { f, result: { columns: report.columns, ...result }, truncated };
}

router.get('/', (req, res) => {
  const visible = REPORTS.filter((r) => canView(req.user, r));
  if (!visible.length) throw new ForbiddenError();
  const groups = [];
  for (const r of visible) {
    let g = groups.find((x) => x.name === r.group);
    if (!g) groups.push((g = { name: r.group, reports: [] }));
    g.reports.push(r);
  }
  res.page('reports/index', { title: 'Reports', crumbs: [['Reports']], groups });
});

router.get('/:key', async (req, res, next) => {
  const report = byKey.get(req.params.key);
  if (!report) throw new NotFoundError('Report');
  if (!canView(req.user, report)) throw new ForbiddenError();
  const format = req.query.format;
  if (['csv', 'xlsx', 'pdf'].includes(format)) return next();

  const { f, result, truncated } = await runReport(report, req.query, SCREEN_LIMIT);
  return res.page('reports/show', {
    title: report.title, crumbs: [['Reports', '/reports'], [report.title]], report, f, result, truncated, limit: SCREEN_LIMIT,
    options: await filterOptions(report), period: periodText(f), display: exporters.display, exportQuery: new URLSearchParams(Object.entries(req.query).filter(([k, v]) => k !== 'format' && typeof v === 'string')).toString(),
  });
});

// Exports: separate permission, rate-limited, date-range limited (in parseFilters) and audited.
router.get('/:key', exportLimiter, async (req, res) => {
  const report = byKey.get(req.params.key);
  if (!req.user.permissions.has('reports.export')) throw new ForbiddenError('You do not have permission to export reports.');
  const format = req.query.format;
  const { f, result, truncated } = await runReport(report, req.query, EXPORT_LIMIT);
  const companyName = await settings.get('company.name', 'RiceMill Pro');
  const meta = { company: companyName, title: report.title, period: periodText(f), generated: fmt.datetime(new Date().toISOString().slice(0, 19).replace('T', ' '), f.tz), user: req.user.full_name };
  if (truncated) result.notes = [...(result.notes || []), `Export limited to the first ${EXPORT_LIMIT.toLocaleString('en-PH')} rows; narrow the filters to export the rest.`];

  await audit.record(req, {
    action: 'report.exported', entityType: 'report', entityId: report.key,
    after: { format, rows: result.rows.length, filters: Object.fromEntries(Object.entries(f).filter(([k, v]) => v && !['tz', 'limit', 'warnings'].includes(k))) },
  });

  const base = `${report.key}-${(f.to || f.as_of || today(f.tz))}`;
  res.setHeader('Cache-Control', 'no-store');
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
    return res.send(exporters.toCsv(meta, result, f.tz));
  }
  if (format === 'xlsx') {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.xlsx"`);
    return res.send(Buffer.from(await exporters.toXlsx(meta, result, f.tz)));
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${base}.pdf"`);
  return res.send(await exporters.toPdf(meta, result, f.tz));
});

module.exports = router;
