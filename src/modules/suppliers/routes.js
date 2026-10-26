'use strict';

const { partyRoutes } = require('../parties/partyRoutes');
const svc = require('./supplierService');

module.exports = partyRoutes({
  svc, kind: 'supplier', base: '/suppliers', title: 'Suppliers', viewPerm: 'suppliers.view', managePerm: 'suppliers.manage',
  types: ['FARMER', 'TRADER', 'COOPERATIVE', 'SUPPLIES_VENDOR', 'OTHER'],
});
