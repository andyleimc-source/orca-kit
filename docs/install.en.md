# Installation & Operations Reference

See [AGENTS.en.md](../AGENTS.en.md) for the installation flow. This document holds runtime details Bots consult during daily operation.

## File Locations

| Item | Path |
|---|---|
| Kit scripts, docs, templates, workspace engine | `~/.orca-kit/` (refreshed on install/upgrade) |
| Config | `~/.orca-kit/config.json` (owner, workRoot, lang, timezone, workdayMode) |
| Gate and guard state and logs | `~/.orca-kit/state/` (`gates.json`, `gates.log`, `worker-guard.json`, `collab-audit.json`, `bot-card/`, `trust-ladder.json`, `trust-ladder-log.jsonl`, `decay-guard.json`, `action-ledger.json`, `rearview.jsonl`, `worker-accept-history.jsonl`; untouched on upgrade) |
| Ops Guard logs | `~/.orca-kit/ops/` (git-managed, holds `optimizations.json`, untouched on upgrade) |
| Bot home folders | `~/.orca/bots/<dir>/` (matched by `bot.json` `name`; edit `SOUL.md`, `MEMORY.md`, `memory/` only—`AGENTS.md`, `CLAUDE.md`, `bot.json` are Orca-managed. `playbooks/` (check handbooks), `state/` (dedup baselines) and `retired/` (finished-project handbooks) are added by this kit; Orca does not inject them, they are read only when a task prompt names them) |

## Duty Sync

Work Chief runs this daily at 07:50, or trigger manually via `node ~/.orca-kit/scripts/bot-duty.mjs sync "Work Chief"`. The task has a gate (`gates.mjs reconcile`): the AI is not woken when duty sections and duty tasks are unchanged; `bot-duty sync` goes through the same gate, add `--force` to override.

1. Run `node ~/.orca-kit/scripts/bot-duty.mjs scan` to list all `## Duty` blocks in `{{WORK_ROOT}}` (skips `archive/`), filtering to `Owner: Work Chief`. Ignore archived or completed projects.
2. Create one automation per schedule entry named `Duty · <project-short> · <schedule-label>` (e.g., `Duty · website-refresh · Workdays 09:30`), with prompt: `Follow the ## Duty rules in <absolute-doc-path> for this run.`
3. Command template:
   ```
   orca automations create --bot "Work Chief" --name "Duty · <project> · <schedule>" \
     --trigger "<5-field cron>" --timezone <config.timezone> --runs-in new --results-to chat \
     --prompt "Follow the ## Duty rules in <doc-path> for this run." \
     [--precheck "\"<node-path>\" \"<abs-path-to-workday.mjs>\""]
   ```
   - Add `--precheck` using absolute `node` and `~/.orca-kit/scripts/workday.mjs` paths from `config.json` when the schedule specifies workdays.
   - Always `--runs-in new` (clean context every run). A reused chat keeps growing and makes every call costlier; exceptions only when a task really must continue the Home conversation.
4. Use `orca automations edit <id>` when schedule/prompt changes, and `orca automations remove <id>` when archived or removed.
5. **Only manage automations prefixed with `Duty · `**. Never modify standing or one-off automations.
6. Report changes concisely in chat; if unchanged, output only `NO_REPLY`.

## Writing `## Duty` Sections

Format in `templates/duty-section.en.md`:
- Keep `Each run:` short (file/skill pointers only; keep rules in project docs).
- External actions default to approval-first; loosening requires `Approved by Owner YYYY-MM-DD`.
- To adjust cadence or stop watching a project, edit `## Duty` and run `bot-duty.mjs sync`—never edit Bot `SOUL.md`.

## Health Check (Ops Guard)

- Run `node ~/.orca-kit/scripts/health.mjs` for a read-only snapshot.
- Autonomous actions: clean rebuildable caches (`~/.npm/_cacache`, clear cache subfolders under `~/.cache`, Xcode `DerivedData`) and confirmed parentless orphan CLI processes.
- Forbidden actions: deleting user files, touching active apps/sessions, force-killing foreground GUI apps, stopping OS services, changing OS permissions.
- Uncertain items: file a Needs-you Bot item with what it is, disk/RAM impact, and one recommended action.
- Log results to `~/.orca-kit/ops/YYYY-MM.md`, store issue fingerprints in `ops/fingerprints.md`, and commit inside `ops/`.

## Workspace Audit (Ops Guard)

Rules live in `~/.orca-kit/workspace/RULES.en.md` and schema rules in `workspace/ENTITIES.en.md`.
- `node ~/.orca-kit/scripts/ws.mjs scan --json` detects schema validation errors, duplicate records, similar markdown tables, scattered contacts, stale projects/tasks, and inbox backlog.
- Supplement script signals by reading the last 14 days of git commits in `{{WORK_ROOT}}` to spot recurring people, orgs, or contracts across >=3 projects, or check if the Owner might benefit from an optional role pack (`ws.mjs packs`—never auto-install without asking).
- Propose at most 3 high-impact items per week across five categories: create table, add link, merge duplicates, clean stale data, archive finished work. Each item lists evidence, edit plan, and cost of inaction, and is reassigned to Work Chief.
- Record rejected proposals in `ops/workspace-rejected.md` so they are not repeated unless evidence doubles.

## Items & Cross-Bot Reassignment

- Before filing, run `node ~/.orca-kit/scripts/bot-item-new.mjs --bot <self> --title "<title>" [--who <contact>]` (supports `T` codes, `Pxx-<ID>` sub-codes, and base `Pxx` + contact Reply dedup). Issue formal approval cards via `node ~/.orca-kit/scripts/bot-card.mjs new <spec.json>` (one ask per card, no checklists/jargon, verbatim quotes first, summary last, optional `undo`/`unverified`; fingerprints & `content_binding` exit `5`; `secret-guard.mjs` exits `6` zero echo; active L2 rules exit `4`).
- Governance & reliability helpers: `duty-ledger.mjs check/impact/audit`, `wip-guard.mjs check/admit/park/unpark` (one-in-one-out & exemption protection), `opt-ledger.mjs add/due/close`, `outbound-guard.mjs` (4-state idempotent sends, reconcile exit `4`), and `rearview.mjs` (closed-vocabulary monotonic failure footprints).
- Worker acceptance: require `[RECEIPT]` blocks and verify with `node ~/.orca-kit/scripts/worker-accept.mjs check --receipt-file <path> --repo <dir>` (files, pushed commits, scope prefixes, smart merge-parent diff, and baseline-test tampering guard).

- Decisions for Owner: `orca bot item add --title "<T-code or short line>" --description "<context, options, recommendation>" --done-means "<criteria>"`. Prefix task-related items with their `T`-code (e.g. `T12 Reply draft: Name · Channel`) so the Owner can reply by number.
- Reassign: `orca bot item reassign <id> --to bot:<name> --note "<key context>"`, and tell the Owner which item tracks progress.
- On completion: `orca bot item comment`, `orca bot item done`, then `node ~/.orca-kit/scripts/bot-duty.mjs tell --from "<me>" "<sender>" "Item <N> done: <one-line summary>"`.
- If the Owner approves verbally in another chat while an item remains `Needs you`, relay via `bot-duty.mjs tell`.

## Heavy Work

Bot turns run inside Bot home directories without project-level rules. Delegate code changes or large doc writes via:
```
orca orchestration worker-start --spec "<task and report requirements>" --agent <agent> --worktree path:<project-dir>
```
Dispatch rules (one job per session, spec with goal/constraints/acceptance, stop after 40 minutes or 150 calls, a separate working copy for code changes, at most 4 workers at once across both Bots, one script for repetitive batches) are in `docs/dispatch.en.md`. Guard Patrol (Ops Guard) nudges and stops overtime workers automatically.

## Guard Patrol and Collaboration Audit (Ops Guard)
- Guard Patrol runs every 10 minutes through the gate script `scripts/patrol.mjs`: worker nudges and stops, early-morning Home rollover. It wakes you only on a new urgent finding; when woken, run `node ~/.orca-kit/scripts/collab-audit.mjs --urgent --all` and handle each item.
- The weekly Bot audit starts with `node ~/.orca-kit/scripts/collab-audit.mjs` (prints new problems only). See `docs/dispatch.en.md`, Guard and audit.
- Always create one-off tasks with `node ~/.orca-kit/scripts/bot-once.mjs`.

## Memory

- Append: write one dated line directly to `MEMORY.md`.
- Remove: `orca bot memory forget --bot "<name>" --fact '<exact line>'` (single quotes; escape `'` as `'\''`). Manual deletions are restored by Orca.
- Never store passwords or secrets—only where they are stored.
- Where things live: `MEMORY.md` and `memory/` are injected in full on every wake, so keep only facts needed every run; check handbooks go in the Bot folder's `playbooks/`; dedup baselines such as reminder logs in `state/`; handbooks of finished projects in `retired/`.
- **Nightly memory tidy-up:** Orca's built-in nightly tidy-up discards the entire run if net new lines exceed 6 (without advancing its cursor) and auto-disables after 10 consecutive failures. Keep it nightly rather than weekly, and put project-specific decisions in `playbooks/` instead of piling them into `MEMORY.md`.
