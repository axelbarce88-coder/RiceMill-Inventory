# Development status

_Last updated: 26 Oct 2026_

## Summary

All ten phases of the build plan are implemented. The system is **ready for a production-readiness review**: 114 automated tests pass, and backup and restore have been executed and verified. It is not yet deployed anywhere. The steps that remain before go-live are operational (section "Before go-live").

## Completed

| Phase | Scope | State |
| --- | --- | --- |
| 1 | Project setup, pinned dependencies, env validation, migrations (5), least-privilege grants, security middleware | Done |
| 2 | Auth (bcrypt, lockout, rate limits, session regeneration/invalidation, optional e-mail reset), 9 roles, 51 permissions, per-user overrides, append-only audit trail | Done |
| 3 | Settings, master data (warehouses, locations, varieties, lines, categories), suppliers, customers, products, inventory ledger, lots, adjustments, transfers, stock counts | Done |
| 4 | Purchase orders with approvals, palay receiving with configurable moisture/impurity deductions, quality inspection, payables | Done |
| 5 | Milling batches, material balance, yield/recovery, tolerance review, atomic completion, by-product costing | Done |
| 6 | Quotations, sales orders, reservation, invoices, partial deliveries, returns/credit memos, cash sale, payments, refunds, voids | Done |
| 7 | Expense vouchers with approvals and payment, supplier bills, AR/AP aging, profitability definitions | Done |
| 8 | Live dashboard (period filters, charts), notification centre, global search, 19 reports with CSV/Excel/PDF export | Done |
| 9 | 114 automated tests (unit, integration, security); backup/restore scripts verified by test | Done |
| 10 | Documentation (README, architecture + ERD, business rules, security, backup, deployment, testing), schema export, demo seed | Done |

### Completed in the final session

- Expense module UI: list, form, voucher with approval, payment and attachments.
- Notifications: centre, feed, open, mark read, re-check, dismiss event alerts. Also global search, the JSON API (lot picker, dashboard charts), the dashboard and its Chart.js charts.
- Reports: a shared registry of 19 reports, CSV/Excel/PDF exporters, and shared financial definitions (`src/modules/reports/financials.js`).
- Scripts: `setup:admin`, `seed` (via `src/database/seeds/demo.js`), `db:backup`, `db:restore`, `db:schema-export`; grants refactored into `src/database/grants.js`.
- Tests: `tests/unit`, `tests/integration`, `tests/security`, `tests/helpers`.
- Docs: `README.md`, `docs/*.md`, `docs/schema.sql`.
- Bugs found by the new tests and fixed:
  - The stock transfer and stock count lists failed with a SQL error. `LINES` is a reserved word in MySQL 8 and was used as a column alias.
  - Non-numeric decimal input (for example `abc`) crashed with a server error instead of a validation message. Zod 4 runs refinements after a failed format check.

## Test results

`npm test` on 26 Oct 2026: **7 suites, 114 tests, all passed** (Node 22.12.0, MySQL 8.0.45). Details are in [docs/TESTING.md](docs/TESTING.md). `npm audit --omit=dev`: 0 vulnerabilities.

Manual verification: the production server process (`src/server.js` with the MySQL session store and scheduler) was started against the seeded test database. Login, the dashboard, the chart API, the notification feed, the reports and the static assets all returned 200, and the log showed no errors.

## Local environment state (this machine)

- A private MySQL 8.0.45 instance for development: data in `.devdb/data`, port **3307**, config `.devdb/my.ini`. Its root account has no password and listens on 127.0.0.1 only; it is for local development only. Start it with:
  `"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe" --defaults-file="C:/Users/Admin/Downloads/Rice Mill/.devdb/my.ini"`
- `ricemill_pro` (dev): fully migrated, **no users and no data**. Next step: `npm run setup:admin`, and optionally `npm run seed` for demo data.
- `ricemill_test`: used and reset by the test suites.
- `.env` holds generated local credentials and secrets; it is git-ignored. `.devdb/` is git-ignored.

## Before go-live (operational, not code)

1. Provision the production MySQL, create the owner and runtime users, then run `npm run migrate`, `npm run db:grants` and `npm run setup:admin`.
2. Generate production secrets (`SESSION_SECRET`, `BACKUP_ENCRYPTION_KEY`), and store the backup key off-server.
3. Configure HTTPS at a reverse proxy, and set `TRUST_PROXY` (docs/DEPLOYMENT.md).
4. Enter company settings, document prefixes, receiving deduction rules, tolerances, approval thresholds and tax settings. Have the mill's accountant confirm the tax treatment and the deduction formulas.
5. Review the default role permissions with the owner.
6. Schedule daily backups and an off-site copy, then do a restore drill (docs/BACKUP_AND_RECOVERY.md).
7. Decide the data-retention period (RA 10173) and log shipping (docs/SECURITY.md).
8. Enter opening balances: stock via adjustments with reason *Opening balance*, and open AR/AP via manual bills or opening invoices.

## Known limitations

- Profitability is a documented management estimate, not double-entry accounting: there is no chart of accounts, journal, period close or trial balance.
- There is no negative-stock override. Stock can never go below zero; corrections are made with adjustments.
- Lots track origin and quality but not separate costs. Valuation uses the moving weighted average per product.
- Rate limiting is per process (use a shared store when running several instances). There is no MFA, and uploads are not malware-scanned.
- Background notification scans run inside the app process. Backups need an external scheduler.
- Attachments are stored on the local filesystem. Hosts with ephemeral disks need a persistent volume or an object-storage adapter.
- No headless-browser UI tests; see docs/TESTING.md.

## Possible next steps

- Double-entry general ledger with period closing, if the accountant needs it.
- TOTP multi-factor authentication for administrators.
- Object-storage adapter for attachments and backups.
- Playwright end-to-end tests for the main workflows.
- BIR-compliant invoice printing, once the requirements are confirmed with the accountant.
