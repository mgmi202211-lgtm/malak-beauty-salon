# Accounting ledger consistency fixes

Branch: `fix/accounting-ledger-consistency`

## Scope

This change set corrects the booking-to-cash and booking-to-revenue flow without rewriting historical financial records.

1. Invoice creation and the first payment are now one PostgreSQL transaction through `create_booking_invoice`.
2. The RPC calculates service prices from the database, validates the allowed payment methods, reuses a customer by phone, and creates a payment only once.
3. A caller-generated UUID is stored in `booking_invoice_requests`; retrying the same request returns the original booking instead of creating a second invoice/payment.
4. The RPC compares the displayed subtotal with current database prices and rejects stale prices; it returns the database-calculated net total so the receipt message cannot display a stale browser-side total.
5. Manager edits route through `manager_update_booking`. Changes that would make the invoice total disagree with collected payments are rejected.
6. Revenue is recognized immediately when the homepage invoice is created, using the Cairo invoice date; later edits update the same revenue row and preserve its original recognition date. The booking workflow uses pending/cancelled only; no completed status or action is required.
7. An invoice with a payment or recognized revenue cannot be cancelled until a refund/credit-note settlement process exists.
8. A booking with payments or recognized revenue cannot be hard-deleted. This preserves the financial audit trail.
9. Accounting's outstanding balance now means actual unpaid balance (net invoice less collected payments), not the full value of every unfinished booking.
10. Discount reporting is aligned with invoices whose revenue was recorded in the selected period.
11. Direct client-side writes to booking, service-line, payment, and revenue tables are revoked; writes go through the validated database procedures.

## Database application prerequisite

The SQL is provided as an additive review script at `supabase/accounting-ledger-consistency.sql`. It is **not** an automatically applied migration.

Read-only schema review was completed against the connected **Malak Beauty Salon** Supabase project on 2026-12-01:
- The live schema contains the expected booking, service-line, payment, and revenue columns.
- `booking_revenues.booking_id` is unique, so the RPC can maintain exactly one revenue row per invoice.
- The live payment-method constraint matches `cash`, `instapay`, and `vodafone_cash`.
- The customer phone unique constraint exists, matching the RPC's `ON CONFLICT (phone)` behavior.
- The live revenue-sync triggers currently delete revenue for non-completed bookings. The new invoice RPC deliberately inserts the revenue row **after** inserting the booking and service lines, so those legacy triggers do not immediately remove the new invoice's revenue row. Manager edits upsert revenue after their booking/service updates for the same reason.
- The dashboard's “إيراد اليوم” reads `booking_revenues` filtered by `revenue_date`, which is why the missing revenue row made the card display zero.

This was a read-only schema inspection only. The SQL has **not** been applied and no production rows have been changed. Before deploying the app code:
- Create/obtain a non-production Supabase test branch (requires cost approval if Supabase quotes a charge).
- Apply the script there and run the checks below, including RLS/authorization.
- Only then schedule a production migration with an approved backup and rollback plan.

Do not run this script against production as part of this PR.

## Required verification

### Invoice atomicity and idempotency
- Valid invoice: one booking, its service rows, one payment (when net total > 0), and one request-key row.
- Same request UUID retried: returns the same booking ID and net total; no second booking/payment.
- Invalid payment method, invalid phone, empty/duplicate service list, inactive service, or discount above subtotal: entire transaction fails with no partial customer/booking/payment writes.
- Two concurrent requests with the same UUID: at most one transaction commits; retry returns the committed invoice.

### Revenue and edits
- New workflow booking statuses are pending/cancelled; legacy completed records are normalized to pending when edited.
- New invoice: one revenue row is created in the same transaction as the booking and payment.
- Repeated save retry with the same request UUID: no duplicate invoice, payment, or revenue.
- Editing an invoice updates the same revenue row and preserves its original invoice date; net-total changes that disagree with recorded collections are rejected.
- Cancellation of a paid or revenue-recognized invoice is rejected until refund/credit-note settlement is implemented.
- Delete booking with payment/revenue: rejected; unpaid pending booking may be deleted.

### Reports
- Outstanding balance equals sum of positive net invoice minus collected payment amounts, excluding cancelled bookings.
- Revenue reports use `booking_revenues.revenue_date`, set when the invoice is created.
- Payment reports use `booking_payments.payment_date`.
- Discount totals include only bookings whose revenue is recognized in the selected reporting period.

## Known accounting limitation

The application currently has a cash-receipt register and a recognized-revenue register, not a full double-entry general ledger. There is no refund/credit-note workflow or account-level cash/bank reconciliation yet. Those should be added before describing the system as a complete accounting ledger.
