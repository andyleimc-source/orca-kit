# Entity Table Specification

No database required. Store one entity type per JSON file under `entities/`, indexed by `entities/schema.json` (used by `ws.mjs check`) and described in plain words in `entities/README.md`. Git tracks every diff cleanly and any AI can read/edit directly. Consider SQLite only if a table exceeds several thousand rows.

## Schema Registry: `entities/schema.json`

Each entry under `tables` uses a plural key (e.g. `people`):
- `file`: path relative to workspace root (existing legacy files can be registered in-place without moving them).
- `prefix`: unique ID prefix (`PER`, `ORG`, `PLC` for base tables; unique 3-uppercase-letter codes for packs/custom tables).
- `label`: human display name. `purpose`: one-sentence purpose. `pack`: pack name (`base` for starter tables).
- `fields`: `{ fieldName: { "label": "...", "required": true/false, "ref": "target_table", "remind": true } }`. `ref` links to another table's IDs; `remind` includes that date field in deadline checks.
- `snapshot: true`: read-only external snapshot (e.g. non-array export from another tool); registered for discovery and skipped during strict array validation.

## Record Format

JSON array, one object per record:
- `id`: `<PREFIX>-<3+ digits>`, e.g., `ORG-012`, never reused.
- Reference fields store target `id` (string or array), named after the target table (`org`, `people`, etc.).
- Dates must use `YYYY-MM-DD`, with field names ending in `_date` (e.g., `renew_date`, `next_followup_date`); fields with `remind: true` trigger Work Chief deadline alerts.
- Keep long prose (call notes, detailed profiles) out of JSON: use `doc` pointing to a markdown file (e.g., `entities/docs/ORG-012.md`), appending chronologically.
- Never store passwords or secrets.

## Validation

Run `ws.mjs check` after editing tables to verify unique IDs, valid foreign refs, required fields, and `YYYY-MM-DD` date syntax.
