'use strict';

/**
 * Private file storage for supporting documents. Files live in UPLOAD_DIR (outside /public) under random
 * names, are type-checked by extension, declared MIME type AND file signature (magic bytes), and are only
 * served through an authorised route that resolves the path inside UPLOAD_DIR.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const db = require('../database/pool');
const { ValidationError, NotFoundError } = require('../utils/errors');

const TYPES = {
  'application/pdf': { exts: ['.pdf'], sig: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  'image/png': { exts: ['.png'], sig: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/jpeg': { exts: ['.jpg', '.jpeg'], sig: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/webp': { exts: ['.webp'], sig: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
};
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** Validates an in-memory multer file. Throws ValidationError on any mismatch. */
function validate(file, allowed = Object.keys(TYPES)) {
  if (!file || !file.buffer || file.size === 0) throw new ValidationError({ attachment: 'The uploaded file is empty.' });
  if (file.size > config.uploads.maxBytes) throw new ValidationError({ attachment: `Files must be ${Math.round(config.uploads.maxBytes / 1048576)} MB or smaller.` });
  const ext = path.extname(file.originalname || '').toLowerCase();
  const type = TYPES[file.mimetype];
  if (!allowed.includes(file.mimetype) || !type || !type.exts.includes(ext) || !type.sig(file.buffer)) {
    throw new ValidationError({ attachment: `Only ${allowed.map((m) => TYPES[m].exts.join('/')).join(', ')} files are accepted, and the content must match the file type.` });
  }
  return ext;
}

function safeOriginalName(name) {
  return path.basename(String(name || 'file')).replace(/[^\w.\- ()]/g, '_').slice(0, 200);
}

/** Resolves a stored name to an absolute path, refusing anything outside the storage directory. */
function resolveStored(storedName, subdir = '') {
  if (!/^[a-f0-9]{32}\.[a-z]{3,4}$/.test(storedName)) throw new NotFoundError('File');
  const base = path.resolve(config.uploads.dir, subdir);
  const full = path.resolve(base, storedName);
  if (!full.startsWith(base + path.sep)) throw new NotFoundError('File');
  return full;
}

/** Writes the file to disk and records it. Call inside the owning transaction. */
async function save(tx, file, { entityType, entityId, userId }) {
  const ext = validate(file);
  ensureDir(config.uploads.dir);
  const storedName = `${crypto.randomBytes(16).toString('hex')}${ext}`;
  const full = resolveStored(storedName);
  fs.writeFileSync(full, file.buffer, { flag: 'wx', mode: 0o640 });
  try {
    const r = await tx.query(
      'INSERT INTO attachments (entity_type, entity_id, original_name, stored_name, mime_type, size_bytes, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [entityType, entityId, safeOriginalName(file.originalname), storedName, file.mimetype, file.size, userId]
    );
    return r.insertId;
  } catch (e) {
    fs.rmSync(full, { force: true });
    throw e;
  }
}

/** Stores the company logo (images only) and returns its stored name. */
function saveLogo(file) {
  const ext = validate(file, IMAGE_TYPES);
  const dir = path.resolve(config.uploads.dir, 'branding');
  ensureDir(dir);
  const storedName = `${crypto.randomBytes(16).toString('hex')}${ext}`;
  fs.writeFileSync(resolveStored(storedName, 'branding'), file.buffer, { flag: 'wx', mode: 0o640 });
  return storedName;
}

async function listFor(entityType, entityId) {
  return db.query(
    `SELECT a.id, a.original_name, a.mime_type, a.size_bytes, a.created_at, u.full_name AS uploaded_by_name
     FROM attachments a JOIN users u ON u.id = a.uploaded_by WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.id`,
    [entityType, entityId]
  );
}

async function find(id) {
  const row = await db.queryOne('SELECT * FROM attachments WHERE id = ?', [id]);
  if (!row) throw new NotFoundError('Attachment');
  return { ...row, fullPath: resolveStored(row.stored_name) };
}

module.exports = { validate, save, saveLogo, listFor, find, resolveStored, TYPES, IMAGE_TYPES };
