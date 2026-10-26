# Backup and recovery

## What a backup contains

`npm run db:backup` (`scripts/db-backup.js`) produces a single file per run in `BACKUP_DIR` (default `./backups`):

```
<database>-YYYYMMDD-HHMMSS.sql.gz.enc     (or .sql.gz when no encryption key is set)
<database>-YYYYMMDD-HHMMSS.sql.gz.enc.sha256
```

- `mysqldump --single-transaction`: a consistent InnoDB snapshot without locking tables, so the app keeps running. It includes routines and triggers, including the audit append-only triggers.
- **Session rows are excluded** (structure only), so backups never contain session ids.
- gzip compression, then **AES-256-GCM** encryption when `BACKUP_ENCRYPTION_KEY` is set (64 hex chars). The GCM tag detects any modification.
- **Verification:** after writing, the file is read back, decrypted and decompressed, and must end with the completion marker. Only then is it renamed from `.partial` to its final name and given a SHA-256 checksum file. A run that fails verification exits with code 1 and leaves no final file.
- **Retention:** the newest `--keep N` backups (default 14) are kept, and older ones are deleted.
- Credentials reach `mysqldump` through a temporary option file readable only by the current user, never on the command line.

Uploaded attachments (`UPLOAD_DIR`) are **files, not database rows**. Back up that directory alongside the database, with the same schedule, encryption and off-site copy.

## Restore

```bash
# 1. Stop the application.
# 2. Restore (destructive for the target database):
npm run db:restore -- backups/ricemill_pro-20261026-020000.sql.gz.enc --yes
# 3. Re-apply runtime grants if the runtime user was recreated, then start the app:
npm run db:grants
```

- The checksum is verified **before** anything is changed. A corrupted or tampered file is refused.
- Encrypted backups need the same `BACKUP_ENCRYPTION_KEY`.
- Trigger `DEFINER` clauses are removed during restore, so the triggers are recreated as the restoring account. This lets a restore run under a different MySQL user.
- Restore into a scratch database with `--database ricemill_restore_check`. The owner user needs privileges on it: `CREATE DATABASE ricemill_restore_check; GRANT ALL ON ricemill_restore_check.* TO 'ricemill_owner'@'localhost';`

### Restore drill (do monthly)

1. Create `ricemill_restore_check` and grant the owner user access.
2. `npm run db:restore -- <latest backup> --yes --database ricemill_restore_check`
3. Compare row counts and totals with production, for example:
   ```sql
   SELECT (SELECT COUNT(*) FROM inventory_movements), (SELECT SUM(quantity) FROM inventory_balances),
          (SELECT COUNT(*) FROM audit_logs), (SELECT SUM(amount) FROM payments WHERE status='POSTED');
   ```
4. Record the date, the file name and the result. Drop the scratch database.

The automated test `tests/integration/operations.test.js` runs this cycle on every test run:

1. back up the seeded test database;
2. drop every table;
3. restore;
4. assert that the movement count, audit count, stock total, payment total, users and migrations are identical and that the audit triggers still block deletes.

A second test confirms that a tampered file is refused.

## Scheduling

Backups run outside the app process, so they also work on hosts where the app sleeps.

**Linux (cron, daily at 02:00 Asia/Manila):**

```cron
CRON_TZ=Asia/Manila
0 2 * * * cd /opt/ricemill-pro && /usr/bin/npm run db:backup -- --keep 30 >> /var/log/ricemill-backup.log 2>&1
```

**Windows (Task Scheduler):**

```powershell
$action  = New-ScheduledTaskAction -Execute "C:\Program Files\nodejs\node.exe" -Argument "scripts\db-backup.js --keep 30" -WorkingDirectory "C:\ricemill-pro"
$trigger = New-ScheduledTaskTrigger -Daily -At 2:00am
Register-ScheduledTask -TaskName "RiceMill Pro backup" -Action $action -Trigger $trigger -User "SYSTEM" -RunLevel Highest
```

**Hosting platforms:** use the platform's scheduled-job feature (cron jobs or scheduled tasks) to run `node scripts/db-backup.js`. The target directory must be persistent storage; the backup should then be copied to object storage. Most managed MySQL services also offer automated snapshots. Enable them as well, but verify their retention and restore procedure yourself, because they differ between providers and plans.

Check the exit code or log of each run. A failed backup also leaves no new file in the directory.

## Retention recommendation

| Copy | Keep | Where |
| --- | --- | --- |
| Daily | 30 days | Local `BACKUP_DIR` (separate disk from MySQL data if possible) |
| Weekly (Sunday) | 12 weeks | Off-site: object storage or an external drive kept away from the mill |
| Month-end | 12–24 months | Off-site, encrypted |

Adjust these to the business's legal and tax record-keeping obligations. BIR rules generally require books and records to be kept for years, so confirm the period with the accountant.

## Access restrictions

- `BACKUP_DIR` is created with mode 0700 and files with 0600 (on Linux). On Windows, restrict the folder ACL to the service account and administrators.
- It is never inside `/public`, and the app has no route that serves it.
- Store `BACKUP_ENCRYPTION_KEY` in a password manager or secrets vault **outside** the server. A backup encrypted with a lost key cannot be recovered. A copy of the key stored next to the backups defeats the encryption.
- Off-site copies go to accounts or storage with separate credentials, ideally with object lock or versioning against ransomware.

## Recovery objectives (with daily backups)

| Objective | Target | Notes |
| --- | --- | --- |
| RPO (max data loss) | 24 hours | Shorten with more frequent backups or MySQL binary-log retention, which allows point-in-time recovery: `mysqlbinlog` replay after restoring the last full backup. |
| RTO (time to restore) | 1–2 hours | Install the app, restore the database and uploads, apply grants and start. Larger databases take longer, so measure it in the restore drill. |

Limitations: there is no built-in point-in-time recovery or replication. Binary logs, a replica or a managed service's PITR must be set up at the MySQL level if a lower RPO is needed.

## Migration rollback strategy

- Always take a backup immediately before `npm run migrate` in production.
- `npm run migrate:rollback` reverts the last migration. Rolling back schema migrations with data in them can fail on foreign keys (by design) or lose columns. Treat it as a development tool.
- **In production, the rollback strategy is: restore the pre-migration backup and redeploy the previous application version.** Plan migrations to be backward compatible (add columns before using them, remove them in a later release) so the previous version keeps working against the new schema.
