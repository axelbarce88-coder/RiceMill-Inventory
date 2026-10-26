'use strict';

const fs = require('fs');
const express = require('express');
const db = require('../../database/pool');
const attachments = require('../../services/attachmentService');
const audit = require('../../services/auditService');
const config = require('../../config');
const { singleFile } = require('../../middleware/upload');
const { intParam, formErrors } = require('../../utils/http');
const { NotFoundError, ForbiddenError, ValidationError } = require('../../utils/errors');

const router = express.Router();

// Who may download an attachment depends on the record it belongs to.
const VIEW_PERMISSION = {
  purchase_order: 'purchasing.view',
  goods_receipt: 'receiving.view',
  expense: 'expenses.view',
  production_batch: 'production.view',
  sales_order: 'sales.view',
};

router.get('/attachments/:id', async (req, res) => {
  if (!intParam(req.params.id)) throw new NotFoundError('Attachment');
  const file = await attachments.find(req.params.id);
  const perm = VIEW_PERMISSION[file.entity_type];
  if (!perm || !req.user.permissions.has(perm)) throw new ForbiddenError();
  if (!fs.existsSync(file.fullPath)) throw new NotFoundError('File');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', file.mime_type);
  // Images are shown inline under a sandboxing CSP; PDFs are downloaded (never rendered in the app origin).
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Disposition', `${file.mime_type.startsWith('image/') ? 'inline' : 'attachment'}; filename="${file.original_name.replace(/[^\w.\- ()]/g, '_')}"`);
  return res.sendFile(file.fullPath);
});

/**
 * Builds [multer, handler] for an entity's upload endpoint. `load` must throw NotFound when the record
 * doesn't exist; `back` returns the redirect URL.
 */
function uploadHandler(entityType, load, back) {
  return [singleFile('attachment'), async (req, res) => {
    try {
      const record = await load(req);
      if (!req.file) throw new ValidationError({ attachment: 'Choose a file to upload.' });
      await db.withTransaction(async (tx) => {
        const id = await attachments.save(tx, req.file, { entityType, entityId: record.id, userId: req.user.id });
        await audit.log(tx, audit.actor(req), { action: 'attachment.uploaded', entityType, entityId: record.id, after: { attachment_id: id, name: req.file.originalname, size: req.file.size } });
      });
      res.flashRedirect(back(req), 'File attached.');
    } catch (err) {
      res.flashRedirect(back(req), Object.values(formErrors(err)).filter(Boolean)[0], 'error');
    }
  }];
}

router.uploadHandler = uploadHandler;
router.maxMb = Math.round(config.uploads.maxBytes / 1048576);
module.exports = router;
module.exports.uploadHandler = uploadHandler;
