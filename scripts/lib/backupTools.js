'use strict';

/**
 * Shared helpers for backup, restore and schema export.
 *  - Credentials are passed to mysqldump/mysql through a temporary option file readable only by the current
 *    user (never on the command line, where other local users could see them in the process list).
 *  - Encrypted backups use AES-256-GCM: "RMPBAK1" magic | 12-byte IV | ciphertext | 16-byte auth tag.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const config = require('../../src/config');

const MAGIC = Buffer.from('RMPBAK1');
const IV_LEN = 12;
const TAG_LEN = 16;

function withOptionFile(fn) {
  const file = path.join(os.tmpdir(), `rmp-${crypto.randomBytes(8).toString('hex')}.cnf`);
  const lines = ['[client]', `user=${config.migrationDb.user}`, `password="${String(config.migrationDb.password).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`,
    `host=${config.db.host}`, `port=${config.db.port}`, 'default-character-set=utf8mb4'];
  if (config.db.ssl) lines.push('ssl-mode=REQUIRED');
  fs.writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
  const cleanup = () => { try { fs.unlinkSync(file); } catch (_) { /* already removed */ } };
  return Promise.resolve().then(() => fn(file)).finally(cleanup);
}

/** Runs a command, piping stdout to `out` (a writable stream) and collecting stderr. Resolves on exit code 0. */
function run(cmd, args, { out, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: [input ? 'pipe' : 'ignore', out ? 'pipe' : 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (e) => reject(new Error(`Cannot run ${cmd}: ${e.message}. Set MYSQLDUMP_PATH / MYSQL_CLIENT_PATH in .env.`)));
    if (out) child.stdout.pipe(out, { end: false });
    if (input) {
      input.on('error', reject);
      input.pipe(child.stdin);
    }
    child.on('close', (code) => {
      const warnings = stderr.split(/\r?\n/).filter((l) => l && !/Using a password|\[Warning\]/.test(l));
      if (code === 0) resolve(warnings);
      else reject(new Error(`${path.basename(cmd)} exited with code ${code}: ${warnings.join(' ').slice(0, 500)}`));
    });
  });
}

function encryptStream(key) {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  let headerSent = false;
  const { Transform } = require('stream');
  return new Transform({
    transform(chunk, enc, cb) {
      if (!headerSent) { this.push(Buffer.concat([MAGIC, iv])); headerSent = true; }
      cb(null, cipher.update(chunk));
    },
    flush(cb) {
      if (!headerSent) this.push(Buffer.concat([MAGIC, iv]));
      this.push(cipher.final());
      this.push(cipher.getAuthTag());
      cb();
    },
  });
}

/** Returns a readable stream of the gzip data inside a backup file (decrypting when needed). */
function openBackup(file, key) {
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  const head = Buffer.alloc(MAGIC.length);
  fs.readSync(fd, head, 0, MAGIC.length, 0);
  if (!head.equals(MAGIC)) {
    fs.closeSync(fd);
    return fs.createReadStream(file);
  }
  if (!key) { fs.closeSync(fd); throw new Error('This backup is encrypted: set BACKUP_ENCRYPTION_KEY to the key used when it was created.'); }
  const iv = Buffer.alloc(IV_LEN);
  const tag = Buffer.alloc(TAG_LEN);
  fs.readSync(fd, iv, 0, IV_LEN, MAGIC.length);
  fs.readSync(fd, tag, 0, TAG_LEN, size - TAG_LEN);
  fs.closeSync(fd);
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  decipher.setAuthTag(tag);
  return fs.createReadStream(file, { start: MAGIC.length + IV_LEN, end: size - TAG_LEN - 1 }).pipe(decipher);
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

module.exports = { withOptionFile, run, encryptStream, openBackup, sha256, MAGIC };
