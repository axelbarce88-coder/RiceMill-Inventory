# Testing

## Running

```bash
npm test                  # all suites, serially (--runInBand)
npm run test:unit         # pure calculations and utilities; no database
npm run test:integration  # tests/integration + tests/security; needs MySQL
npx jest tests/integration/business.test.js -t "oversell"   # a single test
```

The integration suites need `TEST_DB_NAME` (default `ricemill_test`) on the configured MySQL server. The owner user needs `ALL PRIVILEGES ... WITH GRANT OPTION` on it. Each suite drops every table in that database, re-runs the migrations and grants, and usually loads the demo data set through the real services. The suites refuse to run against any database other than `TEST_DB_NAME`. Uploaded files go to a temporary directory. The backup test needs `mysqldump` and `mysql` (`MYSQLDUMP_PATH`, `MYSQL_CLIENT_PATH`).

## Latest result

Executed on **26 Oct 2026**: Windows 10, Node.js 22.12.0, MySQL Community Server 8.0.45.

```
PASS tests/integration/operations.test.js
PASS tests/integration/rbac-and-pages.test.js
PASS tests/integration/business.test.js
PASS tests/integration/auth.test.js
PASS tests/security/security.test.js
PASS tests/unit/utils.test.js
PASS tests/unit/calculations.test.js
Test Suites: 7 passed, 7 total
Tests:       114 passed, 114 total
```

`npm audit --omit=dev`: **0 vulnerabilities** (same date).

## Coverage by requirement

| Requirement | Where |
| --- | --- |
| Authentication: login, generic errors, lockout, deactivation, logout, session regeneration, cookie flags | `integration/auth.test.js` |
| Expired sessions (idle timeout), session invalidation after a password change, forced password change | `integration/auth.test.js` |
| RBAC: cashier, inventory officer, accountant and auditor boundaries; per-user DENY; settings changes blocked server-side | `integration/rbac-and-pages.test.js` |
| Every page renders (nav, lists, forms, details, prints, all 19 reports with demo data) | `integration/rbac-and-pages.test.js` |
| Report authorization and exports (CSV, Excel, PDF), export auditing | `integration/rbac-and-pages.test.js`, `unit/utils.test.js` |
| Input validation: zero, negative, invalid decimals, exponent notation, impossible dates, mass assignment | `unit/utils.test.js`, `integration/business.test.js`, `security/security.test.js` |
| SQL injection resistance (search, filters, sort and direction parameters) | `security/security.test.js`, `unit/utils.test.js` |
| CSRF (missing token, forged token, another session's token, login form) | `security/security.test.js` |
| XSS output encoding, security headers and CSP, static exposure of `.env` and uploads, error leakage, request size | `security/security.test.js` |
| Invalid file uploads (disguised script, executable, HTML, SVG, type mismatch, oversize); download authorization | `security/security.test.js` |
| Rate limiting of login | `security/security.test.js` |
| Inventory stock-in/out, ledger = balance, insufficient inventory, adjustment reasons, transfers | `integration/business.test.js` |
| Concurrent inventory updates (simultaneous stock-outs) | `integration/business.test.js` |
| Unit conversion (sack weight per product, 1 MT = 1,000 kg, incorrect units refused) | `unit/calculations.test.js`, `integration/business.test.js` |
| Purchase approval (no self-approval, reason to reject) and receiving (deductions, lot, movement, payable, single confirmation) | `integration/business.test.js`, `unit/calculations.test.js` |
| Production yield and recovery, moisture difference, loss tolerance and review, cost allocation | `unit/calculations.test.js`, `integration/business.test.js` |
| Production completion idempotency (sequential and concurrent); partial production failure rolls back | `integration/business.test.js` |
| Sales checkout (cash sale), overselling prevention under concurrent confirmation, partial delivery | `integration/business.test.js` |
| Sales returns (stock back, credit memo, original sale intact, over-return refused) | `integration/business.test.js` |
| Partial payments, overpayment to customer credit, idempotent repeated requests, duplicate references, void | `integration/business.test.js` |
| Accounts payable and receivable, aging buckets | `integration/business.test.js`, `unit/calculations.test.js` |
| Expense approvals (threshold auto-approval, no self-approval, reason to reject, pay once) | `integration/business.test.js` |
| Audit trail generation; app DB user cannot update/delete audit rows | `integration/business.test.js` |
| Database transaction rollback; duplicate document numbers | `integration/business.test.js` |
| Failed database connection (server refuses to start) | `integration/operations.test.js` |
| Backup → drop all tables → restore → identical counts and totals; tampered backup refused | `integration/operations.test.js` |
| One-time admin setup, password policy, seed refusal on non-empty DB | `integration/operations.test.js` |
| Notification de-duplication, resolution, permission filtering, dismissing event alerts | `integration/operations.test.js`, `integration/rbac-and-pages.test.js` |

## Not covered by automated tests

- In-browser behaviour, such as Chart.js rendering, dropdowns, the confirm dialog, mobile layout and print styles. The pages are rendered and checked server-side, and the client scripts were loaded over HTTP in a smoke run, but no headless-browser tests exist.
- E-mail delivery (no SMTP server in the test environment).
- Load and performance testing.
