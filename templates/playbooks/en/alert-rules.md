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
