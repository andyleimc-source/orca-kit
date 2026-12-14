# Support & Customer Success Pack

## Who it fits
Support and customer success owners resolving customer issues, tracking account health, and driving renewals.

## Entity tables
- **Tickets (`tickets`)**: One row per issue linked to customer (`orgs`), reporter, and assignee (`people`); append troubleshooting steps to `doc`.
- **Customer Accounts (`accounts`)**: Active customers tracking health (`green`/`yellow`/`red`), check-in dates, and renewal dates; mark buyer/user roles in `people.tags`.
- **KB Articles (`articles`)**: Once the same question appears 3 times, capture a standard answer linked back to its originating ticket.
- Customer organizations use base `orgs` (`kind: customer`).

## Common project types
- `<account>-onboarding`: Customer onboarding (`plan.md`: delivery checklist, training plan, sign-off criteria, first check-in).
- `<account>-renewal`: Renewal campaign (`plan.md`: usage review, risks, renewal proposal, timeline).
- `kb-<topic>`: Knowledge base sprint (`plan.md`: top recurring questions, owners, target date).

## Cadence
- Every workday morning: Review open tickets approaching or past `due_date`, then check accounts due for check-in today.
- Every Monday: Review all `yellow` and `red` accounts with concrete next actions.
- Month-end: Summarize ticket volume, categories, and resolution time; flag accounts renewing within 60 days.
- Quarterly: Churn & renewal retrospective and promote top questions into `articles` in `assets/docs/`.
