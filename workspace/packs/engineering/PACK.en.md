# Engineering Pack

## Who it fits
Engineers and tech leads shipping software and keeping services reliable.

## Entity tables
- **Services (`services`)**: One row per system; owner links to `people`, cloud vendor links to `orgs` (`kind: vendor`), datacenter/office links to `places`. Keep runbooks in `doc` markdown.
- **Releases (`versions`)**: One row per release with change summary and rollback plan.
- **Incidents (`incidents`)**: Open one row per incident; write timeline & postmortem in `doc` markdown and track follow-ups via `followup_date`.
- **Expiries (`expiries`)**: Track expiry dates for certs, domains, licenses, and major dependencies before surprises happen.
- Use base `people` for on-call staff and external vendor contacts.

## Common project types
- `<system>-build`: New service build (`plan.md`: scope, architecture choices, milestones, launch & rollback plan).
- `<incident>-postmortem`: Major incident review (`plan.md`: timeline, root cause, action items, owners).
- `upgrade-<dependency>`: Dependency or platform upgrade (`plan.md`: impact, test plan, cutover window).
- `security-<YYYYQn>`: Quarterly security review (`plan.md`: checklist, remediation deadlines).

## Cadence
- Every workday morning: Check open incidents and expiries due within 30 days.
- Every Monday: Review the past week's releases and nudge overdue postmortem follow-ups.
- Month-end: Reconcile expiry table, log newly added domains/certs/subscriptions, and flag services ready to retire.
- Quarterly: Summarize incident trends and dependency upgrade plans into `assets/docs/`.
