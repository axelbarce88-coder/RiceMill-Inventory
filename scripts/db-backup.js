#!/usr/bin/env node
'use strict';

/**
 * Creates a consistent MySQL backup of the configured database:
 *   mysqldump --single-transaction (InnoDB snapshot, no table locks) | gzip | AES-256-GCM (when BACKUP_ENCRYPTION_KEY is set)
 * Session rows are excluded (only the table structure is dumped) so backups never contain session ids.
 * After writing, the file is read back, decrypted and decompressed to verify it is complete, and a .sha256 file
 * is written next to it. Old backups beyond --keep N (default 14) are deleted.
 *
 *   npm run db:backup [-- --keep 30] [-- --out ./backups]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { PassThrough, pipeline } = require('stream');
const config = require('../src/config');
const { withOptionFile, run, encryptStream, openBackup, sha256 } = require('./lib/backupTools');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : def;
}

async function verify(file, key) {
  return new Promise((resolve, reject) => {
    let tail = '';
    let bytes = 0;
    const src = openBackup(file, key);
    const gunzip = zlib.createGunzip();
    gunzip.on('data', (d) => { bytes += d.length; tail = (tail + d.toString('utf8')).slice(-200); });
    pipeline(src, gunzip, (err) => {
      if (err) return reject(new Error(`Verification failed: ${err.message}`));
      if (!/-- Dump completed/.test(tail)) return reject(new Error('Verification failed: dump is incomplete (no completion marker).'));
      return resolve(bytes);
    });
  });
}

async function backup({ outDir = config.backup.dir, keep = 14 } = {}) {
  const db = config.db.database;
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const key = config.backup.encryptionKey;
  const file = path.join(outDir, `${db}-${stamp}.sql.gz${key ? '.enc' : ''}`);
  const partial = `${file}.partial`;

  await withOptionFile(async (cnf) => {
    const common = [`--defaults-extra-file=${cnf}`, '--single-transaction', '--quick', '--routines', '--triggers', '--hex-blob', '--no-tablespaces',
      '--set-gtid-purged=OFF', '--column-statistics=0'];
    const dumpOut = new PassThrough();
    const gzip = zlib.createGzip({ level: 6 });
    const sink = fs.createWriteStream(partial, { mode: 0o600 });
    const done = new Promise((resolve, reject) => {
      const stages = key ? [dumpOut, gzip, encryptStream(key), sink] : [dumpOut, gzip, sink];
      pipeline(...stages, (err) => (err ? reject(err) : resolve()));
    });
    dumpOut.write(`-- RiceMill Pro backup of \`${db}\` created ${new Date().toISOString()}\n`);
    await run(config.backup.mysqldump, [...common, `--ignore-table=${db}.sessions`, db], { out: dumpOut });
    await run(config.backup.mysqldump, [...common, '--no-data', db, 'sessions'], { out: dumpOut });
    dumpOut.end('-- Dump completed (RiceMill Pro)\n');
    await done;
  });

  const bytes = await verify(partial, key);
  fs.renameSync(partial, file);
  const hash = await sha256(file);
  fs.writeFileSync(`${file}.sha256`, `${hash}  ${path.basename(file)}\n`, { mode: 0o600 });

  const pattern = new RegExp(`^${db}-\\d{8}-\\d{6}\\.sql\\.gz(\\.enc)?$`);
  const old = fs.readdirSync(outDir).filter((f) => pattern.test(f)).sort().reverse().slice(keep);
  for (const f of old) {
    fs.unlinkSync(path.join(outDir, f));
    if (fs.existsSync(path.join(outDir, `${f}.sha256`))) fs.unlinkSync(path.join(outDir, `${f}.sha256`));
  }
  return { file, size: fs.statSync(file).size, uncompressed: bytes, sha256: hash, encrypted: Boolean(key), removed: old };
}

if (require.main === module) {
  backup({ outDir: path.resolve(arg('out', config.backup.dir)), keep: Math.max(1, Number(arg('keep', 14)) || 14) })
    .then((r) => {
      console.log(`Backup written and verified: ${r.file}`);
      console.log(`  ${(r.size / 1024).toFixed(1)} KB (${(r.uncompressed / 1024).toFixed(1)} KB uncompressed), ${r.encrypted ? 'AES-256-GCM encrypted' : 'NOT encrypted (set BACKUP_ENCRYPTION_KEY)'}`);
      console.log(`  sha256 ${r.sha256}`);
      if (r.removed.length) console.log(`  Removed ${r.removed.length} old backup(s) beyond the retention count.`);
    })
    .catch((e) => {
      console.error('Backup FAILED:', e.message);
      process.exitCode = 1;
    });
}

module.exports = { backup, verify };
