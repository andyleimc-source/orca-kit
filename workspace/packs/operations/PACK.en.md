# Operations Pack

## Who it fits
Operations leads managing user programs, communities, recurring workflows, and vendor routines.

## Entity tables
- **Ops Activities (`activities`)**: One row per acquisition, retention, or community event with target community, goal vs. actual, and retro in `doc`.
- **Communities (`communities`)**: Owned groups, channels, and forums tracking size, ops owner, rules summary, and scheduled checks.
- **Routines (`routines`)**: Recurring ops chores and vendor renewals/reconciliations linked to vendor `orgs`, `people`, and `places`.
- Tag power users and community moderators in base `people.tags`.

## Common project types
- `<theme>-campaign`: Ops campaign (`plan.md`: target metric, mechanics, budget, timeline, tracking).
- `community-<name>`: Community launch or revamp (`plan.md`: positioning, rules, moderator roles, activity goals).
- `content-calendar-<YYYYMM>`: Monthly ops calendar (`plan.md`: topics, schedule, owners).
- `vendor-<name>`: Vendor onboarding or swap (`plan.md`: requirements, quotes, trial, contract terms).

## Cadence
- Every workday morning: Check `next_date` routines due today and metrics for live/ending activities.
- Every Monday: Update community growth/activity metrics and inspect next week's campaign schedule.
- Month-end: Summarize campaign results, reconcile vendor bills, and flag next month's renewals.
- Quarterly: Audit all communities and routines, retiring low-ROI items in `assets/docs/`.
