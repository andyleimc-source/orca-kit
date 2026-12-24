# Alert Thresholds (for Ops Guard, copied under playbooks/; read only when a task prompt names it)

## Must Report & Create Item
1. Free disk drops below 15% or 20 GB, or sustained memory exhaustion causes system lag.
2. Any automation fails 3 times consecutively, keeps waking the AI only to output `NO_REPLY` (broken precheck gate), or two automations duplicate the same job.
3. A Needs-you item waits more than 3 days without response.
4. Both Bots' SOULs or automations cross boundaries (writing to the same repository).
5. Collaboration problems reported by `collab-audit.mjs`: open items for the same task code under both Bots, one-off tasks running in Home or with long grace, ungated automations repeatedly waking the AI, runaway workers. Urgent ones (duplicate items, broken safety net, runaway worker) are handled immediately; the rest go into the weekly audit's 3 slots.

## Batch or Skip
- Minor wording or formatting nits.
- Isolated transient failure that self-recovers on the next run.

## Deduplication & Calibration
- Record a short fingerprint per filed item (e.g., `disk-low-2026-12`) and do not re-file while status is unchanged.
- When {{OWNER}} dismisses an alert, note why and raise the threshold for that class; when {{OWNER}} approves quickly, make it a weekly standard check.

## Self-Optimization Observation (v0.5: first 30 days report-only)
Track 4 hard metrics only:
1. **Gate pass rate** (`go` vs `skip` in `state/gates.log`, catching always-open or erroring gates).
2. **Hard `due` share** (prevents stuffing everyday check dates into formal `due`).
3. **Snooze escalation count** (how often `snooze_count >= 3` escalates to Bucket B human decision).
4. **False-positive / dismiss rate** (share of reminders ignored or closed as noise).

For the first 30 days, report trends and proposals only—never auto-tune thresholds or rules. Only 3 zero-side-effect actions are whitelisted for autonomous execution:
1. Read-only verification (status checks, fingerprints, date/link linting).
2. Pure bookkeeping/scheduling metadata updates (committed with `[bookkeeping]` / `[记账]`, never altering formal hard `due`).
3. Adding existing `P`/`T` cross-reference links to `relates`.

## Closed-Loop Rechecks & Layered Troubleshooting (v0.7)
- **Additional weekly checks:** run `opt-ledger.mjs due` (no baseline = no change; revert after 7 days if ineffective), `duty-ledger.mjs audit` (orphan upstreams, expired active rows, ledger drift), `wip-guard.mjs check` (WIP overload), `decay-guard.mjs status` (backoff/hibernation states), and spot-check docs/memory against single sources of truth.
- **Troubleshooting iron rule:** trace runtime logs and ledgers first (`state/gates.log`, card fingerprint files, trust-ladder audit log, `worker-accept` output, duty ledgers), classify the failing layer (permission gate, verification/terminal state, or dependency/version), and **fix scripts & hard gates first—edit prompts last**.
