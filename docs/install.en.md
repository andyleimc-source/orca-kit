# Installation & Operations Reference

See [AGENTS.en.md](../AGENTS.en.md) for the installation flow. This document holds runtime details Bots consult during daily operation.

## File Locations

| Item | Path |
|---|---|
| Kit scripts, docs, templates, workspace engine | `~/.orca-kit/` (refreshed on install/upgrade) |
| Config | `~/.orca-kit/config.json` (owner, workRoot, lang, timezone, workdayMode) |
| Ops Guard logs | `~/.orca-kit/ops/` (git-managed, untouched on upgrade) |
| Bot home folders | `~/.orca/bots/<dir>/` (matched by `bot.json` `name`; edit `SOUL.md`, `MEMORY.md`, `memory/` only—`AGENTS.md`, `CLAUDE.md`, `bot.json` are Orca-managed) |

## Duty Sync

Work Chief runs this daily at 07:50, or trigger manually via `node ~/.orca-kit/scripts/bot-duty.mjs sync "Work Chief"`.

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
   - Use `--runs-in chat` for hourly or denser schedules; use `new` otherwise.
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

- Decisions for Owner: `orca bot item add --title "<T-code or short line>" --description "<context, options, recommendation>" --done-means "<criteria>"`. Prefix task-related items with their `T`-code (e.g. `T12 Reply draft: Name · Channel`) so the Owner can reply by number.
- Reassign: `orca bot item reassign <id> --to bot:<name> --note "<key context>"`, and tell the Owner which item tracks progress.
- On completion: `orca bot item comment`, `orca bot item done`, then `node ~/.orca-kit/scripts/bot-duty.mjs tell --from "<me>" "<sender>" "Item <N> done: <one-line summary>"`.
- If the Owner approves verbally in another chat while an item remains `Needs you`, relay via `bot-duty.mjs tell`.

## Heavy Work

Bot turns run inside Bot home directories without project-level rules. Delegate code changes or large doc writes via:
```
orca orchestration worker-start --spec "<task and report requirements>" --agent <agent> --worktree path:<project-dir>
```

## Memory

- Append: write one dated line directly to `MEMORY.md`.
- Remove: `orca bot memory forget --bot "<name>" --fact '<exact line>'` (single quotes; escape `'` as `'\''`). Manual deletions are restored by Orca.
- Never store passwords or secrets—only where they are stored.
