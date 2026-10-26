'use strict';

const multer = require('multer');
const config = require('../config');
const { ValidationError } = require('../utils/errors');
const attachments = require('../services/attachmentService');

/**
 * Multipart parsing for a single optional file. Files are held in memory (size-limited) and validated
 * (extension + MIME + magic bytes) before anything is written to private storage.
 */
function singleFile(field = 'attachment', allowedTypes) {
  const mw = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.uploads.maxBytes, files: 1, fields: 400, fieldNameSize: 100, parts: 410 },
  }).single(field);
  return (req, res, next) => {
    mw(req, res, (err) => {
      if (err) {
        const msg = err.code === 'LIMIT_FILE_SIZE' ? `Files must be ${Math.round(config.uploads.maxBytes / 1048576)} MB or smaller.` : 'The upload could not be processed.';
        return next(new ValidationError({ [field]: msg }));
      }
      if (req.file) {
        try {
          attachments.validate(req.file, allowedTypes);
        } catch (e) {
          return next(e);
        }
      }
      return next();
    });
  };
}

module.exports = { singleFile };
