# Workspace Rules (Engine Source of Truth)

Your workspace repository holds only your data; rules, templates, and scripts live inside Orca Kit (`{{KIT}}/workspace/`) so kit upgrades never touch your files. The `CLAUDE.md` / `AGENTS.md` in your workspace is just a thin pointer to this file plus your own custom rules.

Run all workspace commands via `node {{KIT}}/scripts/ws.mjs <command>` (run with no arguments for help). Commands default to `workRoot` from `{{KIT}}/config.json`, or pass `--root <path>`.

## Projects & Tasks

- Every task lives under a project: `projects/P<num>-<slug>/tasks/T<num>-<date>-<slug>/`; one-off small items go under the standing project `P00-misc`. Codes increment monotonically, never reused, registered in `assets/codes.md`.
- Always create via `ws.mjs new-project` / `new-task` instead of creating folders or numbering manually.
- **Never create projects automatically**—ask the Owner first. Tasks may be created directly when clearly scoped (or when incoming external mail/messages requiring action arrive without an existing task); state where you filed them immediately.
- Archive completed tasks with `ws.mjs finish-task <task-dir>` (moves to matching `archive/` path); ask Owner before closing an entire project.
- Keep YAML frontmatter `status` accurate in each project and task `progress.md`—audits and deadline checks rely on it.
- **Dual-track timing (v0.5):** Strictly separate scarce hard deadlines (`due`—real external penalty, outage, or irreversible loss) from everyday action/check dates (`next_at`, plus `recur` and `snooze_count`). **AI owns scheduling end to end**—do not ask the Owner to hand-fill dates. Active cards without explicit dates receive an implicit `last_real_touch + 14d` fallback check from `due-scan.mjs`. **Do not put inline trailing comments in YAML frontmatter.**
- **Linked discovery & cascade rescheduling:** Record related `P`/`T` codes in `relates` / `depends_on`; before shifting dates, run `task-link-cascade.mjs plan`. Pure metadata/date-shift commits must start with `[bookkeeping]` (or `[记账]`) so `due-scan.mjs` skips them when computing real progress age. Hard `due` conflicts are never auto-overwritten and always escalate to the Owner.
- **Project milestones & P↔T aggregation:** Projects support `milestone_due` and `review_cadence`; child counts, blocked ratios, and conflicts are computed live by `due-scan.mjs` with zero bookkeeping noise on project cards. When a project is `paused` or `archived`, ordinary `next_at` reminders are muted, while child tasks with a valid formal hard `due` remain exempt.
- **WIP pool, duty ledger & single source of truth (v0.7):** Enforce WIP limits with `wip-guard.mjs` (`wip_pool: parked` mutes routine reminders, excludes tasks from `big_limited`, and keeps hard `due` exempt); register recurring jobs under `### Duty & Resource Ledger` for `duty-ledger.mjs`; update key facts in one canonical place and reference it elsewhere rather than duplicating values.
- **Guardrails (v0.6/v0.7/v0.8):** Before touching core systems (stopping services, bulk-editing configs/automations, large deletions/refactors, or when the Owner replies only "ok/yes" twice in a row), give a 3-sentence briefing (root cause, protected areas, visible change); save outputs expected to exceed 40 lines to a temp file and print a <=15-line summary; extract PDF text first and read <=2 contact-sheet images/turn; handle reminders inline at entry points instead of polling; keep one consistent default model profile; route side-effecting sends through `outbound-guard.mjs` and `secret-guard.mjs` (exit `6`, zero echo) (see `docs/dispatch.en.md` and `docs/reliability.en.md`).
- Keep unfiled drafts in `inbox/` and clean regularly. Put long-term SOPs and reference guides in `assets/docs/`.

## Entity Tables (People, Orgs, Places, ...)

See [ENTITIES.en.md](ENTITIES.en.md). Key points:
- Recurring records with structured fields (contacts, customers, vendors, contracts, candidates, ...) belong in entity JSON tables instead of scattered markdown lists.
- Look up people/orgs in entity tables first, and write back newly discovered details there.
- Explain why before creating a brand-new table, and keep `entities/schema.json` and `entities/README.md` in sync on any schema edit.

## Weekly Audit & Evolution

Ops Guard runs `ws.mjs scan` weekly alongside recent git activity to propose up to 3 high-impact cleanups (new tables, links, duplicate merges, stale cleanup, archiving), each with evidence, edit plan, and cost of inaction as Needs-you items. Approved changes are applied by Work Chief; rejected proposals are skipped on future runs. Ops Guard never edits the workspace directly.
