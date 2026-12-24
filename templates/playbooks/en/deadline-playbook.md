# Deadline Check Playbook (for Work Chief, copied under playbooks/; read only when a task prompt names it)

## Scope
- Run `node {{KIT}}/scripts/due-scan.mjs --root {{WORK_ROOT}} --lint --write-state` first (read-only scan; atomically writes `state/due-scan-*.json`, `state/project-reviews.json`, and `state/reminders-inbox.json`).
- Skip `archive/`, archived, and frozen folders (frozen list recorded in `MEMORY.md`). When a project is `paused`, ordinary child `next_at` reminders are muted while formal hard `due` tasks remain exempt (`hard_due_exempt`).
- WIP parking pool (v0.7): tasks marked `wip_pool: parked` (via `wip-guard.mjs park/unpark`) mute ordinary `next_at` / implicit `+14d` reminders and are excluded from project `big_limited` calculations, while formal hard `due` deadlines remain exempt.
- Keep dual-track timing strict: `due` is a scarce hard deadline; `next_at` is an everyday action/check date. Active cards without explicit dates receive an implicit `last_real_touch + 14d` fallback (skipping `[bookkeeping]` / `[记账]` commits).
- Entity tables: inspect every date field marked `"remind": true` in `entities/schema.json` across the corresponding JSON files (follow-ups, payments, renewals, expiries, etc.).
- Include verbal deadlines {{OWNER}} asked to track in `MEMORY.md`.

## Three-Bucket Triage (v0.5)
- **(a) Autonomous:** Strictly limited to rules listed under the project's `### Pre-approved autonomous actions` or the 3 zero-side-effect actions (read-only verification, bookkeeping/scheduling metadata updates, linking references). One failure immediately marks the rule `[demoted]`.
- **(b) Human decision:** Overdue or same-day hard `due`, `snooze_count >= 3` escalation, `needs_human`, child hard `due > milestone_due` conflicts, `big_limited` projects (no real progress in 7d and >=60% of non-scheduled active tasks blocked/overdue/paused), and all external/spending/autonomy-widening actions.
- **(c) Zero-AI reminder inbox:** Upcoming `due`, due `next_at`, or implicit `+14d` check-ins go to `state/reminders-inbox.json` without waking the AI unnecessarily.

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
