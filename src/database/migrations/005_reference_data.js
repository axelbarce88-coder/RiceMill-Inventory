'use strict';

// Required reference data: permissions, roles, units, categories, expense categories and default settings.
// This is not demo data; demo records are loaded separately by `npm run seed`.
const { PERMISSIONS, ROLES } = require('../../config/permissions');
const { SETTINGS } = require('../../config/settingsCatalog');

exports.up = async (conn) => {
  for (const [code, module, description] of PERMISSIONS) {
    await conn.execute(
      'INSERT INTO permissions (code, module, description) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE module = VALUES(module), description = VALUES(description)',
      [code, module, description]
    );
  }
  for (const role of ROLES) {
    await conn.execute(
      'INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE name = VALUES(name)',
      [role.code, role.name, role.description]
    );
    const [[r]] = await conn.execute('SELECT id FROM roles WHERE code = ?', [role.code]);
    for (const p of role.permissions) {
      await conn.execute(
        'INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code = ?',
        [r.id, p]
      );
    }
  }

  const uoms = [
    ['KG', 'Kilogram', 'WEIGHT', '1'],
    ['MT', 'Metric ton (1,000 kg)', 'WEIGHT', '1000'],
    ['SACK', 'Sack (product-specific weight)', 'WEIGHT', null],
    ['PCS', 'Piece', 'COUNT', '1'],
  ];
  for (const u of uoms) {
    await conn.execute('INSERT IGNORE INTO units_of_measure (code, name, dimension, to_base_factor) VALUES (?, ?, ?, ?)', u);
  }

  const categories = [
    ['PALAY', 'Palay (paddy rice)', 'RAW_MATERIAL', 'Unmilled rough rice purchased from farmers and traders'],
    ['RAW_OTHER', 'Other raw materials', 'RAW_MATERIAL', null],
    ['RICE', 'Milled rice', 'FINISHED_GOOD', 'Well-milled / regular-milled rice by variety and grade'],
    ['BROKEN', 'Broken rice', 'BY_PRODUCT', 'Brokens / binlid'],
    ['BRAN', 'Rice bran', 'BY_PRODUCT', 'Darak / tiki-tiki'],
    ['HUSK', 'Rice husk', 'BY_PRODUCT', 'Ipa, sold as fuel or bedding'],
    ['SACKS', 'Empty sacks', 'SUPPLY', null],
    ['PACKAGING', 'Packaging materials', 'SUPPLY', null],
    ['SPARE_PARTS', 'Spare parts', 'SUPPLY', 'Rubber rolls, screens, belts, bearings'],
    ['MILL_SUPPLIES', 'Other mill supplies', 'SUPPLY', null],
  ];
  for (const c of categories) {
    await conn.execute('INSERT IGNORE INTO product_categories (code, name, category_class, description) VALUES (?, ?, ?, ?)', c);
  }

  const expenseCategories = [
    ['ELECTRICITY', 'Electricity', 1], ['FUEL', 'Fuel', 1], ['LABOR', 'Labor', 1],
    ['MAINTENANCE', 'Equipment maintenance', 1], ['TRANSPORT', 'Transportation', 0], ['PACKAGING', 'Packaging', 0],
    ['RENT', 'Rent', 0], ['OFFICE', 'Office supplies', 0], ['OTHER', 'Other operating expenses', 0],
  ];
  for (const e of expenseCategories) {
    await conn.execute('INSERT IGNORE INTO expense_categories (code, name, is_production_cost) VALUES (?, ?, ?)', e);
  }

  let order = 0;
  for (const [key, type, category, label, def, description, options, min, max] of SETTINGS) {
    order += 1;
    await conn.execute(
      `INSERT INTO system_settings (setting_key, setting_value, value_type, category, label, description, options, min_value, max_value, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE value_type = VALUES(value_type), category = VALUES(category), label = VALUES(label),
         description = VALUES(description), options = VALUES(options), min_value = VALUES(min_value), max_value = VALUES(max_value), sort_order = VALUES(sort_order)`,
      [key, def, type, category, label, description || null, options || null, min ?? null, max ?? null, order]
    );
  }
};

exports.down = [
  'DELETE FROM system_settings',
  'DELETE FROM expense_categories',
  'DELETE FROM product_categories',
  'DELETE FROM units_of_measure',
  'DELETE FROM role_permissions',
  'DELETE FROM roles',
  'DELETE FROM permissions',
];
