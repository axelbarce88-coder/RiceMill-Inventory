'use strict';

/**
 * Every configurable business rule lives here with its default. Values are stored in system_settings and
 * can be changed by users with settings.manage. Nothing below is a legal or tax determination; the mill must
 * confirm rates and rules with its accountant / BIR registration.
 * [key, type, category, label, default, description, options|null, min|null, max|null]
 */
const SETTINGS = [
  ['company.name', 'string', 'company', 'Company name', 'My Rice Mill', 'Shown on the sidebar, documents and reports.'],
  ['company.address', 'text', 'company', 'Business address', '', 'Printed on receipts, invoices and reports.'],
  ['company.phone', 'string', 'company', 'Contact phone', ''],
  ['company.email', 'string', 'company', 'Contact e-mail', ''],
  ['company.tin', 'string', 'company', 'TIN', '', 'Taxpayer Identification Number printed on documents.'],
  ['company.logo', 'string', 'company', 'Logo file', '', 'Managed through the logo upload on this page.'],

  ['locale.currency', 'string', 'locale', 'Currency code', 'PHP', 'ISO 4217 code.'],
  ['locale.currency_symbol', 'string', 'locale', 'Currency symbol', '₱'],
  ['locale.timezone', 'string', 'locale', 'Display timezone', 'Asia/Manila', 'IANA timezone used to display dates. Data is stored in UTC.'],

  ['doc.prefix.PO', 'string', 'numbering', 'Purchase order prefix', 'PO'],
  ['doc.prefix.RR', 'string', 'numbering', 'Receiving report prefix', 'RR'],
  ['doc.prefix.AP', 'string', 'numbering', 'Supplier bill prefix', 'AP'],
  ['doc.prefix.PB', 'string', 'numbering', 'Production batch prefix', 'PB'],
  ['doc.prefix.LOT', 'string', 'numbering', 'Inventory lot prefix', 'LOT'],
  ['doc.prefix.QT', 'string', 'numbering', 'Quotation prefix', 'QT'],
  ['doc.prefix.SO', 'string', 'numbering', 'Sales order prefix', 'SO'],
  ['doc.prefix.SI', 'string', 'numbering', 'Sales invoice prefix', 'SI'],
  ['doc.prefix.DR', 'string', 'numbering', 'Delivery receipt prefix', 'DR'],
  ['doc.prefix.CM', 'string', 'numbering', 'Sales return / credit memo prefix', 'CM'],
  ['doc.prefix.PR', 'string', 'numbering', 'Payment received prefix', 'PR'],
  ['doc.prefix.PV', 'string', 'numbering', 'Payment voucher prefix', 'PV'],
  ['doc.prefix.EV', 'string', 'numbering', 'Expense voucher prefix', 'EV'],
  ['doc.prefix.ADJ', 'string', 'numbering', 'Stock adjustment prefix', 'ADJ'],
  ['doc.prefix.TRF', 'string', 'numbering', 'Stock transfer prefix', 'TRF'],
  ['doc.prefix.CNT', 'string', 'numbering', 'Stock count prefix', 'CNT'],

  ['inventory.near_expiry_days', 'number', 'inventory', 'Near-expiry warning (days)', '30', 'Batches expiring within this many days are flagged.', null, 0, 365],
  ['units.default_sack_kg', 'number', 'inventory', 'Default sack weight (kg)', '50', 'Pre-filled when creating products. Each product keeps its own sack weight.', null, 0.1, 200],

  ['receiving.moisture_standard_pct', 'number', 'receiving', 'Standard moisture (%)', '14', 'Moisture content at which no deduction applies.', null, 0, 40],
  ['receiving.moisture_method', 'enum', 'receiving', 'Moisture deduction method', 'SHRINK',
    'NONE = no deduction. EXCESS_PERCENT = net x (moisture - standard)/100. SHRINK = net x (moisture - standard)/(100 - standard) (dry-matter equivalent).', 'NONE,EXCESS_PERCENT,SHRINK'],
  ['receiving.moisture_factor', 'number', 'receiving', 'Moisture deduction multiplier', '1', 'Multiplies the computed moisture deduction (1 = formula as-is).', null, 0, 5],
  ['receiving.impurity_allowance_pct', 'number', 'receiving', 'Impurity allowance (%)', '1', 'Foreign matter up to this level is not deducted.', null, 0, 20],
  ['receiving.impurity_method', 'enum', 'receiving', 'Impurity deduction method', 'EXCESS_PERCENT',
    'NONE = no deduction. EXCESS_PERCENT = net x (impurity - allowance)/100. FULL_PERCENT = net x impurity/100.', 'NONE,EXCESS_PERCENT,FULL_PERCENT'],
  ['receiving.max_moisture_pct', 'number', 'receiving', 'Maximum acceptable moisture (%)', '25', 'Receipts above this level must be marked FAILED or CONDITIONAL in inspection.', null, 0, 60],

  ['production.loss_tolerance_pct', 'number', 'production', 'Unexplained loss tolerance (%)', '2',
    'If unexplained loss exceeds this % of input, a manager review is required before completion.', null, 0, 50],
  ['production.min_yield_pct', 'number', 'production', 'Minimum expected milling recovery (%)', '55',
    'Batches with total rice recovery below this raise an unusual-loss alert.', null, 0, 100],
  ['production.conversion_cost_per_kg', 'number', 'production', 'Milling conversion cost per kg of palay', '1.50',
    'Labor, power and overhead assigned to each kg of palay milled (added to input cost).', null, 0, 1000],
  ['production.byproduct_valuation', 'enum', 'production', 'By-product valuation', 'SELLING_PRICE',
    'SELLING_PRICE = by-products (bran, husk, broken) valued at their selling price and deducted from batch cost; ZERO = by-products carry no cost.', 'SELLING_PRICE,ZERO'],

  ['sales.max_discount_pct', 'number', 'sales', 'Discount limit without authorization (%)', '5',
    'Line discounts above this require the sales.discount.approve permission.', null, 0, 100],
  ['sales.default_terms_days', 'number', 'sales', 'Default customer payment terms (days)', '30', null, null, 0, 365],
  ['sales.enforce_credit_limit', 'boolean', 'sales', 'Enforce customer credit limits', 'true'],

  ['tax.enabled', 'boolean', 'tax', 'Apply sales tax', 'false',
    'Off by default: confirm your VAT/percentage-tax registration and whether your products are exempt before enabling.'],
  ['tax.name', 'string', 'tax', 'Tax label', 'VAT'],
  ['tax.rate_pct', 'number', 'tax', 'Tax rate (%)', '12', 'Applied on (subtotal - discounts + delivery charge), exclusive of price.', null, 0, 50],

  ['approval.po_threshold', 'number', 'approvals', 'PO approval threshold (₱)', '0',
    'Purchase orders with an estimated total at or above this require approval. 0 = every PO.', null, 0, null],
  ['approval.expense_threshold', 'number', 'approvals', 'Expense approval threshold (₱)', '5000',
    'Expenses at or above this require approval; smaller vouchers are auto-approved on submission.', null, 0, null],
  ['approval.allow_self_approval', 'boolean', 'approvals', 'Allow approving own documents', 'false',
    'When off, the preparer of a PO or expense cannot approve it.'],

  ['security.session_timeout_minutes', 'number', 'security', 'Idle session timeout (minutes)', '30', null, null, 5, 720],
  ['security.max_failed_logins', 'number', 'security', 'Failed logins before temporary lock', '5', null, null, 3, 20],
  ['security.lockout_minutes', 'number', 'security', 'Lockout duration (minutes)', '15', null, null, 1, 1440],

  ['reports.max_range_days', 'number', 'reports', 'Maximum report/export date range (days)', '731', null, null, 1, 3660],

  ['email.enabled', 'boolean', 'email', 'Send e-mail notifications', 'false', 'Requires SMTP_* environment variables. SMTP credentials are never stored in the database.'],
  ['email.recipients', 'string', 'email', 'Alert recipients', '', 'Comma-separated e-mail addresses for critical alerts.'],

  ['backup.instructions', 'text', 'backup', 'Backup instructions', 'Run "npm run db:backup" daily (see docs/BACKUP_AND_RECOVERY.md). Copy encrypted backups off-site weekly and test a restore monthly.'],
];

module.exports = { SETTINGS };
