# Workspace Rules (Engine Source of Truth)

Your workspace repository holds only your data; rules, templates, and scripts live inside Orca Kit (`{{KIT}}/workspace/`) so kit upgrades never touch your files. The `CLAUDE.md` / `AGENTS.md` in your workspace is just a thin pointer to this file plus your own custom rules.

Run all workspace commands via `node {{KIT}}/scripts/ws.mjs <command>` (run with no arguments for help). Commands default to `workRoot` from `{{KIT}}/config.json`, or pass `--root <path>`.

## Projects & Tasks

- Every task lives under a project: `projects/P<num>-<slug>/tasks/T<num>-<date>-<slug>/`; one-off small items go under the standing project `P00-misc`. Codes increment monotonically, never reused, registered in `assets/codes.md`.
- Always create via `ws.mjs new-project` / `new-task` instead of creating folders or numbering manually.
- **Never create projects automatically**—ask the Owner first. Tasks may be created directly when clearly scoped (or when incoming external mail/messages requiring action arrive without an existing task); state where you filed them immediately.
- Archive completed tasks with `ws.mjs finish-task <task-dir>` (moves to matching `archive/` path); ask Owner before closing an entire project.
- Keep YAML frontmatter `status` accurate in each project and task `progress.md`—audits and deadline checks rely on it.
- Keep unfiled drafts in `inbox/` and clean regularly. Put long-term SOPs and reference guides in `assets/docs/`.

## Entity Tables (People, Orgs, Places, ...)

See [ENTITIES.en.md](ENTITIES.en.md). Key points:
- Recurring records with structured fields (contacts, customers, vendors, contracts, candidates, ...) belong in entity JSON tables instead of scattered markdown lists.
- Look up people/orgs in entity tables first, and write back newly discovered details there.
- Explain why before creating a brand-new table, and keep `entities/schema.json` and `entities/README.md` in sync on any schema edit.

## Weekly Audit & Evolution

Ops Guard runs `ws.mjs scan` weekly alongside recent git activity to propose up to 3 high-impact cleanups (new tables, links, duplicate merges, stale cleanup, archiving), each with evidence, edit plan, and cost of inaction as Needs-you items. Approved changes are applied by Work Chief; rejected proposals are skipped on future runs. Ops Guard never edits the workspace directly.
