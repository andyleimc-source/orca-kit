# Sales Pack

## Who it fits
Anyone handling outbound/inbound leads, channel partners, or deals end-to-end through collection and renewal.

## Entity tables
- **Deals (`deals`)**: One row per active opportunity, linking customer/partner to `orgs` (`kind: customer` or `partner`) and contacts to `people`. Append chronological touchpoints (`date, channel, takeaway, next step`) to `doc` markdown.
- **Contracts (`contracts`)**: Created from won deals to track `payment_due_date` and `renew_date`.
- Account metadata lives in base `orgs`; mark buyer roles (`decision-maker`, `champion`, `user`) in `people.tags`.

## Common project types
- `<account>-deal`: Major enterprise deal (`plan.md`: win criteria, buying committee, pricing strategy, timeline).
- `<event>-leads`: Event/campaign lead follow-up (`plan.md`: lead source, outreach script, conversion goal).
- `quarter-<YYYYQn>-pipeline`: Quarterly pipeline drive (`plan.md`: quota, gap analysis, top target accounts).

## Cadence
- Every workday morning: Review deals with `next_action_date` due or overdue and list today's outreach targets.
- Every Monday: Audit pipeline stages, flag deals untouched >14 days, and decide whether to push or mark dormant.
- Month-end: Reconcile collections and flag next month's upcoming payments and contract renewals.
- Quarterly: Win/loss retrospective categorized by reason in `assets/docs/`.
