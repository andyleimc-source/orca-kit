# Deadline Check Playbook (for Work Chief, copied under playbooks/; read only when a task prompt names it)

## Scope
- Scan active projects in {{WORK_ROOT}}; skip `archive/`, archived, and frozen folders (frozen list recorded in `MEMORY.md`).
- Check dated items in `plan.md`, `progress.md`, `handoff.md`, `README.md`, checklists, and markers such as `due:` or `deadline`.
- Entity tables: inspect every date field marked `"remind": true` in `entities/schema.json` across the corresponding JSON files (follow-ups, payments, renewals, expiries, etc.).
- Include verbal deadlines {{OWNER}} asked to track in `MEMORY.md`.

## Only Report Actionable Deadlines
- Include only concrete dates with real consequences if missed; exclude historical log timestamps, creation dates, completed items, and undated todos.
- Verify current progress before alerting: close out or skip items already marked done.

## Windows & Cadence
- Default window: overdue & open, due today, due within the next 7 days; give 14–30 day early warnings for major milestones (events, launches, contracts).
- Routine overdue items: alert only on day 1, day 3, and day 7 with blocker and next step; past 7 days, ask {{OWNER}} to reschedule or close.
- Hard deadlines causing service outage, expiration, or irreversible loss: alert daily during the final 48 hours.

## Deduplication
- After each alert run, write `state/reminded-YYYY-MM-DD.md` listing reported items and windows, and add a line pointing to it in `MEMORY.md`. Keep it in state/, not memory/: everything under memory/ is loaded into every wake, state/ is not.
- On subsequent runs, read the newest reminded file under state/ and report only new items or items entering a tighter window. Keep reminded files for 14 days.

## Report Format
- Group by Overdue / Today / Next 7 Days / Early Warning, with date, project, item, and consequence per line.
- If nothing needs alerting, output only `NO_REPLY`.

## Next Actions
- Beyond reminding, attach a next action to items that can be pushed forward and file an approval item per action-cards.md. Action decisions ignore reminder dedup: an item that was never reminded still gets a look at whether to push it.
