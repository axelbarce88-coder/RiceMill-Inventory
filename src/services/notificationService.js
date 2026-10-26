'use strict';

/**
 * In-app notifications. A condition (e.g. "product 12 below reorder level") is identified by a dedupe key;
 * the generated column active_dedupe_key is UNIQUE while unresolved, so the same open condition can never be
 * raised twice. When the condition clears, the notification is resolved and may be raised again later.
 */
const db = require('../database/pool');
const settings = require('./settingsService');
const mail = require('./mailService');
const { today } = require('../utils/dates');
const { placeholders } = require('../database/pool');

async function raise(runner, { type, severity = 'INFO', title, message, link = null, permission = null, dedupeKey = null, email = false }) {
  const r = await (runner || db).query(
    `INSERT IGNORE INTO notifications (type, severity, title, message, link, permission_code, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [type, severity, title.slice(0, 150), message.slice(0, 500), link, permission, dedupeKey]
  );
  if (r.affectedRows === 1 && email && (await settings.get('email.enabled', false))) {
    const to = await settings.get('email.recipients', '');
    if (to) await mail.send({ to, subject: `[RiceMill Pro] ${title}`, text: message });
  }
  return r.affectedRows === 1;
}

async function resolve(runner, dedupeKey) {
  await (runner || db).query('UPDATE notifications SET resolved_at = UTC_TIMESTAMP() WHERE active_dedupe_key = ?', [dedupeKey]);
}

/** Resolves every open notification of `type` whose key is not in `activeKeys`. */
async function resolveMissing(type, activeKeys) {
  if (!activeKeys.length) {
    await db.query('UPDATE notifications SET resolved_at = UTC_TIMESTAMP() WHERE type = ? AND resolved_at IS NULL AND dedupe_key IS NOT NULL', [type]);
    return;
  }
  await db.query(
    `UPDATE notifications SET resolved_at = UTC_TIMESTAMP() WHERE type = ? AND resolved_at IS NULL AND dedupe_key IS NOT NULL
     AND dedupe_key NOT IN (${placeholders(activeKeys.length)})`,
    [type, ...activeKeys]
  );
}

/** Notifications visible to a user (by permission), newest first. */
async function forUser(user, { limit = 20, unreadOnly = false } = {}) {
  const perms = [...user.permissions];
  const permClause = perms.length ? `OR n.permission_code IN (${placeholders(perms.length)})` : '';
  const lim = Math.max(1, Math.min(200, Number(limit) || 20));
  return db.query(
    `SELECT n.*, (r.user_id IS NOT NULL) AS is_read FROM notifications n
     LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
     WHERE n.resolved_at IS NULL AND (n.permission_code IS NULL ${permClause}) ${unreadOnly ? 'AND r.user_id IS NULL' : ''}
     ORDER BY n.created_at DESC, n.id DESC LIMIT ${lim}`,
    [user.id, ...perms]
  );
}

async function unreadCount(user) {
  const perms = [...user.permissions];
  const permClause = perms.length ? `OR n.permission_code IN (${placeholders(perms.length)})` : '';
  const r = await db.queryOne(
    `SELECT COUNT(*) AS c FROM notifications n LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
     WHERE n.resolved_at IS NULL AND r.user_id IS NULL AND (n.permission_code IS NULL ${permClause})`,
    [user.id, ...perms]
  );
  return Number(r.c);
}

async function markRead(userId, notificationId) {
  await db.query('INSERT IGNORE INTO notification_reads (notification_id, user_id) SELECT id, ? FROM notifications WHERE id = ?', [userId, notificationId]);
}

/** Event-type alerts that no scanner resolves; users dismiss them once handled. */
const DISMISSIBLE = ['SECURITY', 'PRODUCTION_LOSS'];

async function dismiss(ctx, id) {
  await db.query('UPDATE notifications SET resolved_at = UTC_TIMESTAMP() WHERE id = ? AND resolved_at IS NULL', [id]);
  await require('./auditService').log(null, ctx, { action: 'notification.dismissed', entityType: 'notification', entityId: id });
}

async function markAllRead(user) {
  const items = await forUser(user, { limit: 200, unreadOnly: true });
  for (const n of items) await markRead(user.id, n.id);
}

// ---------- Condition scanners (run by the scheduler and after relevant transactions) ----------

async function scanLowStock() {
  const rows = await db.query(
    `SELECT p.id, p.sku, p.name, p.reorder_level, COALESCE(SUM(b.quantity), 0) AS on_hand, u.code AS uom
     FROM products p JOIN units_of_measure u ON u.id = p.base_uom_id
     LEFT JOIN inventory_balances b ON b.product_id = p.id
     WHERE p.archived_at IS NULL AND p.reorder_level > 0
     GROUP BY p.id, p.sku, p.name, p.reorder_level, u.code
     HAVING on_hand <= p.reorder_level`
  );
  const keys = [];
  for (const p of rows) {
    const key = `low_stock:${p.id}`;
    keys.push(key);
    await raise(null, {
      type: 'LOW_STOCK', severity: 'WARNING', permission: 'inventory.view', dedupeKey: key, link: `/inventory/products/${p.id}`,
      title: `Low stock: ${p.name}`, message: `${p.sku} on hand ${Number(p.on_hand).toLocaleString('en-PH')} ${p.uom} is at or below the reorder level of ${Number(p.reorder_level).toLocaleString('en-PH')} ${p.uom}.`,
    });
  }
  await resolveMissing('LOW_STOCK', keys);
}

async function scanPendingApprovals() {
  const pos = await db.query("SELECT id, po_no, estimated_total FROM purchase_orders WHERE status = 'PENDING_APPROVAL'");
  const poKeys = [];
  for (const p of pos) {
    const key = `po_approval:${p.id}`;
    poKeys.push(key);
    await raise(null, { type: 'PO_APPROVAL', severity: 'INFO', permission: 'purchasing.approve', dedupeKey: key, link: `/purchasing/${p.id}`,
      title: `PO awaiting approval: ${p.po_no}`, message: `Purchase order ${p.po_no} (₱${Number(p.estimated_total).toLocaleString('en-PH', { minimumFractionDigits: 2 })}) is waiting for approval.` });
  }
  await resolveMissing('PO_APPROVAL', poKeys);

  const exps = await db.query("SELECT id, voucher_no, amount, payee FROM expenses WHERE status = 'PENDING_APPROVAL'");
  const expKeys = [];
  for (const e of exps) {
    const key = `expense_approval:${e.id}`;
    expKeys.push(key);
    await raise(null, { type: 'EXPENSE_APPROVAL', severity: 'INFO', permission: 'expenses.approve', dedupeKey: key, link: `/expenses/${e.id}`,
      title: `Expense awaiting approval: ${e.voucher_no}`, message: `${e.voucher_no} for ${e.payee} (₱${Number(e.amount).toLocaleString('en-PH', { minimumFractionDigits: 2 })}) needs approval.` });
  }
  await resolveMissing('EXPENSE_APPROVAL', expKeys);

  const batches = await db.query("SELECT id, batch_no, review_required FROM production_batches WHERE status = 'QUALITY_INSPECTION'");
  const pbKeys = [];
  for (const b of batches) {
    const key = `production_inspection:${b.id}`;
    pbKeys.push(key);
    await raise(null, { type: 'PRODUCTION_INSPECTION', severity: Number(b.review_required) ? 'WARNING' : 'INFO', permission: 'production.inspect', dedupeKey: key,
      link: `/production/${b.id}`, title: `Batch awaiting inspection: ${b.batch_no}`,
      message: `Production batch ${b.batch_no} is in quality inspection${Number(b.review_required) ? ' and exceeds the loss tolerance (manager review required)' : ''}.` });
  }
  await resolveMissing('PRODUCTION_INSPECTION', pbKeys);
}

async function scanOverdue() {
  const t = today(await settings.get('locale.timezone', 'Asia/Manila'));
  const invs = await db.query(
    `SELECT i.id, i.invoice_no, i.due_date, c.name, (i.total_amount - i.amount_paid - i.amount_credited) AS balance
     FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.status IN ('OPEN','PARTIALLY_PAID') AND i.due_date < ? AND i.total_amount - i.amount_paid - i.amount_credited > 0`,
    [t]
  );
  const arKeys = [];
  for (const i of invs) {
    const key = `ar_overdue:${i.id}`;
    arKeys.push(key);
    await raise(null, { type: 'AR_OVERDUE', severity: 'WARNING', permission: 'finance.view', dedupeKey: key, link: `/sales/invoices/${i.id}`,
      title: `Overdue receivable: ${i.invoice_no}`, message: `${i.name} owes ₱${Number(i.balance).toLocaleString('en-PH', { minimumFractionDigits: 2 })} on ${i.invoice_no}, due ${i.due_date}.` });
  }
  await resolveMissing('AR_OVERDUE', arKeys);

  const bills = await db.query(
    `SELECT b.id, b.bill_no, b.due_date, s.name, (b.amount - b.amount_paid) AS balance
     FROM supplier_bills b JOIN suppliers s ON s.id = b.supplier_id
     WHERE b.status IN ('OPEN','PARTIALLY_PAID') AND b.due_date < ? AND b.amount - b.amount_paid > 0`,
    [t]
  );
  const apKeys = [];
  for (const b of bills) {
    const key = `ap_overdue:${b.id}`;
    apKeys.push(key);
    await raise(null, { type: 'AP_OVERDUE', severity: 'WARNING', permission: 'finance.view', dedupeKey: key, link: `/finance/payables/${b.id}`,
      title: `Overdue payable: ${b.bill_no}`, message: `₱${Number(b.balance).toLocaleString('en-PH', { minimumFractionDigits: 2 })} due to ${b.name} on ${b.bill_no} was due ${b.due_date}.` });
  }
  await resolveMissing('AP_OVERDUE', apKeys);
}

async function scanAll() {
  await scanLowStock();
  await scanPendingApprovals();
  await scanOverdue();
}

module.exports = { DISMISSIBLE, raise, resolve, dismiss, forUser, unreadCount, markRead, markAllRead, scanLowStock, scanPendingApprovals, scanOverdue, scanAll };
