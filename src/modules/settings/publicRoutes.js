'use strict';

const fs = require('fs');
const express = require('express');
const settings = require('../../services/settingsService');
const attachments = require('../../services/attachmentService');

const router = express.Router();

// Company logo is shown on the sign-in page, so it is public. Only the configured file can be served.
router.get('/branding/logo', async (req, res) => {
  const name = await settings.get('company.logo', '');
  if (!name) return res.status(404).end();
  let full;
  try {
    full = attachments.resolveStored(name, 'branding');
  } catch (_) {
    return res.status(404).end();
  }
  if (!fs.existsSync(full)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.sendFile(full);
});

module.exports = router;
