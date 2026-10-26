'use strict';

const { partyRoutes } = require('../parties/partyRoutes');
const svc = require('./customerService');

module.exports = partyRoutes({
  svc, kind: 'customer', base: '/customers', title: 'Customers', viewPerm: 'customers.view', managePerm: 'customers.manage',
  types: ['RETAIL', 'WHOLESALE', 'DISTRIBUTOR', 'INSTITUTIONAL', 'WALK_IN'],
});
