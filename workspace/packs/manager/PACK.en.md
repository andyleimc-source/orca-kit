# Management Pack

## Who it fits
Founders, executives, and team leads setting goals, running key meetings, and tracking delegated actions.

## Entity tables
- **Goals (`goals`)**: One objective per row with key results, current progress, owner (`people`), and detailed retrospectives in `doc` markdown.
- **Meetings (`meetings`)**: Key recurring/board meetings only; link attendees (`people`), keep minutes in `doc`, and store key decisions directly in fields for quick search.
- **Action Items (`actions`)**: Tasks assigned in meetings or day-to-day work linked to owner, source meeting, and supported goal.
- Use base `people` for team members (`tags`: `direct-report`, `team-lead`, etc.) instead of a duplicate member table.

## Common project types
- `okr-<YYYYQn>`: Quarterly OKRs (`plan.md`: objectives, owners, metrics, review dates).
- `<meeting>-series`: Standing leadership meetings (`plan.md`: agenda template, participants, minutes archive).
- `<topic>-initiative`: Cross-team initiative (`plan.md`: objective, lead, milestones, risks).

## Cadence
- Every workday morning: Review `due_date` tasks due or overdue today and list who to follow up with.
- Every Monday: Review goal statuses (`at_risk`, `off_track`) and prepare agendas ahead of weekly meetings.
- Month-end: Summarize goal progress and decide on actions overdue >2 weeks (nudge, reschedule, or drop).
- Quarterly: Goal retrospective in `assets/docs/` and draft next quarter's objectives.
