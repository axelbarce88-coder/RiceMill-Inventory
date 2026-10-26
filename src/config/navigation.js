'use strict';

/** Sidebar definition. Items are shown only when the user holds one of the listed permissions. */
const NAV = [
  { label: 'Dashboard', href: '/', icon: 'layout-dashboard', perms: ['dashboard.view'] },
  {
    label: 'Inventory', icon: 'warehouse', children: [
      { label: 'Stock on hand', href: '/inventory', perms: ['inventory.view'] },
      { label: 'Products', href: '/inventory/products', perms: ['products.view'] },
      { label: 'Movement ledger', href: '/inventory/movements', perms: ['inventory.view'] },
      { label: 'Batches / lots', href: '/inventory/batches', perms: ['inventory.view'] },
      { label: 'Adjustments', href: '/inventory/adjustments', perms: ['inventory.view'] },
      { label: 'Transfers', href: '/inventory/transfers', perms: ['inventory.view'] },
      { label: 'Stock counts', href: '/inventory/counts', perms: ['inventory.view'] },
    ],
  },
  {
    label: 'Purchasing', icon: 'shopping-cart', children: [
      { label: 'Suppliers', href: '/suppliers', perms: ['suppliers.view'] },
      { label: 'Purchase orders', href: '/purchasing', perms: ['purchasing.view'] },
      { label: 'Palay receiving', href: '/receiving', perms: ['receiving.view'] },
    ],
  },
  { label: 'Production', href: '/production', icon: 'factory', perms: ['production.view'] },
  {
    label: 'Sales', icon: 'receipt', children: [
      { label: 'Customers', href: '/customers', perms: ['customers.view'] },
      { label: 'Sales orders', href: '/sales', perms: ['sales.view'] },
      { label: 'Invoices', href: '/sales/invoices', perms: ['sales.view'] },
      { label: 'Deliveries', href: '/sales/deliveries', perms: ['sales.view'] },
      { label: 'Returns', href: '/sales/returns', perms: ['sales.view'] },
    ],
  },
  {
    label: 'Finance', icon: 'wallet', children: [
      { label: 'Receivables', href: '/finance/receivables', perms: ['finance.view'] },
      { label: 'Payables', href: '/finance/payables', perms: ['finance.view'] },
      { label: 'Payments', href: '/payments', perms: ['payments.view'] },
      { label: 'Expenses', href: '/expenses', perms: ['expenses.view'] },
    ],
  },
  { label: 'Reports', href: '/reports', icon: 'bar-chart-3', perms: ['reports.view', 'reports.financial', 'reports.audit'] },
  {
    label: 'Administration', icon: 'shield', children: [
      { label: 'Users', href: '/users', perms: ['users.view'] },
      { label: 'Roles & permissions', href: '/users/roles', perms: ['roles.manage'] },
      { label: 'Audit trail', href: '/audit', perms: ['audit.view'] },
      { label: 'Settings', href: '/settings', perms: ['settings.view'] },
      { label: 'Master data', href: '/settings/master-data', perms: ['settings.view'] },
    ],
  },
];

function buildNav(can) {
  const out = [];
  for (const item of NAV) {
    if (item.children) {
      const children = item.children.filter((c) => can(...c.perms));
      if (children.length) out.push({ ...item, children });
    } else if (can(...item.perms)) out.push(item);
  }
  return out;
}

module.exports = { buildNav, NAV };
