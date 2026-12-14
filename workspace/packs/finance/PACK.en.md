# Finance Pack

## Who it fits
Finance leads or founders managing budgets, invoicing, reimbursements, and vendor payouts.

## Entity tables
- **Budgets (`budgets`)**: One row per department/project per period tracking allocation, spend, and review date.
- **Invoices (`invoices`)**: Receivables and payables in one table distinguished by `direction`, linked to `orgs` (`kind: customer` or `vendor`), with due-date reminders.
- **Expenses (`expenses`)**: Employee expense claims linked to `people` and optionally `budgets`, tracked from approval to payout.
- **Vendor Payments (`payments`)**: Payout schedule linked to vendor `orgs` and payable `invoices`.
- Never store bank card numbers or account credentials—track items and amounts only.

## Common project types
- `budget-<YYYY>`: Annual budgeting (`plan.md`: department limits, assumptions, approval dates).
- `close-<YYYYMM>`: Monthly close (`plan.md`: reconciliation checklist, voucher check, statement deadline).
- `audit-<YYYY>`: Annual audit or tax filing (`plan.md`: document checklist, contacts, timeline).
- `vendor-<name>-payment`: Major vendor payout (`plan.md`: contract milestones, terms, approval chain).

## Cadence
- Every workday morning: Check today's due receivables, payables, and planned payouts.
- Every Monday: Follow up overdue receivables and confirm next week's vendor payouts.
- Month-end: Review budget burn rates, reconcile invoices, and run monthly close checklist.
- Quarterly: Variance analysis and tax milestone review logged to `assets/docs/`.
