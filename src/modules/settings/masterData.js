'use strict';

/**
 * Small lookup tables maintained from Settings > Master data. Each definition whitelists its table and
 * columns; values are validated with zod and written with parameterised SQL.
 */
const v = require('../../utils/validation');

const code = (label = 'Code', max = 20) =>
  v.z.preprocess((x) => (typeof x === 'string' ? x.trim().toUpperCase() : x), v.z.string({ error: `${label} is required.` }).regex(new RegExp(`^[A-Z0-9_-]{2,${max}}$`), `${label}: 2-${max} letters, digits, dash or underscore.`));

const DEFS = {
  warehouses: {
    title: 'Warehouses', table: 'warehouses', order: 'code',
    columns: ['code', 'name', 'warehouse_type', 'address', 'is_active'],
    schema: v.z.object({ code: code(), name: v.str('Name', 100), warehouse_type: v.enumOf(['RAW_MATERIAL', 'FINISHED_GOODS', 'GENERAL'], 'Type'), address: v.optStr(255), is_active: v.checkbox() }),
    fields: [['code', 'Code'], ['name', 'Name'], ['warehouse_type', 'Type', ['RAW_MATERIAL', 'FINISHED_GOODS', 'GENERAL']], ['address', 'Address'], ['is_active', 'Active', 'checkbox']],
  },
  locations: {
    title: 'Warehouse locations (bins)', table: 'warehouse_locations', order: 'warehouse_id, code',
    columns: ['warehouse_id', 'code', 'name', 'is_active'],
    schema: v.z.object({ warehouse_id: v.id('Warehouse'), code: code(), name: v.str('Name', 100), is_active: v.checkbox() }),
    fields: [['warehouse_id', 'Warehouse', 'warehouse'], ['code', 'Code'], ['name', 'Name'], ['is_active', 'Active', 'checkbox']],
  },
  varieties: {
    title: 'Rice varieties', table: 'rice_varieties', order: 'name',
    columns: ['code', 'name', 'description', 'is_active'],
    schema: v.z.object({ code: code('Code', 30), name: v.str('Name', 80), description: v.optStr(255), is_active: v.checkbox() }),
    fields: [['code', 'Code'], ['name', 'Name'], ['description', 'Description'], ['is_active', 'Active', 'checkbox']],
  },
  lines: {
    title: 'Production lines / machines', table: 'production_lines', order: 'code',
    columns: ['code', 'name', 'capacity_kg_per_hour', 'is_active'],
    schema: v.z.object({ code: code(), name: v.str('Name', 100), capacity_kg_per_hour: v.optDec(2, { label: 'Capacity' }), is_active: v.checkbox() }),
    fields: [['code', 'Code'], ['name', 'Name'], ['capacity_kg_per_hour', 'Capacity (kg/hour)', 'decimal'], ['is_active', 'Active', 'checkbox']],
  },
  'expense-categories': {
    title: 'Expense categories', table: 'expense_categories', order: 'name',
    columns: ['code', 'name', 'is_production_cost', 'is_active'],
    schema: v.z.object({ code: code('Code', 30), name: v.str('Name', 80), is_production_cost: v.checkbox(), is_active: v.checkbox() }),
    fields: [['code', 'Code'], ['name', 'Name'], ['is_production_cost', 'Production overhead', 'checkbox'], ['is_active', 'Active', 'checkbox']],
  },
  'product-categories': {
    title: 'Product categories', table: 'product_categories', order: 'category_class, name',
    columns: ['code', 'name', 'category_class', 'description'],
    schema: v.z.object({ code: code('Code', 30), name: v.str('Name', 80), category_class: v.enumOf(['RAW_MATERIAL', 'FINISHED_GOOD', 'BY_PRODUCT', 'SUPPLY'], 'Class'), description: v.optStr(255) }),
    fields: [['code', 'Code'], ['name', 'Name'], ['category_class', 'Class', ['RAW_MATERIAL', 'FINISHED_GOOD', 'BY_PRODUCT', 'SUPPLY']], ['description', 'Description']],
  },
};

module.exports = { DEFS };
