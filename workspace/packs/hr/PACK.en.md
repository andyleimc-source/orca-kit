# HR & Recruiting Pack

## Who it fits
HR or ops leads handling recruiting, onboarding/transfers/offboarding, and training.

## Entity tables
- **Open Roles (`positions`)**: One row per open requisition linked to hiring manager (`people`) and work location (`places`).
- **Candidates (`candidates`)**: One row per candidate linked to applied role; contact info lives in `people` (`tags: ["candidate"]`) and interview notes append to `doc` markdown.
- **Staff Milestones (`staff_events`)**: Onboarding, probation, transfers, contract renewals, and offboarding linked to `people` with early reminders.
- **Trainings (`trainings`)**: Sessions linked to instructors and attendees in `people`, external providers in `orgs`.
- Never store sensitive PII (salaries, national IDs, medical records) in these tables.

## Common project types
- `hire-<role>`: Recruiting for a role (`plan.md`: profile, sourcing channels, interview stages, target start date).
- `campus-<YYYY>`: Campus hiring (`plan.md`: school list, events, assessment dates, offer cadence).
- `onboarding-<name>`: New hire onboarding (`plan.md`: pre-boarding setup, week-1 schedule, probation goals).
- `training-<YYYYQn>`: Quarterly training plan (`plan.md`: topics, instructors, budget, sessions).

## Cadence
- Every workday morning: Check candidates with due `next_action_date` and today's interviews.
- Every Monday: Review recruiting funnels (advance or close candidates idle >7 days) and confirm this week's staff milestones.
- Month-end: List probation reviews and contract renewals due within 30 days; summarize hires and departures.
- Quarterly: Review time-to-hire, channel effectiveness, and training feedback in `assets/docs/`.
