# Architecture

## Overview

A server-rendered Express 5 application (EJS views) on MySQL 8 / InnoDB. Browser JavaScript is progressive enhancement only, covering line-item editors, dependent pickers, charts and confirm dialogs. Every action also works as a plain form post, and the server re-validates and recalculates everything.

```
src/
  app.js, server.js        Express assembly / process entry (DB check, scheduler, graceful shutdown)
  config/                  env validation (zod), permission catalogue + default roles, settings catalogue, sidebar
  database/                pool + transaction helper, migrator, migrations/, grants, seeds/demo.js
  middleware/              request id, Helmet/CSP, CSRF, auth + RBAC, rate limits, uploads, idempotency, render helpers, errors
  services/                cross-module services: inventory ledger, audit, settings, sequences, notifications, mail, attachments, scheduler
  modules/<area>/          routes.js (HTTP) + *Service.js (business rules + SQL) per area:
                           auth, users, audit, settings, suppliers, customers, parties (shared), inventory, purchasing,
                           receiving, production, sales, payments (+ finance), expenses, dashboard, reports, notifications, search, api, attachments
  utils/                   decimal, dates, units, validation (zod helpers), formatting, listing, errors
views/                     layouts/, partials/, one folder per module
public/                    css/ (built), js/, images/, vendor/ (built: chart.js, lucide)
scripts/                   migrate, grants, setup:admin, seed, backup/restore, schema export
tests/                     unit/, integration/, security/, helpers/
```

**Layering.** Route files handle HTTP only: permissions, parsing, flash messages and rendering. Services hold the business rules and run parameterised SQL, either directly or through small repositories such as `userRepository`. Each multi-step operation runs inside `db.withTransaction`. Shared stock logic lives in `services/inventoryService`, the only code that writes `inventory_balances` and `inventory_movements`.

## Request pipeline

1. `requestId`: correlation id. It goes to the response header, the logs and the audit rows.
2. Helmet: strict CSP (`'self'` only, no inline scripts), frame-ancestors none, nosniff, same-origin referrer, HSTS in production.
3. Pino HTTP logging (no bodies, cookies or query strings).
4. Static `/public` only. Uploads, backups, logs and `.env` live outside it.
5. Body parsers with size limits: forms 200 KB, JSON 100 KB. Multer handles uploads separately.
6. `express-session` with the MySQL store. Cookie is HttpOnly, SameSite=Lax, Secure in production, with a rolling idle timeout taken from settings.
7. CSRF synchronizer token for every non-GET request.
8. `loadUser`: re-reads the user, roles and permissions from the database on every request. Deactivation, permission changes and password changes (`session_version`) take effect immediately.
9. Routes: public (login, password reset) → `requireAuth` → module routers, each guarded with `requirePermission(...)`.
10. Not-found handler and error handler: safe messages only, details logged with the request id.

## Concurrency and integrity

- **Row locks in a fixed order.** Product rows (`SELECT … FOR UPDATE`, id order) are locked before balance rows and document sequences, which avoids deadlock cycles. `withTransaction` retries a transaction on deadlock or lock-wait timeout.
- **Status guards.** Workflow transitions lock the document row and check its current status, so confirming a receipt, completing a batch or confirming an order cannot happen twice.
- **Constraints as a last line of defence.** `CHECK` constraints prevent negative balances, over-allocation and over-delivery or over-return. `UNIQUE` constraints cover document numbers, idempotency keys, active payment references and active notification de-duplication keys.
- **Idempotency.** Critical forms carry a one-time key (`idempotency_records`). A repeated submission redirects to the original result.

## Database

Normalised InnoDB schema (utf8mb4) with foreign keys (`ON DELETE RESTRICT` for business data), indexes on search, date, status and foreign-key columns, `DECIMAL` for money (16,2), weights (16,3) and costs (16,6), and `created_at`/`updated_at` on entities. Master data is archived (`archived_at`) rather than deleted. Finalised transactions are reversed or credited, never deleted. Migrations live in `src/database/migrations`. The full schema export is [schema.sql](schema.sql).

Tables beyond the required list: `user_permissions` (per-user ALLOW/DENY overrides), `password_reset_tokens`, `product_uom_conversions`, `production_lines`, `stock_adjustments`, `stock_transfers`(+items), `supplier_bills` (payables), `delivery_items`, `sales_return_items`, `notification_reads`, `attachments`, `job_runs`, `schema_migrations`.

### Entity-relationship diagram (core business tables)

```mermaid
erDiagram
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  roles ||--o{ role_permissions : includes
  permissions ||--o{ role_permissions : in
  users ||--o{ user_permissions : overrides
  permissions ||--o{ user_permissions : on
  users ||--o{ login_attempts : logs

  product_categories ||--o{ products : classifies
  rice_varieties ||--o{ products : variety
  units_of_measure ||--o{ products : base_unit
  products ||--o{ inventory_batches : lots
  warehouses ||--o{ warehouse_locations : contains
  warehouses ||--o{ inventory_balances : stores
  inventory_batches ||--o{ inventory_balances : "on hand per warehouse"
  inventory_batches ||--o{ inventory_movements : ledger
  products ||--o{ inventory_movements : ledger
  warehouses ||--o{ stock_counts : counted
  stock_counts ||--o{ stock_count_items : lines

  suppliers ||--o{ purchase_orders : receives
  purchase_orders ||--o{ purchase_order_items : lines
  purchase_orders ||--o{ goods_receipts : "delivered by"
  suppliers ||--o{ goods_receipts : delivers
  goods_receipts ||--o{ goods_receipt_items : lines
  goods_receipt_items ||--o| quality_inspections : inspected
  goods_receipt_items }o--|| inventory_batches : creates
  goods_receipts ||--o| supplier_bills : "payable"
  suppliers ||--o{ supplier_bills : owes

  production_batches ||--o{ production_inputs : consumes
  production_inputs }o--|| inventory_batches : "palay lot"
  production_batches ||--o{ production_outputs : produces
  production_outputs }o--o| inventory_batches : "new lot"
  production_batches ||--o{ production_quality_checks : checked
  production_lines ||--o{ production_batches : runs

  customers ||--o{ sales_orders : places
  sales_orders ||--o{ sales_order_items : lines
  sales_orders ||--|| invoices : billed
  invoices ||--o{ invoice_items : lines
  sales_orders ||--o{ deliveries : fulfilled
  deliveries ||--o{ delivery_items : lines
  delivery_items }o--|| inventory_batches : picked
  sales_orders ||--o{ sales_returns : returned
  sales_returns ||--o{ sales_return_items : lines

  payments ||--o{ payment_allocations : allocates
  payment_allocations }o--o| invoices : settles
  payment_allocations }o--o| supplier_bills : settles
  customers ||--o{ payments : pays
  suppliers ||--o{ payments : paid
  expense_categories ||--o{ expenses : groups
  expenses ||--o{ expense_approvals : decisions
  expenses ||--o| payments : "paid by"
```

Supporting tables not drawn: `sessions`, `password_reset_tokens`, `audit_logs` (append-only, enforced by triggers and grants), `notifications` / `notification_reads`, `system_settings`, `document_sequences`, `idempotency_records`, `attachments` (polymorphic `entity_type`/`entity_id`), `job_runs`, `schema_migrations`.

### Key relationships

- **Inventory = ledger + balance.** `inventory_movements` is the immutable history, with signed quantity, value, balance after and average cost after. `inventory_balances` holds the current quantity per warehouse and lot, and is always changed in the same transaction as a movement. `SUM(movements) = balance` per product and warehouse; the integration tests assert this.
- **Lots** (`inventory_batches`) record where stock came from (receipt, production, return, adjustment, opening or count), its supplier, moisture, grade and inspection/expiry dates. Sales deliveries and production inputs reference the exact lots consumed, which makes lots traceable from the supplier's delivery through milling to the customer.
- **Receivables** are `invoices` (one per confirmed sales order). **Payables** are `supplier_bills` (one per confirmed receipt, plus manual bills). `payment_allocations` links each payment to exactly one invoice or one bill.

## Background jobs

`services/scheduler.js` runs in the app process:

- every 15 minutes: notification scans for low stock, pending approvals, inspections and overdue AR/AP;
- every 6 hours: housekeeping (expired idempotency keys, reset tokens, old job runs).

Each run is recorded in `job_runs`. A failed run raises a CRITICAL notification and, if configured, an e-mail. Relevant transactions also trigger scans immediately. On hosts that sleep idle processes, these jobs only run while the app is awake. Backups are scheduled outside the app with cron or Task Scheduler.

## Notifications

`notifications.dedupe_key` identifies a condition, such as `low_stock:12`. A generated column `active_dedupe_key` is `UNIQUE` while the notification is unresolved, so the same open condition cannot be raised twice. Scans resolve notifications whose condition has cleared. Notifications are filtered by `permission_code`, and read state is tracked per user.
