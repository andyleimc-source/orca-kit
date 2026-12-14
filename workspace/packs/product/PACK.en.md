# Product Pack

## Who it fits
Product managers and owners defining roadmap priorities, specs, and releases.

## Entity tables
- **Requirements (`requirements`)**: One spec per row linked to requester, owner (`people`), planned release, and source feedback; write full PRD in `doc`.
- **Releases (`releases`)**: One row per external release tracking freeze date, launch date, highlights, and post-launch review in `doc`.
- **User Feedback (`feedbacks`)**: Collect user input first and triage before promoting to requirements; link submitter (`people`) and customer (`orgs`).
- Tag beta testers and interviewees in base `people.tags` (`beta`, `interview`).

## Common project types
- `<version>-release`: Release cycle (`plan.md`: scope, freeze date, QA checklist, launch & rollback plan).
- `<name>-feature`: Major feature (`plan.md`: problem statement, tradeoffs, acceptance criteria, post-launch metrics).
- `roadmap-<YYYYQn>`: Quarterly roadmap (`plan.md`: themes, prioritization criteria, capacity assumptions).
- `<topic>-research`: User research (`plan.md`: interviewees, question guide, synthesis output).

## Cadence
- Every workday morning: Triage new feedback, reply to items with `followup_date` due, and check this week's release status.
- Every Monday: Review backlog priorities; schedule or reject items stuck in `evaluating` >2 weeks.
- Month-end: Group feedback by type and source; compare shipped features against target metrics.
- Quarterly: Roadmap retrospective and next quarter prioritization in `assets/docs/`.
