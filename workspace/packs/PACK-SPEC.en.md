# Role Pack Specification

A role pack bundles typical entity tables, project templates, and recurring cadences for a job function. Packs are strictly **opt-in**: enable only the pack(s) the Owner chooses (multiple packs can be combined, e.g., `manager` + `sales`). Built-in packs live here; for uncovered roles (procurement, legal, admin, etc.), generate a custom pack directly in the Owner's `entities/` without modifying Orca Kit.

## Two Files per Pack

- `pack.json`: `{ "name", "label", "label_en", "tables": { ... } }` matching `entities/schema.json` format. Running `node {{KIT}}/scripts/ws.mjs add-pack <pack> --lang en` merges its tables into `schema.json` and creates empty JSON files without overwriting existing tables.
- `PACK.en.md` (and `PACK.md`): concise guide with four sections:
  1. **Who it fits**: one sentence.
  2. **Entity tables**: one line per table explaining purpose and links to base tables (`people`, `orgs`, `places`).
  3. **Common project types**: recurring project slugs and key sections for `plan.md`.
  4. **Cadence**: daily/weekly/monthly/quarterly routines written ready to turn into `## Duty` blocks.

## Design Rules

- Keep packs lean: 2–4 tables per pack. Reuse base `people`, `orgs`, `places` via `ref` rather than duplicating contact tables.
- Keep fields minimal (require only `name` or `title`). Link long logs via `doc`.
- Mark actionable due/expiry dates with `"remind": true`.
- Keep each 3-letter ID prefix unique across all packs.
