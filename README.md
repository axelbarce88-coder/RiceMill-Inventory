# RiceMill Pro

Management system for a Philippine rice mill: palay purchasing and receiving with moisture and impurity deductions, milling batches with yield and loss tracking, a batch-level inventory ledger, sales with deliveries, returns and receivables, supplier payables, expenses with approvals, reports with CSV, Excel and PDF export, and an append-only audit trail.

- **Stack:** Node.js 22 LTS, Express 5, EJS, MySQL 8 (InnoDB) via mysql2, Tailwind CSS 3, vanilla JavaScript, Chart.js, Lucide, Zod, bcrypt, Helmet, Pino, ExcelJS, PDFKit, Jest and Supertest.
- **Locale:** PHP (₱), Asia/Manila. Dates display as `26 Oct 2026`. Quantities are stored in kg or pcs. Metric tons convert at 1 MT = 1,000 kg, and sack weights are set per product.
- **Status:** see [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) for what is done, the test results and the known limitations.

| Document | Contents |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Module layout, request pipeline, database design and Mermaid ERD |
| [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md) | Receiving formulas, milling yield and costing, fulfilment policy, profitability definitions |
| [docs/SECURITY.md](docs/SECURITY.md) | Controls implemented, remaining risks, production checklist |
| [docs/BACKUP_AND_RECOVERY.md](docs/BACKUP_AND_RECOVERY.md) | Backup, restore, scheduling, retention, recovery objectives |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Production setup, HTTPS reverse proxy, hosted MySQL and Node hosts |
| [docs/TESTING.md](docs/TESTING.md) | Test suites, how to run them, latest results |
| [docs/schema.sql](docs/schema.sql) | Full schema export (generated; migrations are the source of truth) |

---

## 1. Prerequisites

| Requirement | Version | Notes |
| --- | --- | --- |
| Node.js | 22.12 or later 22.x/24.x LTS (`engines`: `>=22.12.0 <25`) | `node -v` |
| MySQL | 8.0+ (or a compatible hosted MySQL 8 service) | InnoDB, `CHECK` constraints and generated columns are required |
| `mysqldump` / `mysql` clients | same major version as the server | Needed only for backup, restore and schema export |

Windows: install Node.js LTS from nodejs.org and MySQL Server 8.0 (with the client programs) from dev.mysql.com. Linux (Debian/Ubuntu): install Node 22 from NodeSource or `nvm`, then run `sudo apt install mysql-server mysql-client`.

## 2. Installation

```bash
git clone <your-repo-url> ricemill-pro && cd ricemill-pro
npm ci            # installs the exact pinned versions from package-lock.json
npm run build     # copies Chart.js/Lucide into public/vendor and builds public/css/app.css
```

## 3. Create the databases and users

The app uses two MySQL accounts:

- **Owner** (`MIGRATION_DB_USER`): runs migrations, grants, backups and restores.
- **Runtime** (`DB_USER`): data access only (SELECT/INSERT/UPDATE/DELETE). It can only insert into `audit_logs` and `login_attempts`, never update or delete them.

Run this as a MySQL administrator, replacing the passwords with long random values:

```sql
CREATE DATABASE ricemill_pro CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE ricemill_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;   -- only for running tests

CREATE USER 'ricemill_owner'@'localhost' IDENTIFIED BY 'CHANGE-ME-owner';
CREATE USER 'ricemill_app'@'localhost'   IDENTIFIED BY 'CHANGE-ME-app';
GRANT ALL PRIVILEGES ON ricemill_pro.*  TO 'ricemill_owner'@'localhost' WITH GRANT OPTION;
GRANT ALL PRIVILEGES ON ricemill_test.* TO 'ricemill_owner'@'localhost' WITH GRANT OPTION;
```

If the app connects over TCP as `127.0.0.1`, create the same users for `'127.0.0.1'` as well. MySQL treats `localhost` (socket) and `127.0.0.1` (TCP) as different hosts.

## 4. Configure the environment

```bash
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
```

Edit `.env`. Every placeholder must be replaced:

- `DB_*`: the runtime user. `MIGRATION_DB_*`: the owner user.
- `SESSION_SECRET`: at least 32 random characters. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
- `BACKUP_ENCRYPTION_KEY`: 64 hex characters. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Store a copy of this key outside the server. Without it, encrypted backups cannot be restored.
- `MYSQLDUMP_PATH` / `MYSQL_CLIENT_PATH`: full paths if the clients are not on `PATH`, for example `C:/Program Files/MySQL/MySQL Server 8.0/bin/mysqldump.exe`.
- `SMTP_*`: optional. Leave `SMTP_HOST` empty to disable e-mail. Core features never depend on e-mail.

The app refuses to start if a required variable is missing, or, in production, if the session secret is still a placeholder. `.env` is git-ignored; never commit it.

## 5. Run migrations and apply least-privilege grants

```bash
npm run migrate            # creates tables, triggers, permissions, roles, units, categories and default settings
npm run db:grants          # per-table grants for DB_USER (audit_logs/login_attempts: SELECT, INSERT only)
npm run migrate:status
```

## 6. Create the first administrator

There is no default account and no default password. Set the first Super Admin in `.env`:

```bash
ADMIN_USERNAME=admin
ADMIN_FULL_NAME=Maria Santos
ADMIN_EMAIL=owner@example.ph
ADMIN_PASSWORD=...        # min. 10 characters, letters and numbers, must not contain the username
```

On startup, the server creates this account if no Super Admin exists yet. Once one exists, these values are ignored, so you can remove `ADMIN_PASSWORD` after your first sign-in. If the values are invalid, the server refuses to start and tells you why.

Alternatively, `npm run setup:admin -- --username admin --name "Maria Santos"` does the same once. It takes values from its arguments, falls back to `ADMIN_*` in `.env`, and prompts for anything still missing.

**MySQL Workbench:** [docs/ricemill_pro_full.sql](docs/ricemill_pro_full.sql) is the complete database (schema, triggers and the required reference data, with no users). It can be run in place of `npm run migrate`. Section 3 of the file, commented out, creates the app's MySQL users and grants.

## 7. Optional: load demo data

```bash
npm run seed
```

This loads a demo mill: warehouses, varieties, palay and rice products, suppliers, customers, purchase orders, receipts, milling batches, sales, a return, payments and expenses. Everything is created through the application services, so the ledger is consistent. Demo records are prefixed `DEMO-` or marked `(demo)`. The command creates one demo user per role (`demo.manager`, `demo.cashier` and so on), prints a shared temporary password once, and forces a password change at first sign-in. It refuses to run on a database that already has products or transactions, or with `NODE_ENV=production` unless you pass `--allow-production`. Do not load demo data into the database you will use for real business records.

## 8. Development mode

```bash
npm run dev        # nodemon on src/ and views/  -> http://localhost:3000
npm run dev:css    # second terminal: rebuild Tailwind on change
```

## 9. Tests

The integration and security suites need the test database (`TEST_DB_NAME`, default `ricemill_test`), with the owner user holding `ALL ... WITH GRANT OPTION` on it. Each suite drops and recreates all tables in that database. It never touches `DB_NAME`.

```bash
npm test                    # all suites (unit + integration + security)
npm run test:unit           # no database needed
npm run test:integration    # integration + security suites
npm run audit:deps          # npm audit of production dependencies
```

[docs/TESTING.md](docs/TESTING.md) lists the coverage and the latest recorded results.

## 10. Production

```bash
NODE_ENV=production npm run build
NODE_ENV=production npm start
```

Run it behind an HTTPS reverse proxy (nginx, Caddy or IIS), set `TRUST_PROXY=1`, and keep the process alive with a service manager (systemd, PM2 or NSSM on Windows). In production, cookies are `Secure` and HSTS is enabled. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) has full nginx and systemd examples and notes on hosted MySQL and free tiers.

## 11. Backup and restore

```bash
npm run db:backup                                   # consistent, gzip, AES-256-GCM (when key set), verified, sha256, keeps 14
npm run db:restore -- backups/<file>.sql.gz.enc --yes
npm run db:restore -- backups/<file>.sql.gz.enc --yes --database ricemill_restore_check   # test a restore
npm run db:schema-export                            # writes docs/schema.sql
```

Scheduling with cron or Windows Task Scheduler, retention, off-site copies and restore drills are covered in [docs/BACKUP_AND_RECOVERY.md](docs/BACKUP_AND_RECOVERY.md).

## 12. npm scripts

| Script | Purpose |
| --- | --- |
| `dev` / `start` | Development server (auto-reload) / production server |
| `build` / `dev:css` | Vendor assets and minified CSS / CSS watch |
| `migrate`, `migrate:status`, `migrate:rollback` | Apply, list, or roll back the last migration |
| `db:grants` | Apply least-privilege grants to the runtime user |
| `setup:admin` | One-time first Super Admin |
| `seed` | Demo data (empty databases only) |
| `db:backup`, `db:restore`, `db:schema-export` | Backup, restore and schema export |
| `test`, `test:unit`, `test:integration`, `audit:deps` | Tests and dependency audit |

## 13. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `Invalid environment configuration` at start | A required `.env` value is missing or invalid; the message names it. |
| `Cannot connect to MySQL` | Server not running, wrong `DB_HOST`/`DB_PORT`, or the user lacks access from that host (`localhost` and `127.0.0.1` are different hosts in MySQL). |
| `Database schema not found` | Run `npm run migrate`. |
| `SELECT/INSERT command denied` | Run `npm run db:grants` after every migration that adds tables. |
| `GRANT command denied` | The owner user needs `WITH GRANT OPTION` on the database. |
| Page has no styling or icons | Run `npm run build`. `public/css` and `public/vendor` are build outputs. |
| `Invalid or missing CSRF token` | The form was open across a sign-in or session expiry; reload the page. |
| Logged out after inactivity | Idle timeout (Settings → Security, default 30 minutes). |
| Backup fails with `Cannot run mysqldump` | Set `MYSQLDUMP_PATH`/`MYSQL_CLIENT_PATH` to the full executable paths. |
| Restore says the backup is encrypted | Set `BACKUP_ENCRYPTION_KEY` to the key used when the backup was made. |
| Tests fail with `Refusing to reset a non-test database` | `TEST_DB_NAME` must differ from `DB_NAME`. |
