# Design Framework

In one sentence: **Orca handles timed wakeups, approval cards, and worker dispatch; git holds the entire source of truth.** Even if a Bot is recreated or Orca is reinstalled, everything can be rebuilt from the repository.

## 1. Two Bots Split by Write Ownership

| Bot | Responsibility | Source of truth (sole writer) |
|---|---|---|
| **Work Chief** | Work projects: progress, deadlines, daily/weekly summaries, plus Devil's Advocate critical reviews | Your workspace repo (`~/work-hub` or existing folder) |
| **Ops Guard** | Machine health, Bot automation audits, read-only workspace audits | `~/.orca-kit/ops/` |

Splitting Bots by write ownership rather than topic guarantees two Bots never race on the same file.

## 2. Keep SOUL Project-Free; Projects Declare `## Duty`

- A Bot's `SOUL.md` stays short and generic: role, source-of-truth root, permission boundaries, and reporting style—no project names.
- Any project that needs scheduled attention adds a `## Duty` section to its markdown doc (format in [templates/duty-section.en.md](../templates/duty-section.en.md)).
- When projects start, change cadence, or wrap up, only project docs change; Bot SOULs stay stable.

## 3. Daily Sync Keeps Automations Aligned

Work Chief runs **Duty Sync** every morning at 07:50: it scans the workspace for `## Duty` blocks and keeps automations prefixed with `Duty · ` aligned (create missing, update changed, remove archived/deleted). All other automations stay untouched.

Duty Sync is gated too: if the duty sections and duty tasks are unchanged, the AI is not woken (`gates.mjs reconcile`), so at most one idle wake-up per week.

To put a project on a recurring check, tell any AI: *"Add a `## Duty` section to project X for Monday–Friday 10:00"*, then wait for tomorrow's sync or run `node scripts/bot-duty.mjs sync "Work Chief"`.

## 4. Quiet by Default: Gates, Silence, Deduplication

- **Precheck gates:** Before waking the AI, Orca runs a zero-token script; exit code `0` runs the turn, non-zero skips cleanly. Four ship with the kit: workday (China statutory holidays and makeup days supported), duty-sync (pass only when duty sections changed), changed (pass only when the workspace changed since the last pass; used by the daily summary) and send-window. For any new scheduled task, first decide how it avoids waking the AI when there is no new input.
- **Recurring tasks always open a new chat each run**, and the Home chat is rolled over periodically: the longer a chat, the more history every call re-sends, and the slower and costlier it gets. During the day, start a fresh chat when wrapping up a long thread or switching topics.
- **Pin a single model to avoid cache invalidation:** avoid automatic planning/execution dual-model switching; keep Bot defaults, routine automations, and workers on one mid-tier model, and pin a stronger single model only for rare low-frequency deep review/audit tasks (via optional `model`/`effort` fields).
- **Silence:** If nothing needs attention, the Bot replies only `NO_REPLY`, creating zero noise.
- **Deduplication:** Alerted items are logged to `state/reminded-YYYY-MM-DD.md` and not repeated until the window tightens or status changes. Routine overdue items alert on days 1, 3, and 7; past day 7 the Bot asks whether to reschedule or close.

## 5. External Actions Require Approval First

- Deterministic, internal, reversible steps run autonomously.
- Sending external messages, spending money, or changing project goals must go through a Needs-you Bot item first.
- **3-sentence briefing before touching core systems:** before stopping background services, bulk-editing automations/configs, making large deletions/refactors, or changing core architecture (and when the Owner replies only "ok/yes" two turns in a row), explain in 3 plain sentences: "(1) root cause, (2) protected areas left untouched, (3) one visible change after editing," and wait for confirmation.
- When command output may exceed 40 lines, save it to a temp file first and print only a <=15-line summary in chat.
- A project's `## Duty` rules may only be stricter than default; relaxing them requires explicit Owner approval and date in the section.

## 6. Cross-Bot Handoffs Go Through Items

- When one Bot spots work belonging to the other, it creates/reassigns an Orca item (`orca bot item reassign`). The recipient writes results on the item, marks it done, and relays a one-line echo back. Before filing, `bot-item-new.mjs` checks for an open item with the same task code so one job never gets two items; a Bot that was asked for something that is not its job only reassigns the item and does not start work. Details and "fixing a wrong place" are in [dispatch.en.md](dispatch.en.md).
- Bots stay fast by keeping turns lightweight and spawning project-scoped workers via `orca orchestration worker-start` for code edits or heavy docs. Dispatch has rules: one job per session, a spec with goal, constraints, and acceptance, stop and report after 40 minutes or 150 calls, a separate working copy for code changes, at most 4 workers at once across both Bots, and one script for repetitive batches. Overtime workers are nudged and stopped automatically by Guard Patrol (zero tokens). Full text: [dispatch.en.md](dispatch.en.md).

## 7. One-Line-Per-Fact Memory

- `MEMORY.md` keeps one dated line per lasting fact; longer notes live in `memory/<topic>.md`. Orca injects `MEMORY.md` and all of `memory/` into every wake, so keep only what is needed on every run there: check playbooks go in the Bot folder's `playbooks/` (read when a task prompt names them), dedup baselines such as reminder logs in `state/`, and handbooks of finished projects in `retired/`.
- Always delete lines via `orca bot memory forget --fact '<exact line>'` (manual file edits are restored by Orca).
- Never store passwords or secrets in memory—only record where credentials live.

## 8. Workspace Engine vs. Your Data

Rules, templates, and scripts live inside `~/.orca-kit/workspace/`, while your repository holds only your data (projects, tasks, entity JSONs) so kit upgrades never overwrite your work.
- Base layer: `P`/`T` project & task structure plus three base entity tables (`people`, `orgs`, `places`).
- Optional role packs: 9 ready-made packs (`manager`, `sales`, `support`, `marketing`, `product`, `engineering`, `operations`, `finance`, `hr`), strictly opt-in—or AI can craft a custom schema in `entities/` following `PACK-SPEC.en.md`.
- Weekly evolution: Ops Guard runs `ws.mjs scan` weekly and proposes up to 3 cleanup/schema items for approval; Work Chief applies approved changes.

## 9. Devil's Advocate Review

Every Monday (and optionally before major commitments), Work Chief opens a read-only Devil's Advocate turn reviewing the past week's delta and challenging up to 3 assumptions—each with what is challenged, supporting facts, alternative, and cost of inaction.

## 10. Checks That Produce Actions; Zero-Token Guards

- **Checks produce actions:** a check does not only remind. For items that can be pushed forward it attaches a next action and files one approval item (one action per card, at most 5 per Bot per run, self-contained cards, external actions approved first). The rules live in the Bot's `playbooks/action-cards.md`.
- **Guard Patrol:** Ops Guard has a standing task every 10 minutes whose gate script itself does the worker nudges at 45 minutes, stops at 90 minutes, the concurrency cap, and the early-morning Home rollover; it wakes the AI only for a new urgent finding. The weekly collaboration audit (`collab-audit.mjs`) looks for duplicate items, out-of-role items, badly configured one-off tasks, and ungated tasks that keep waking the AI.
- All of these are deterministic scripts: whatever a script can decide, the AI is not asked.

## 11. Dual-Track Timing, Three-Bucket Triage & Linked Cascades (v0.5)

- **Dual-track timing:** Strictly separates scarce hard deadlines (`due`: real external penalty/outage/irreversible loss) from everyday action/check dates (`next_at`, plus `recur` and `snooze_count`). Active cards without explicit dates receive an implicit `last_real_touch + 14d` fallback from `due-scan.mjs`, skipping `[bookkeeping]` / `[记账]` commits when measuring real progress age.
- **Three-bucket zero-AI triage:** (a) Autonomous (single-source rule whitelist; demoted on first failure); (b) Human decision (overdue hard `due`, `snooze_count >= 3`, `needs_human`, milestone conflict, `big_limited` projects); (c) Zero-AI reminder inbox (atomically written to `state/reminders-inbox.json`).
- **Linked discovery & safe cascades:** `task-link-cascade.mjs` builds an active `P`/`T` graph from explicit `relates`/`depends_on` plus body references using cycle-guarded 2-hop BFS. It never auto-modifies formal hard `due` fields—collisions always escalate to human review.
- **Live P↔T aggregation & hard-`due` exemption:** Project counts, blocked ratios, and milestone conflicts are aggregated on the fly with zero project-card noise. Pausing a project mutes ordinary child `next_at` reminders while exempting valid formal hard `due` tasks.
