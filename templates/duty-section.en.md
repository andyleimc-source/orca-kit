## Duty
- Owner: Work Chief
- Schedule: <plain schedule, multiple allowed, e.g., "Workdays 09:30", "Fridays 17:00", "Daily 08:00–22:00 hourly">
- Each run: <1–2 sentences pointing to this project's docs/skills; keep detailed rules in project docs>
- Autonomous: <what can run without approval, e.g., "Update this project's progress.md">
- Approval required: <what needs a Needs-you item first; external actions always require approval by default>
- External identity: <whose name/channel is used externally, or "None">

### Duty & Resource Ledger
> Optional: `duty-ledger.mjs check <P-code> --job <id>` blocks paused, expired, or orphan-upstream jobs automatically; run `duty-ledger.mjs impact <P-code|line>` before pausing any initiative.

| id | line | role | dep | name | status | expires | resources |
|---|---|---|---|---|---|---|---|
| p01-main | main | independent | - | Duty · P01 Example · Workdays 09:30 | active | - | - |

### Pre-approved autonomous actions
> Single-source rule list: `- [R-P01-01] <scope and trigger>; <limits>`. Any new rule that sends external messages, spends money, or widens autonomy must include a 1-line verbatim rule approved by the Owner before adding. If an autonomous rule fails even once, mark it `[demoted]` immediately and revert to approval-first.
- [R-P01-01] Update this project's `progress.md` status and `next_at` check date; never modify formal hard `due` or send external messages.
