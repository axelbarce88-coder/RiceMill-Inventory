'use strict';

/**
 * Small JSON endpoints used by the browser (dependent pickers, dashboard charts). Same session, CSRF and
 * permission rules as the HTML routes; read-only.
 */
const express = require('express');
const db = require('../../database/pool');
const inventory = require('../../services/inventoryService');
const dashboard = require('../dashboard/dashboardService');
const settings = require('../../services/settingsService');
const fmt = require('../../utils/format');
const { requirePermission } = require('../../middleware/auth');
const { intParam } = require('../../utils/http');
const { ValidationError } = require('../../utils/errors');

const router = express.Router();

router.get('/batches', requirePermission('inventory.view', 'sales.view', 'production.view'), async (req, res) => {
  const productId = intParam(req.query.product_id);
  const warehouseId = intParam(req.query.warehouse_id);
  if (!productId || !warehouseId) throw new ValidationError({ product_id: 'product_id and warehouse_id are required.' });
  const rows = await inventory.batchBalances(db, productId, warehouseId);
  res.json({
    items: rows.map((b) => ({ batch_id: b.batch_id, batch_no: b.batch_no, quantity: fmt.qty(b.quantity), received_date: b.received_date, expiry_date: b.expiry_date, quality_grade: b.quality_grade })),
  });
});

router.get('/dashboard/charts', requirePermission('dashboard.view'), async (req, res) => {
  const tz = await settings.get('locale.timezone', 'Asia/Manila');
  res.json(await dashboard.charts(req.query, tz, req.user.permissions));
});

module.exports = router;
