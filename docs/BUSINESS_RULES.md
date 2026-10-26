# Business rules and calculations

These are the rules the code implements. Settings named `like.this` can be changed under **Administration → Settings**, and every change is audited. All money, weight and percentage arithmetic uses decimal.js and MySQL `DECIMAL` columns, never floating point.

## Units

- Base units: **kg** for weight products and **pcs** for count products. Ledger quantities are always in the base unit. Documents also keep the unit and quantity as entered (`entered_uom`, `entered_qty`, `uom_code`).
- `1 MT = 1,000 kg` (fixed).
- `1 SACK = product.sack_weight_kg`. Each product has its own sack weight. A product without one cannot be bought, sold or adjusted in sacks.
- Other units need a per-product conversion (`product_uom_conversions`). Anything else is rejected.

## Palay receiving (`src/modules/receiving/receivingCalc.js`)

| Step | Formula |
| --- | --- |
| Net weight | `gross − tare` |
| Moisture deduction (only when moisture > `receiving.moisture_standard_pct`) | `SHRINK`: `net × (M − std) / (100 − std)` (dry-matter equivalent, default) · `EXCESS_PERCENT`: `net × (M − std) / 100` · `NONE` · result × `receiving.moisture_factor` |
| Impurity deduction | `EXCESS_PERCENT`: `net × max(0, I − allowance) / 100` (default) · `FULL_PERCENT`: `net × I / 100` · `NONE` |
| Accepted weight | `net − moisture deduction − impurity deduction − rejected` (must be ≥ 0) |
| Amount | `accepted × price per kg`, rounded to centavos |

- The receipt stores each deduction separately, along with a snapshot of the rules used. The receiving report and the printed receipt show every step.
- Products flagged `requires_inspection` (palay) need an inspection result before confirmation. A FAILED line must be fully rejected. Moisture above `receiving.max_moisture_pct` cannot be marked PASSED.
- **Inventory and payables change only on confirmation.** Confirmation runs in one transaction that:
  1. creates a lot per accepted line;
  2. posts a `RECEIPT` movement at the cost per accepted kg;
  3. updates the received quantities and status on the PO;
  4. creates the supplier bill, due according to the supplier's payment terms.

  A receipt can be confirmed only once (row lock plus status guard).

Purchase orders follow **Draft → Pending approval → Approved → Partially received / Received → Closed**, with Rejected and Cancelled as alternatives. POs below `approval.po_threshold` are auto-approved; the default threshold of 0 means every PO needs approval. The preparer cannot approve their own PO unless `approval.allow_self_approval` is on.

## Milling (`src/modules/production/productionCalc.js`)

Workflow: **Scheduled → In progress → Quality inspection → Completed → Closed**, or Cancelled. No stock moves before completion.

| Measure | Definition |
| --- | --- |
| Yield % | `MAIN (head/whole) rice output ÷ palay input × 100` |
| Milled recovery % | `(MAIN + BROKEN) ÷ palay input × 100` |
| Moisture-related difference | `input × (input MC − output MC) / (100 − output MC)`, when both are recorded and input MC > output MC |
| Unexplained loss | `input − MAIN − BROKEN − BY_PRODUCT − WASTE − moisture difference` (may be negative) |
| Review required | `abs(unexplained loss %) > production.loss_tolerance_pct` (default 2%) |

- Outputs are measured per batch. The system never assumes a fixed recovery rate.
- A batch over tolerance needs a manager review (`production.review`, notes required) before it can be completed. A completed batch whose recovery is below `production.min_yield_pct`, or that needed review, raises an "unusual production loss" notification.
- Completion needs a latest quality check that is not FAILED. Completion is **one transaction**:
  1. consume the palay lots at weighted-average cost;
  2. create a lot for each rice and by-product output;
  3. store the totals, yields and costs.

  Any failure, such as insufficient palay, rolls back the whole completion. The status guard (`QUALITY_INSPECTION`, row locked) prevents a batch from being completed twice.

### Production costing

```
batch cost        = cost of palay consumed (weighted average) + palay input kg × production.conversion_cost_per_kg
by-product credit = Σ (BROKEN and BY_PRODUCT kg × selling price)        when production.byproduct_valuation = SELLING_PRICE
                    capped at the batch cost; 0 when ZERO
MAIN outputs      share (batch cost − by-product credit) in proportion to weight
by-products       carry their share of the credit (in proportion to market value)
WASTE             carries no cost
no MAIN output    → the batch cost is shared by weight across the other outputs
```

## Inventory valuation

- **Moving weighted-average cost per product**, applied consistently. Each stock-in updates `products.avg_cost = (old qty × old avg + in qty × in cost) / new qty`. Stock-outs are valued at the current average. Every movement records its unit cost, signed value, the warehouse balance after it and the average after it.
- Valuation = on hand × `avg_cost`. Lots (batches) track origin, moisture, grade, inspection and expiry dates. They control *which* physical stock is picked (first-expiry, then first-in) but do not carry separate costs for valuation.
- Every stock change is an `inventory_movements` row written in the same transaction as the `inventory_balances` update. Balances cannot go negative: the service rejects it, and a `CHECK (quantity >= 0)` constraint backs that up. There is no negative-stock override.
- Adjustments need a reason code and a written reason. Transfers move stock out of one warehouse and into another atomically. Stock counts snapshot the system quantity, re-read the ledger at posting, and post only the variances.

## Sales fulfilment policy

Sales orders follow **Quotation → Draft → Confirmed → Packed → Partially delivered / Delivered → Completed**, or Cancelled.

1. **Confirm**: the order's quantities are validated against *available* stock, meaning on hand minus reservations of other open orders, under product row locks. The order then **reserves** the stock and the **sales invoice is issued**, creating the receivable. Two cashiers confirming at the same moment cannot sell the same stock; one of them gets "insufficient stock".
2. **Dispatch** (full or partial): stock is **deducted** at weighted-average cost, and a delivery receipt records that cost, which becomes COGS.
3. **Payment**: receipts are allocated to invoices, either explicitly or oldest due date first. Any unallocated money becomes customer credit, which can later be applied (method *Customer credit*) or refunded.
4. **Completed** when the order is fully delivered and the invoice fully settled.
5. **Returns** (credit memos) are allowed only up to the delivered quantity. Returned goods go back in as a new lot at the original delivery cost, with condition RESALABLE or DAMAGED. The credit is first applied to the invoice balance, and any excess becomes customer credit. The original order, invoice and delivery are never altered.

- Discounts above `sales.max_discount_pct` need the `sales.discount.approve` permission. The approver is recorded on the order.
- Tax: when `tax.enabled` is on, it is exclusive: `(subtotal − discounts + delivery charge) × tax.rate_pct`. Legal tax treatment (VAT vs percentage tax, BIR invoicing requirements) must be confirmed by the business's accountant. The `official_receipt_no` field stores the BIR OR/SI number issued outside the system.
- Credit sales check the customer credit limit when `sales.enforce_credit_limit` is on.

## Payments, receivables and payables

- Payment numbers are unique, generated from per-year sequences. Each form carries a one-time idempotency key: a repeated submission shows the original payment instead of creating a second one. External references (check number, bank or e-wallet transaction id) are unique among posted payments for the same method and direction. Non-cash methods require a reference.
- Payments are never deleted. **Voiding** reverses their allocations and credit effects, keeps the record, and requires a reason.
- Supplier bills come from confirmed receipts, or are entered manually for services and supplies. Due date = bill date + the supplier's terms unless set explicitly.
- Aging buckets are measured from the due date: Current, 1–30, 31–60, 61–90 and over 90 days. Overdue invoices and bills raise notifications.

## Expenses

**Draft → Pending approval → Approved → Paid**, or Rejected / Cancelled.

- Vouchers below `approval.expense_threshold` (default ₱5,000) are auto-approved on submission, and the auto-approval is recorded.
- Larger vouchers need someone with `expenses.approve` other than the preparer. A rejection needs a reason.
- Paying a voucher creates an `EXPENSE` payment. Voiding that payment reopens the voucher as Approved.
- Every decision is recorded in `expense_approvals` and the audit trail.

## Profitability (`src/modules/reports/financials.js`)

| Measure | Definition |
| --- | --- |
| Net revenue | Goods **delivered** in the period at their invoiced net line price (excl. tax), plus delivery charges on invoices dated in the period, minus returns dated in the period (credit excl. tax). Revenue is recognised on delivery so it matches COGS. |
| COGS | Weighted-average cost of goods dispatched in the period, minus the cost of goods returned to stock in the period. |
| Gross profit | Net revenue − COGS |
| Net profit (estimate) | Gross profit − approved/paid expenses dated in the period + standard conversion cost absorbed into production in the period |
| Cash flow | Posted, non-voided payments by payment date: customer receipts in; supplier payments, refunds and expense payments out. Customer-credit applications are not cash. |

**Why add back the absorbed conversion cost?** Milling batches charge a *standard* conversion cost per kg, which reaches COGS when the rice is sold. The *actual* electricity, fuel, labor and maintenance are recorded as expense vouchers. Adding back the absorbed amount charges the period with the actual expenses plus the over/under-absorption variance, so these costs are not counted twice. The profitability report shows that variance.

**Purchases are not an expense.** Palay purchases become inventory and reach profit only through COGS. Profit is never "sales minus purchases".

**Limitations:** this is a management estimate, not double-entry accounting. There is no chart of accounts, journal, period closing or trial balance. Income tax, depreciation and financing costs are not included. Statutory financial statements must come from the business's accounting system or accountant.

## Document numbering

Numbers follow `PREFIX-YYYY-NNNNNN`. The prefixes are configurable (`doc.prefix.*`). The year is the Asia/Manila business year, and sequences come from `document_sequences` under a row lock. Every document-number column has a `UNIQUE` constraint.

| Prefix | Document | Prefix | Document |
| --- | --- | --- | --- |
| PO | Purchase order | SO / QT | Sales order / quotation |
| RR | Receiving report | SI | Sales invoice |
| AP | Supplier bill | DR | Delivery receipt |
| PB | Production batch | CM | Sales return / credit memo |
| LOT | Inventory lot | PR / PV | Payment received / payment voucher |
| ADJ / TRF / CNT | Adjustment / transfer / count | EV | Expense voucher |

## Dates and time

`DATETIME` columns store UTC. `DATE` columns hold business dates in the display timezone (`locale.timezone`, default Asia/Manila). Date-range filters (Today, This week (Monday start), This month, This year, Custom) use business dates. Ledger and audit timestamps are converted to UTC bounds for filtering.
