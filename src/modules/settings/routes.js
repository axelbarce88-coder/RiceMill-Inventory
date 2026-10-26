'use strict';

const express = require('express');
const db = require('../../database/pool');
const settings = require('../../services/settingsService');
const audit = require('../../services/auditService');
const attachments = require('../../services/attachmentService');
const mail = require('../../services/mailService');
const { requirePermission } = require('../../middleware/auth');
const { singleFile } = require('../../middleware/upload');
const { formErrors, intParam } = require('../../utils/http');
const { NotFoundError, ValidationError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { DEFS } = require('./masterData');

const router = express.Router();

const CATEGORY_LABELS = {
  company: 'Company', locale: 'Locale & currency', numbering: 'Document numbering', inventory: 'Inventory & units', receiving: 'Receiving & quality deductions',
  production: 'Production & costing', sales: 'Sales & credit', tax: 'Tax', approvals: 'Approval thresholds', security: 'Security', reports: 'Reports', email: 'E-mail notifications', backup: 'Backup',
};

async function renderSettings(req, res, { tab, errors = {}, old = null, status = 200 }) {
  const groups = await settings.listByCategory();
  const categories = Object.keys(CATEGORY_LABELS).filter((c) => groups[c]);
  const active = categories.includes(tab) ? tab : categories[0];
  res.status(status).page('settings/index', {
    title: 'Settings', crumbs: [['Settings']], groups, categories, labels: CATEGORY_LABELS, active, errors, old,
    smtpConfigured: mail.isConfigured(), canManage: res.locals.can('settings.manage'),
  });
}

router.get('/', requirePermission('settings.view'), (req, res) => renderSettings(req, res, { tab: req.query.tab }));

router.post('/logo', requirePermission('settings.manage'), singleFile('logo', attachments.IMAGE_TYPES), async (req, res) => {
  try {
    if (!req.file) throw new ValidationError({ logo: 'Choose an image file.' });
    const stored = attachments.saveLogo(req.file);
    await db.withTransaction(async (tx) => {
      const before = await settings.get('company.logo', '');
      await settings.setRaw(tx, 'company.logo', stored, req.user.id);
      await audit.log(tx, audit.actor(req), { action: 'settings.logo_changed', entityType: 'setting', entityId: 'company.logo', before: { file: before }, after: { file: stored } });
    });
    res.flashRedirect('/settings?tab=company', 'Logo updated.');
  } catch (err) {
    res.flashRedirect('/settings?tab=company', Object.values(formErrors(err)).filter(Boolean)[0], 'error');
  }
});

router.post('/logo/remove', requirePermission('settings.manage'), async (req, res) => {
  await db.withTransaction(async (tx) => {
    await settings.setRaw(tx, 'company.logo', '', req.user.id);
    await audit.log(tx, audit.actor(req), { action: 'settings.logo_removed', entityType: 'setting', entityId: 'company.logo' });
  });
  res.flashRedirect('/settings?tab=company', 'Logo removed.');
});

// ---------- Master data (declared before /:category) ----------
router.get('/master-data', requirePermission('settings.view'), async (req, res) => {
  const type = DEFS[req.query.type] ? req.query.type : 'warehouses';
  const def = DEFS[type];
  const rows = await db.query(`SELECT * FROM ${def.table} ORDER BY ${def.order}`);
  const warehouses = await db.query('SELECT id, code, name FROM warehouses ORDER BY code');
  const units = await db.query('SELECT * FROM units_of_measure ORDER BY id');
  const editId = intParam(req.query.edit);
  const editing = editId ? rows.find((r) => Number(r.id) === editId) || null : null;
  res.page('settings/master-data', { title: def.title, crumbs: [['Settings', '/settings'], ['Master data']], defs: DEFS, type, def, rows, warehouses, units, editing, old: editing || { is_active: 1 }, errors: {} });
});

router.post('/master-data/:type', requirePermission('settings.manage'), async (req, res) => {
  const def = DEFS[req.params.type];
  if (!def) throw new NotFoundError('Master data type');
  const id = intParam(req.body.id);
  try {
    const data = v.parse(def.schema, req.body);
    const values = def.columns.map((c) => (typeof data[c] === 'boolean' ? (data[c] ? 1 : 0) : data[c] ?? null));
    await db.withTransaction(async (tx) => {
      if (id) {
        const before = await tx.queryOne(`SELECT * FROM ${def.table} WHERE id = ? FOR UPDATE`, [id]);
        if (!before) throw new NotFoundError('Record');
        await tx.query(`UPDATE ${def.table} SET ${def.columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...values, id]);
        await audit.log(tx, audit.actor(req), { action: 'master_data.updated', entityType: def.table, entityId: id, before, after: data });
      } else {
        const r = await tx.query(`INSERT INTO ${def.table} (${def.columns.join(', ')}) VALUES (${db.placeholders(def.columns.length)})`, values);
        await audit.log(tx, audit.actor(req), { action: 'master_data.created', entityType: def.table, entityId: r.insertId, after: data });
      }
    });
    res.flashRedirect(`/settings/master-data?type=${req.params.type}`, `${def.title}: saved.`);
  } catch (err) {
    const rows = await db.query(`SELECT * FROM ${def.table} ORDER BY ${def.order}`);
    res.status(422).page('settings/master-data', {
      title: def.title, crumbs: [['Settings', '/settings'], ['Master data']], defs: DEFS, type: req.params.type, def, rows,
      warehouses: await db.query('SELECT id, code, name FROM warehouses ORDER BY code'), units: await db.query('SELECT * FROM units_of_measure ORDER BY id'),
      editing: id ? { id } : null, old: req.body, errors: formErrors(err),
    });
  }
});

router.post('/:category', requirePermission('settings.manage'), async (req, res) => {
  const category = req.params.category;
  if (!CATEGORY_LABELS[category]) throw new NotFoundError('Settings category');
  try {
    const changes = await db.withTransaction(async (tx) => {
      const c = await settings.update(tx, req.body, req.user.id, { category });
      for (const ch of c) {
        await audit.log(tx, audit.actor(req), { action: 'settings.changed', entityType: 'setting', entityId: ch.key, before: { value: ch.before }, after: { value: ch.after } });
      }
      return c;
    });
    res.flashRedirect(`/settings?tab=${category}`, changes.length ? `Saved ${changes.length} change(s).` : 'No changes to save.', changes.length ? 'success' : 'info');
  } catch (err) {
    await renderSettings(req, res, { tab: category, errors: formErrors(err), old: req.body, status: 422 });
  }
});

module.exports = router;
