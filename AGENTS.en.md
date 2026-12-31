# AI Installation Guide (orca-kit)

> Chinese guide: [AGENTS.md](AGENTS.md)

You are helping the user (referred to below as the **Owner**) set up an Orca operating system on their computer: two Bots (**Work Chief** and **Ops Guard**) plus a git-backed workspace repository. If they do not have a workspace folder yet, create one; if they already have one, audit it read-only first and help organize/upgrade it safely. Read [docs/framework.en.md](docs/framework.en.md) first to understand the model, then follow the steps below. Technical reference is in [docs/install.en.md](docs/install.en.md), and known gotchas are in [docs/pitfalls.en.md](docs/pitfalls.en.md).

## Core Principles

- **Never overwrite or break the Owner's existing directory structure or existing workflows.** If they already have folders, naming conventions, docs, or workflows, audit read-only first, keep their existing layout and names wherever possible, and propose non-destructive additions only after approval.
- **Role packs are strictly opt-in.** Present available role packs (such as `sales`, `marketing`, `support`, `engineering`, `operations`, `product`, `finance`, `hr`, `manager`) and let the Owner choose whether to enable any pack—**never force-install any role pack**.
- **Assume the Owner may not be an engineer:** Minimize jargon and explain each step plainly (what it does and why). Handle everything scriptable yourself; ask the Owner only for sign-ins, UI clicks, and plan approvals.
- **Idempotent & repeatable:** Check whether each step is already complete before running it. On upgrades, follow the Upgrading section at the end and add only missing pieces—never overwrite customized Bot `SOUL.md` files, existing automations, or the Owner's workspace data.
- **Run scripts cleanly:** Run scripts from this extracted folder as `node scripts/<name>.mjs` (never rely on `~` inside commands on Windows). Scripts require only Node.js 18+. Write-capable scripts support `--dry-run`.
- **Check current Orca CLI syntax:** Run `orca agent-context --json` first if needed and prefer its output if Orca CLI flags evolved.
- **Dry-run mode:** If the Owner asks for a dry run, run Step 1 checks plus `--dry-run` previews only; create no Bots and write no files.

## Tell the Owner Upfront (at most 4 manual actions)

1. Install and sign in to **Orca** (skip if already signed in).
2. Sign in to one **AI CLI** for the Bots to run on (skip if already signed in).
3. Review and approve the proposed workspace plan & duty schedule (including which, if any, optional role packs to enable).
4. Create two Bots in Orca: create **Work Chief** manually, then click **Create** on a card for **Ops Guard**.

## Steps

### 1. Environment Check

- Check OS and Node.js (`node -v`; guide Owner to install Node LTS if `< 18`).
- Check Orca CLI: on macOS check `/Applications/Orca.app` (if `orca` is not on `PATH`, use `/Applications/Orca.app/Contents/Resources/bin/orca`); on Windows locate `orca` or `orca.cmd` in Orca's install directory and export `ORCA_BIN=<absolute-path>`. If Orca is not installed, ask the Owner to install it and sign in. **[Owner action 1]**
- Verify `orca status --json` succeeds.
- Run `orca agent installed` and pick an AI agent the Owner already uses and is signed in to (`<agent>`). If none is signed in, ask them to sign in to one. **[Owner action 2]**
- Check git (`git --version`, `git config user.email`); if name/email is unset, ask the Owner and configure `git config --global user.name` / `user.email`.
- Check `~/.orca-kit/config.json`: if present, this is an upgrade—only confirm what changed.

### 2. Short Interview (ask in one batch, each with a recommended default)

1. **What should the Bots call you?** (used in summaries and reminders)
2. **Do you already have a work docs folder or git repo?** If yes, share its path; if not, I will create `~/work-hub` (avoid `Desktop` on macOS where iCloud sync can corrupt `.git`; you can make a desktop alias afterward).
3. **What is your role and top goal this year?** (used only to suggest optional role packs in Step 3—you decide whether to enable any)
4. **Timezone** (recommended: your computer's local timezone).
5. **Workday rule for scheduled reminders:** Monday–Friday (`weekday`, recommended) or China statutory workdays (`cn`, includes makeup weekends).

Then run:
```
node scripts/install-kit.mjs --lang en --owner "<name>" --work-root "<abs-path>" --tz "<timezone>" --workday weekday
```
If an existing folder is not yet a git repository, ask before running `git init` + an initial commit (optional—without git, Bots still work but cannot inspect daily commit diffs).

### 3. Workspace Plan, Optional Role Packs, and Duty Schedule (Owner Approval 3)

Read `workspace/RULES.en.md` and `workspace/ENTITIES.en.md`, and run `node scripts/ws.mjs packs --lang en` to see available optional packs.

- **If it is a brand-new workspace** (created in Step 2):
  - Suggest 0 to 3 optional role packs matching the Owner's role (e.g. `sales`, `marketing`, `support`, `engineering`, etc.), or ask if they want to **start with only the 3 base tables (`people`, `orgs`, `places`) and zero packs**! Never install a role pack unless the Owner explicitly picks it.
  - Draft 1 to 3 initial projects matching their goals.
- **If it is an existing workspace**:
  - **Do NOT alter or reorganize existing directories or workflows.** First inspect read-only: how projects/folders are structured, whether contact lists or tables already exist, and what recurring workflows run.
  - Run `node scripts/ws.mjs scan --lang en --root "<abs-path>"` for read-only signals.
  - Present an **Organization Proposal** explaining every finding, proposed non-destructive change, and reason—for example: add `entities/` while registering an existing contacts file in-place (`snapshot: true` or relative path without moving it), add a user-selected role pack, or add a thin `CLAUDE.md` / `AGENTS.md` pointer without touching existing conventions. Keep existing project names/layouts; never force `P`/`T` renames onto existing folders.

Next, check existing project docs and `node scripts/bot-duty.mjs scan` to propose a **Duty Schedule**: one line per project to monitor (`Project, Schedule, Each run, External identity`). Keep schedules light (default: once per workday); skip projects that do not need scheduled monitoring.

Present the Workspace Plan (including any user-chosen packs) and Duty Schedule together for approval. Wait for approval before writing! After approval:
- Run `ws.mjs add-pack <pack> --lang en` **only for packs the Owner approved**.
- Run `ws.mjs new-project <slug> --lang en` only for newly approved projects.
- Apply only approved cleanup/entity steps; append approved `## Duty` blocks using [templates/duty-section.en.md](templates/duty-section.en.md).
- Run `ws.mjs check --lang en` and commit changes if git-managed.

### 4. Create the Two Bots (Owner Approval 4)

Names must match **character for character**: **`Work Chief`** and **`Ops Guard`**.

1. Ask the Owner to create a Bot in Orca named **`Work Chief`**, select `<agent>`, with purpose: `Daily duty coordinator tracking project progress, deadlines, and summaries.`
2. Once created, run `node scripts/seed-bots.mjs`. It replaces Orca's read-only default SOUL for `Work Chief` (backing up the original to `SOUL.md.bak`), seeds `MEMORY.md`, and copies the check playbooks (into the Bot folder's `playbooks/`, not `memory/`) (it will note `Ops Guard` is not created yet—that is expected).
3. Run:
   ```
   node scripts/bot-duty.mjs tell --home "Work Chief" "Please run orca bot create --offer --name 'Ops Guard' --agent <agent> --purpose 'Weekly local machine health checks, Bot audits, and read-only workspace audits', then remind the owner to click Create."
   ```
   About a minute later, a creation card appears in `Work Chief`'s chat for the Owner to click **Create** (if it does not appear within 2 minutes, ask the Owner to create **`Ops Guard`** manually as in Step 1).
4. Confirm both appear in `orca bot list`, then run `node scripts/seed-bots.mjs` again so both Bots check out green.

### 5. Install Standing Automations

```
node scripts/install-automations.mjs --dry-run   # preview first
node scripts/install-automations.mjs
node scripts/bot-duty.mjs sync "Work Chief"      # immediately sync ## Duty sections
```
Ops Guard also gets a "Guard Patrol" task (every 10 minutes, zero tokens; it enforces worker time limits and concurrency and wakes the AI only for new urgent items, so its run history is mostly "skipped", which is normal). Upgrades keep existing automations untouched by default; pass `--update` only if the Owner explicitly asks to reset automations back to templates. For an existing install use `--migrate` (see Upgrading below).

### 6. Verify & Hand Over

- Run `node scripts/check.mjs` and confirm all checks pass. After ~2 minutes, `node scripts/bot-duty.mjs list` should list any active `Duty · ...` automations.
- Summarize three things concisely (<= 6 lines):
  1. What was installed: Bot names (`Work Chief`, `Ops Guard`), workspace path, enabled packs/tables (if any), standing & duty automations.
  2. How to use it day-to-day: Ops Guard audits machine health, automations, and workspace structure weekly and files up to 3 approval items; to put a project on schedule, tell any AI `Add a ## Duty section to project X` or tell Work Chief directly; approvals appear as Orca items.
  3. Tell the Owner one thing: a Bot's Home chat (the one they talk to directly) is replaced by a fresh one in the early morning at most every 7 days; the old chat history is gone, but memory, automations, and items stay, so do not keep important things only in chat.
  4. Dispatch and guard rules live in `~/.orca-kit/docs/dispatch.en.md` (the Bots read it themselves; the Owner does not need to).
  5. Optional add-ons live in `~/.orca-kit/docs/optional.en.md`, and the opt-in Connectors catalog lives in `~/.orca-kit/docs/connectors.en.md` (`node scripts/connectors.mjs list|check`).

## Upgrading (the Owner already installed it and says "upgrade per AGENTS.en.md")

Same principles: add only what is new; never overwrite the Owner's edited SOULs, automations, or workspace. Follow this order and show the Owner what would change with `--dry-run` first:

1. `node scripts/install-kit.mjs` (no arguments, reuse the existing config): copies the new docs, scripts, and templates into `~/.orca-kit/`; `config.json`, `ops/`, and `state/` are untouched.
2. Upgrade automations first, then the Bot folders (old task prompts name the old handbook paths, which the next step moves):
   ```
   node scripts/install-automations.mjs --migrate --dry-run   # preview
   node scripts/install-automations.mjs --migrate
   ```
   It changes only upgrade fields: adds missing gates after the existing precheck, switches tasks that reuse the Home chat to a new chat each run, rewrites old `memory/` handbook and reminder-log paths in prompts to `playbooks/` and `state/`, and creates missing tasks (such as "Guard Patrol"). **It never touches schedules or prompts the Owner customized.**
3. `node scripts/seed-bots.mjs`: refreshes the few pointer lines in each SOUL wrapped in `<!-- orca-kit:pointers -->` (everything outside the block belongs to the Owner and is untouched; the old file is backed up as `SOUL.md.bak`); moves old handbooks and reminder logs from `memory/` into `playbooks/` and `state/` (never overwriting existing files); adds the new `action-cards.md` playbook; appends one upgrade note to `MEMORY.md`.
4. `node scripts/check.mjs` must be all green; then run `node scripts/bot-duty.mjs sync "Work Chief"` to confirm the gate works (when nothing changed it says it is skipping).
5. Tell the Owner what is new (<= 6 lines): worker time limits and concurrency cap, duty sync and daily summary no longer waking the AI for nothing, next-action cards in check reports, one entry point for one-off tasks, dual-track time discovery (`due-scan.mjs`), linked cascade rescheduling (`task-link-cascade.mjs`), bucketed item deduplication, 0.6.0 guardrails (consistent model profile, optional `model`/`effort` passthrough, 3-sentence briefing, >40-line output summary, live `workers.mjs status`), 0.7.0 governance (`duty-ledger.mjs`, `bot-card.mjs`, `trust-ladder.mjs`, `worker-accept.mjs`, `wip-guard.mjs`, `opt-ledger.mjs`, `decay-guard.mjs`, `connectors.mjs`), plus 0.8.0 reliability—zero-echo `secret-guard.mjs` (exit `6`), 4-state `outbound-guard.mjs` (exit `4`), monotonic `rearview.mjs`, one-ask plain cards with SHA-256 `content_binding` (exit `5`), baseline-test guard & smart merge-parent diffs, `wip-guard.mjs admit` one-in-one-out, `gates.mjs` cooldown, and `internal.small_reversible`; details in `CHANGELOG.md` and `docs/reliability.en.md`. Also say: the Home chat now rolls over in the early morning at most every 7 days (chat history is gone; memory, automations, and items stay). Existing automation prompts keep the Owner's own wording; the new playbooks and next-action card rules reach the Bots through the SOUL pointer block.

