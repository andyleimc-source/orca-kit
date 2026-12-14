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

To put a project on a recurring check, tell any AI: *"Add a `## Duty` section to project X for Monday–Friday 10:00"*, then wait for tomorrow's sync or run `node scripts/bot-duty.mjs sync "Work Chief"`.

## 4. Quiet by Default: Gates, Silence, Deduplication

- **Precheck gates:** Before waking the AI, Orca runs a zero-token script (`workday.mjs`); exit code `0` runs the turn, non-zero skips cleanly.
- **Silence:** If nothing needs attention, the Bot replies only `NO_REPLY`, creating zero noise.
- **Deduplication:** Alerted items are logged to `memory/reminded-YYYY-MM-DD.md` and not repeated until the window tightens or status changes. Routine overdue items alert on days 1, 3, and 7; past day 7 the Bot asks whether to reschedule or close.

## 5. External Actions Require Approval First

- Deterministic, internal, reversible steps run autonomously.
- Sending external messages, spending money, or changing project goals must go through a Needs-you Bot item first.
- A project's `## Duty` rules may only be stricter than default; relaxing them requires explicit Owner approval and date in the section.

## 6. Cross-Bot Handoffs Go Through Items

- When one Bot spots work belonging to the other, it creates/reassigns an Orca item (`orca bot item reassign`). The recipient writes results on the item, marks it done, and relays a one-line echo back.
- Bots stay fast by keeping turns lightweight and spawning project-scoped workers via `orca orchestration worker-start` for code edits or heavy docs.

## 7. One-Line-Per-Fact Memory

- `MEMORY.md` keeps one dated line per lasting fact; longer notes live in `memory/<topic>.md`.
- Always delete lines via `orca bot memory forget --fact '<exact line>'` (manual file edits are restored by Orca).
- Never store passwords or secrets in memory—only record where credentials live.

## 8. Workspace Engine vs. Your Data

Rules, templates, and scripts live inside `~/.orca-kit/workspace/`, while your repository holds only your data (projects, tasks, entity JSONs) so kit upgrades never overwrite your work.
- Base layer: `P`/`T` project & task structure plus three base entity tables (`people`, `orgs`, `places`).
- Optional role packs: 9 ready-made packs (`manager`, `sales`, `support`, `marketing`, `product`, `engineering`, `operations`, `finance`, `hr`), strictly opt-in—or AI can craft a custom schema in `entities/` following `PACK-SPEC.en.md`.
- Weekly evolution: Ops Guard runs `ws.mjs scan` weekly and proposes up to 3 cleanup/schema items for approval; Work Chief applies approved changes.

## 9. Devil's Advocate Review

Every Monday (and optionally before major commitments), Work Chief opens a read-only Devil's Advocate turn reviewing the past week's delta and challenging up to 3 assumptions—each with what is challenged, supporting facts, alternative, and cost of inaction.
