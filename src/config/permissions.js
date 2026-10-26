'use strict';

/**
 * Permission catalogue. These codes are seeded into the `permissions` table by migration
 * and every protected route checks one of them on the server.
 * Role defaults are only the initial grants; administrators can change them in Users > Roles.
 */
const PERMISSIONS = [
  ['dashboard.view', 'dashboard', 'View dashboard metrics'],
  ['users.view', 'users', 'View users and login history'],
  ['users.manage', 'users', 'Create users, reset passwords, activate/deactivate accounts'],
  ['roles.manage', 'users', 'Change role and individual permissions'],
  ['audit.view', 'audit', 'View the audit trail'],
  ['settings.view', 'settings', 'View system settings'],
  ['settings.manage', 'settings', 'Change system settings, warehouses, units and document numbering'],
  ['suppliers.view', 'suppliers', 'View suppliers and supplier statements'],
  ['suppliers.manage', 'suppliers', 'Create, edit and archive suppliers'],
  ['customers.view', 'customers', 'View customers and customer statements'],
  ['customers.manage', 'customers', 'Create, edit and archive customers'],
  ['products.view', 'inventory', 'View products'],
  ['products.manage', 'inventory', 'Create, edit and archive products and prices'],
  ['inventory.view', 'inventory', 'View stock balances, batches and the movement ledger'],
  ['inventory.adjust', 'inventory', 'Post stock-in/stock-out adjustments (reason required)'],
  ['inventory.transfer', 'inventory', 'Transfer stock between warehouses'],
  ['inventory.count', 'inventory', 'Create physical stock counts and enter counted quantities'],
  ['inventory.count.post', 'inventory', 'Post stock count variances to the ledger'],
  ['purchasing.view', 'purchasing', 'View purchase orders'],
  ['purchasing.create', 'purchasing', 'Create, edit and submit purchase orders'],
  ['purchasing.approve', 'purchasing', 'Approve or reject purchase orders'],
  ['purchasing.close', 'purchasing', 'Close or cancel purchase orders'],
  ['receiving.view', 'receiving', 'View palay receiving records'],
  ['receiving.create', 'receiving', 'Record palay deliveries, weights and quality inspection'],
  ['receiving.confirm', 'receiving', 'Confirm receiving (posts inventory and payables)'],
  ['production.view', 'production', 'View production batches'],
  ['production.manage', 'production', 'Schedule and start production batches, record outputs'],
  ['production.inspect', 'production', 'Record production quality checks'],
  ['production.complete', 'production', 'Complete production batches (posts inventory)'],
  ['production.review', 'production', 'Manager review of batches exceeding loss tolerance'],
  ['production.close', 'production', 'Close or cancel production batches'],
  ['sales.view', 'sales', 'View quotations, sales orders, invoices and deliveries'],
  ['sales.create', 'sales', 'Create quotations and sales orders'],
  ['sales.confirm', 'sales', 'Confirm sales orders (reserves stock, issues invoice)'],
  ['sales.deliver', 'sales', 'Pack and dispatch deliveries (deducts stock)'],
  ['sales.discount.approve', 'sales', 'Authorize discounts above the configured limit'],
  ['sales.cancel', 'sales', 'Cancel sales orders that have not been delivered'],
  ['sales.return', 'sales', 'Process sales returns and credit notes'],
  ['payments.view', 'payments', 'View payments'],
  ['payments.receive', 'payments', 'Record customer payments'],
  ['payments.disburse', 'payments', 'Record supplier payments and customer refunds'],
  ['payments.void', 'payments', 'Void posted payments (reason required)'],
  ['expenses.view', 'expenses', 'View expenses'],
  ['expenses.create', 'expenses', 'Prepare and submit expense vouchers'],
  ['expenses.approve', 'expenses', 'Approve or reject expense vouchers'],
  ['expenses.pay', 'expenses', 'Mark approved expenses as paid'],
  ['finance.view', 'finance', 'View receivables, payables and financial summaries'],
  ['reports.view', 'reports', 'View operational reports'],
  ['reports.financial', 'reports', 'View financial reports (profitability, cash flow, aging)'],
  ['reports.export', 'reports', 'Export reports to CSV, Excel and PDF'],
  ['reports.audit', 'reports', 'View user activity and audit reports'],
];

const ALL = PERMISSIONS.map((p) => p[0]);
const VIEW_ONLY = ALL.filter((c) => c.endsWith('.view'));

const ROLES = [
  {
    code: 'SUPER_ADMIN',
    name: 'Super Admin',
    description: 'Full system access, including role and permission management. Always has every permission.',
    permissions: ALL,
  },
  {
    code: 'OWNER',
    name: 'Owner / Business Administrator',
    description: 'Business owner with full operational, financial and user administration access.',
    permissions: ALL,
  },
  {
    code: 'MANAGER',
    name: 'Manager',
    description: 'Mill manager: approvals, production review and all operational reports.',
    permissions: ALL.filter((c) => !['users.manage', 'roles.manage', 'settings.manage', 'payments.void'].includes(c)),
  },
  {
    code: 'INVENTORY_OFFICER',
    name: 'Inventory Officer',
    description: 'Receives and transfers stock, performs stock counts.',
    permissions: [
      'dashboard.view', 'products.view', 'products.manage', 'inventory.view', 'inventory.adjust',
      'inventory.transfer', 'inventory.count', 'receiving.view', 'receiving.create', 'receiving.confirm',
      'suppliers.view', 'purchasing.view', 'production.view', 'sales.view', 'sales.deliver', 'reports.view', 'reports.export',
    ],
  },
  {
    code: 'PURCHASING_OFFICER',
    name: 'Purchasing Officer',
    description: 'Manages suppliers and palay purchase orders; records deliveries.',
    permissions: [
      'dashboard.view', 'suppliers.view', 'suppliers.manage', 'purchasing.view', 'purchasing.create',
      'receiving.view', 'receiving.create', 'products.view', 'inventory.view', 'reports.view',
    ],
  },
  {
    code: 'PRODUCTION_OPERATOR',
    name: 'Production Operator',
    description: 'Runs milling batches and records outputs and quality checks.',
    permissions: [
      'dashboard.view', 'production.view', 'production.manage', 'production.inspect', 'inventory.view', 'products.view',
    ],
  },
  {
    code: 'CASHIER',
    name: 'Cashier / Sales Staff',
    description: 'Creates sales, issues delivery receipts and collects customer payments.',
    permissions: [
      'dashboard.view', 'customers.view', 'customers.manage', 'sales.view', 'sales.create', 'sales.confirm',
      'sales.deliver', 'payments.view', 'payments.receive', 'products.view', 'inventory.view',
    ],
  },
  {
    code: 'ACCOUNTANT',
    name: 'Accountant',
    description: 'Payables, receivables, expenses and financial reports.',
    permissions: [
      'dashboard.view', 'finance.view', 'payments.view', 'payments.receive', 'payments.disburse',
      'expenses.view', 'expenses.create', 'expenses.approve', 'expenses.pay', 'reports.view', 'reports.financial',
      'reports.export', 'sales.view', 'purchasing.view', 'receiving.view', 'customers.view', 'suppliers.view',
      'inventory.view', 'products.view', 'production.view',
    ],
  },
  {
    code: 'AUDITOR',
    name: 'Auditor / Read-Only',
    description: 'Read-only access to records, reports and the audit trail. Cannot modify transactions.',
    permissions: [...VIEW_ONLY, 'reports.financial', 'reports.export', 'reports.audit'],
  },
];

module.exports = { PERMISSIONS, ROLES, ALL_PERMISSION_CODES: ALL };
