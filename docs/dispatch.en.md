# Dispatch, Guard, and Collaboration Rules

> 中文: [dispatch.md](dispatch.md)

Bots do light work themselves and hand heavy work to "worker sessions". This document covers how to dispatch, how to keep workers from running away, and how the two Bots avoid stepping on each other. The Bots' SOULs hold only a one-line pointer here, so it is not injected on every wake.

## 1. How to dispatch worker sessions

A long session re-sends its whole history on every call, so one runaway session can burn tens of millions of tokens. Therefore:

- **One job per session.** Never keep dispatching the next job into the same session.
- **The spec states three things:** goal, constraints, acceptance criteria. Put long specs in a task card file and pass it with `--spec-file <path>`. Whenever the Owner assigns the job, **include the Owner's verbatim words**, screenshot paths, raw errors, and links (verbatim intent wins over summary on conflict). Add two sentences: "If you pass 150 model calls or 40 minutes without finishing, stop and report progress and blockers with worker_done." and "When command output may exceed 40 lines, write it to a temp file first and print only a <=15-line summary in chat."
- **Machine-verified worker acceptance (v0.7/v0.8):** Require `[RECEIPT]` (`outcome`, `commits`, `files`, `urls`, `items`, `scope_note`, `rejected`, `unverified`) and run `node scripts/worker-accept.mjs check --receipt-file <path> --repo <dir>` (supports `--base-ref`, `--check-worktree`, `--allow-base-test-edit`, `--record`). Exit `0` PASS, `2` WARN (prose-only), `1` FAIL (missing file, `/tmp/` path, unpushed commit, out-of-scope edit, or `[BASE TEST EDITED]`). Smart merge-parent selection uses `p2` for upstream-into-branch merges and `p1` for feature-into-main; shared main checkouts isolate declared files only; 2 identical failure signatures flag a repeat stall.
- **Switch approach after stall, handle at entry & PDF/image cap (v0.8):** After 2 identical failures, rule out environment faults first, then restart cleanly (keeping hard constraints and verbatim Owner instructions; evaluation scripts live outside competing worktrees). Handle reminders inline at entry points (booking/rescheduling) instead of polling loops. For PDFs or long images, extract text first and inspect <=2 contact-sheet images per turn to avoid request timeouts.
- **Keep one consistent default model profile:** Avoid ad-hoc mid-flow model switching (switching models mid-run invalidates prompt caches and forces full-price input recomputation). Keep Bot defaults, routine automations, and workers on one consistent default profile, reserving optional `model`/`effort` overrides for rare low-frequency deep review/audit automations.
- **3-sentence briefing before touching core systems:** Before stopping background services, bulk-editing automations/configs, making large deletions/refactors, or changing core architecture (and whenever the Owner replies only "ok/yes" two turns in a row), state in 3 plain sentences: "(1) root cause, (2) protected areas left untouched, (3) one immediately visible change after editing," and wait for confirmation before proceeding.
- **Home chat is only for talking to the owner, decisions, and reassignment.** If a job needs more than about ten tool calls, dispatch a worker instead of continuing in Home. During the day, start a fresh chat when wrapping up a long thread or switching topics so history does not bloat.
- Check `orca orchestration worker-start --help` for current flags.

### Where to work (never let several writers share one folder)
- Workers that change code or several files: start them in a fresh working copy with `--worktree new-child`; do not occupy the main folder.
- Read-only research or bookkeeping: the main folder is fine (`--worktree current`).
- Before committing on the main branch: `git pull --rebase`, `git add` only your own files (never `git add -A`), and push right after committing. Do not let commits sit locally overnight.

### Global concurrency cap: 4 across both Bots
At most 4 workers may run at the same time; extra jobs wait. Do not each count your own. Count with:

```
orca orchestration worker-list --terminal-state active --json
```

Count only entries with `outcome` = `in_progress` and `liveness` = `live`. Note: without `--run`, running this inside a Bot chat lists only the Run bound to that chat, so it can undercount; `worker-guard` runs outside any chat and counts all. If the cap is reached, note the job as pending and dispatch on the next wake.

### Merge repetitive work
- Batches of similar items (dozens to look up, send, or edit): write one script and run it in bulk instead of one session per item.
- One task done in several waves (staged sending, staged checks): one script or one worker runs all waves; do not open a worker per wave.

## 2. Guard and audit (zero tokens)

Core principle: **a tiny script that costs no tokens decides whether there is anything to do; the AI is woken only if there is.** Orca's `--precheck` runs a command before each scheduled run: exit 0 wakes the AI, exit 1 skips. All guards in this kit work that way.

### Guard Patrol (Ops Guard's standing task, every 10 minutes)
`scripts/patrol.mjs` does three things itself and returns 0 (wakes Ops Guard) only for a new urgent item:
1. `worker-guard`: nudges a worker to wrap up after 45 minutes (once), force-stops it after 90 minutes and tells the Bot that dispatched it; if more than 4 run at once it tells the Bots not to add more. Add `"guard": {"softMin":45,"hardMin":90,"maxParallel":4}` to `config.json` to adjust. Attribution is by folder: workers inside `workRoot` belong to Work Chief, the rest to Ops Guard. Inspect the live worker board anytime with `node scripts/workers.mjs status` (add `--json` for scripts).
2. `home-rollover`: between 02:00 and 06:00, if a Bot's Home chat has been idle for 3+ hours and was last rolled over 7+ days ago, start a new Home chat (SOUL, memory, and items are untouched; the last few turns are saved to `state/prev-home-tail.md` in the Bot folder). `node scripts/home-rollover.mjs status` shows the current state.
3. `collab-audit --gate`: wakes Ops Guard only for new urgent findings, and not again for the same finding within 24 hours.

So in Orca's run history Guard Patrol is almost always "skipped". That is normal and costs nothing.

### Collaboration audit (Ops Guard, every Monday)
`node scripts/collab-audit.mjs` prints only problems that are new since the last run:

| Finding | Meaning | What to do |
|---|---|---|
| dup-t (urgent) | Both Bots hold an open item with the same task code | Keep one; cancel or reassign the other |
| guard / runaway / parallel (urgent) | Time-limit net broken, runaway worker, over the cap | Stop first, then file an item |
| ops-ext | Ops Guard owns an outreach-type item | Reassign to Work Chief |
| once-home | A one-off task runs in the Home chat | Switch to a new chat |
| once-grace | A one-off task has too long a missed-run grace | 15 for time-critical, 60 otherwise |
| chat-loop | A not-so-frequent scheduled task reuses one chat | Run in a new chat each time |
| wake-rate | An ungated task woke the AI too often in 7 days | Add a gate |
| reconcile | Duty sync passed its gate too often in 7 days | Check whether duty sections change constantly |

`--all` prints everything, `--urgent` only urgent findings, `--json` is for scripts.

### Four gates that save tokens
1. **Gate first.** For any new scheduled task, decide how it avoids waking the AI when there is no new input. The kit ships three gates in `scripts/gates.mjs`: `reconcile` (skip duty sync when duty sections and duty tasks are unchanged), `changed` (pass only if the workspace changed since the last pass), `window` (pass only inside a sending window), plus the existing workday gate `workday.mjs`. For anything else (for example "only when new messages arrive") write a small script the same way: exit 0 to pass, 1 to skip.
2. **Every recurring task runs in a new chat** (`--runs-in new`). Reusing one chat means re-sending the whole history on every call.
3. **Roll the Home chat over periodically**: see `home-rollover` above.
4. **Cost guard.** `collab-audit`'s wake-rate is the coarse version. For finer control, count runs in `orca automations runs` whose status is not `skipped_precheck` per task and warn at 3x the usual level; per-session token accounting depends on your AI tool and is not built in.

## 3. One-off tasks: use bot-once only

A one-off task a Bot creates itself (pre-meeting reminder, due-date recheck, scheduled send) runs in the Home chat unless `--runs-in` is given, and its missed-run grace defaults to 720 minutes, so after the computer wakes from sleep it replays long-stale reminders. Always use:

```
node scripts/bot-once.mjs --bot <Bot> --name <name> --at "2026-12-20 10:00" --prompt <text> [--urgent] [--send-window]
```

It always runs in a new chat; grace is 60 minutes, or 15 with `--urgent` (time-critical); `--send-window` runs only on workdays between 09:00 and 19:00 and skips (never replays) outside that window. Times use the timezone in `config.json`.

## 4. Items: dedupe, reassign, and fixing "created in the wrong place"

- **Cards, outbound & exit-code contract (v0.7/v0.8):**
  - Dedupe: `node scripts/bot-item-new.mjs --bot <self> --title <title> [--who <contact>]` (2/3/4-digit `T` codes, `Pxx-<ID>` sub-codes, and base `Pxx` + contact Reply dedup; `[Reminder]` bucket separation; exit **`3`** on same-Bot same-bucket match).
  - Structured approval cards: `node scripts/bot-card.mjs new <spec.json> [--fp-file <p>] [--fp-cmd <label=cmd>]` (one question per card, no checklists/jargon, verbatim history first, summary last, optional `undo`/`unverified`, commands in `exec`). Exit **`3`** = open duplicate, **`4`** = active L2 auto-execute rule (including `internal.small_reversible`, log with `trust-ladder.mjs log`), **`5`** = source fingerprint or `content_binding` mismatch (supports `--expect-hash`/`--check-spec`), **`6`** = real secret/token pattern blocked (`secret-guard.mjs`, zero echo).
  - Side-effecting outbound: `node scripts/outbound-guard.mjs run` (4-state idempotent ledger; unknown/timeout exits **`4`** until `reconcile --probe-cmd` runs; secret match exits **`6`**). See [reliability.en.md](reliability.en.md).
- **Ledgers, WIP & decay gates (v0.7/v0.8):** run `duty-ledger.mjs impact` before pausing initiatives; manage WIP caps with `wip-guard.mjs check/admit/park/unpark` (`wip_pool: parked` mutes routine reminders while exempting hard `due`; `admit` enforces one-in-one-out and exemption protection with exit `2`); attach `decay:<key>` in templates to back off idle tasks; inspect `rearview.mjs anomalies --days 7`.

### Layered Troubleshooting Table (Iron Rule)
| Layer | Trace first | Root fix (scripts first, prompts last) |
|---|---|---|
| Layer 1: Permission & shell gates | `state/gates.log`, `state/trust-ladder-log.jsonl`, `secret-guard.mjs` exit `6` | Tighten gate conditions, update `trust-ladder` (demote on first error) |
| Layer 2: Verification & terminal state | `worker-accept.mjs`, `state/bot-card/<id>.json`, `state/action-ledger.json` | Fingerprints & content binding (exit `5`), reconcile-first outbound (exit `4`), baseline-test guard |
| Layer 3: Dependencies & source of truth | `duty-ledger.mjs audit`, `opt-ledger.mjs due`, `rearview.mjs anomalies` | Fix ledger deps, realign drift to single source of truth, require baseline before tuning |
- **Reassign:** if the job belongs to the other Bot, do not do it yourself: `orca bot item reassign <id> --to bot:<name> --note <summary>`. The sender tells the owner "handed to X, follow the item" with the item link, not a link to the other Bot's chat. The receiver writes the result, runs `orca bot item done`, then `node scripts/bot-duty.mjs tell --from <self> <sender> "Item N done: <one line>"`. If the owner must decide, the receiver files the approval item; do not hand it back. Split of duties: machine and Orca-task problems belong to Ops Guard; who to contact, what to say, and project progress belong to Work Chief.
- **Fixing the wrong place:**
  - Wrong Bot: **do not start work**; file an item and `reassign` it to the right Bot (or the owner), and reply that it was handed over.
  - Task created in the wrong project: create a new task in the right project with `ws.mjs new-task`, move the content, write "moved to Txx" at the top of the old card, and archive it with `ws.mjs finish-task`; for items that mention the old task code, use `bot-duty tell` to ask the owning Bot to retitle or reassign them. (The kit manages one workspace; if you have several repos, do the same steps by hand and leave a pointer in the old card so you never keep two live copies.)
  - Two Bots each filed an item for the same job: keep the earlier one and `orca bot item cancel` the other with "duplicate, see #N".
- **`bot-duty tell`** makes a Bot pick something up in a new chat. It defaults to a new chat (do not keep waking an ever-growing Home chat), so the message must be self-contained (item number and full commands included); use `--home` only when you truly need Home context. A missed tell is replayed within 10 minutes only, and the task name carries seconds plus a random suffix to avoid name clashes.

## 5. Where memory lives

Every time Orca wakes a Bot it injects `MEMORY.md` and everything under `memory/` into the conversation, so:
- `MEMORY.md`, `memory/`: only facts needed on every wake, one line each, dated.
- `playbooks/`: handbooks used by one scheduled task only (deadline check rules, alert rules, next-action card rules). Not injected automatically; read when the task prompt names them.
- `state/`: per-day dedup baselines and reminder logs (`reminded-*.md`), plus the Home-chat tail saved before a rollover.
- `retired/`: handbooks of finished projects.

## 6. Checks that produce actions

A check should not only report. For items that can be pushed forward, attach one next action and file one approval item; the owner approves before anything runs. One action per card, at most 5 cards per Bot per run, every card self-contained, anything external approved first. The full rules are in the Bot's `playbooks/action-cards.md`.

## 7. Optional: several computers taking turns as the duty machine (advanced)

Bots and automations exist only on the computer that created them. To "hand over to another computer" you need a single "duty machine switch" that every machine can read (for example a file in the workspace repo). The first segment of each automation's precheck checks whether this machine is the duty machine and skips otherwise; after a switch, open items left on the old machine must be recreated on the new one. This is advanced and not built into the kit; if you want it, ask your AI to design it around your machines and walk through it under `--dry-run` first.
