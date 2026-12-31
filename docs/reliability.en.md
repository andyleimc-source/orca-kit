# Reliability Foundation & Idempotent Outbound Spec

> 简体中文: [reliability.md](reliability.md)

Whenever a Bot, worker session, or automation drifts, repeats errors, fails acceptance, or prepares to go live, inspect runtime traces and this 3-layer matrix first—**fix scripts and hard gates before editing prompts**.

## 1. Three-Layer Troubleshooting Matrix (Environment / Loop / Workflow)

| # | Symptom | Layer | Check first | Root fix (foundation first) |
|---|---|---|---|---|
| 1 | Missing binary, syntax error, or broken path | Environment | Non-interactive stderr, `node --check` | Stay zero-dep Node 18+, use absolute paths, add regression tests |
| 2 | Scope overrun or suspected secret leak | Environment | `state/gates.log`, `secret-guard.mjs` exit `6` | Enforce limits in scripts; gate outbound text with zero-echo `secret-guard.mjs` |
| 3 | External text smuggles instructions into privileged steps | Environment | Intake parser output, unexpected tool calls | Treat external text strictly as data; validate sender/source in scripts |
| 4 | Network timeout, offline device, or remote 5xx | Environment | stderr, probe exit code | Mark environment failure and fix connectivity; do not blindly rerun business steps |
| 5 | Dirty checkout or editing stale base branch | Environment | `git status`, `HEAD` behind remote | Use isolated worktree for code edits; `fetch && rebase` before commit |
| 6 | 2 consecutive rounds failing the same way | Loop | `state/worker-accept-history.jsonl` same signature >=2 | Stop immediately as `BUDGET_OR_STALL`; pass `rejected` when switching hypotheses |
| 7 | Worker edited existing baseline tests to pass | Loop | `worker-accept.mjs` reports `[BASE TEST EDITED]` | Block by default and revert baseline tests (only pass `--allow-base-test-edit` intentionally) |
| 8 | Prose-only "done" claim or unpushed commit | Loop | Missing `[RECEIPT]`, unpushed commit | Require `worker-accept.mjs check`; unpushed or `/tmp/` paths always `FAIL` |
| 9 | Blind retry after outbound timeout or crash | Loop | `state/action-ledger.json` in `dispatching`/`uncertain` | Run `outbound-guard.mjs reconcile --probe-cmd` first; unlock single retry only if confirmed unsent |
| 10 | Context bloat or timeout reading whole PDFs as images | Loop | Huge chat history or >20 PDF page images in one turn | Dump >40-line output before <=15-line summary; extract PDF text first, <=2 contact-sheet images/turn |
| 11 | Approving stale drafts or tampered records | Workflow | `bot-card.mjs` exit `5` (fingerprint or binding mismatch) | Re-verify source and re-issue with `bot-card.mjs update` |
| 12 | Orphan upstreams, polling loops, or conflicting rules | Workflow | `duty-ledger.mjs audit`, `gates.mjs`, `rearview.mjs anomalies` | Handle reminders inline at the entry point; align ledgers and prune noisy rules |

## 2. Ship-First Pre-Launch Checklist (8 items)

1. **Contract & verification:** Clear goal, protected areas, allowed scope, and runnable checks.
2. **Independent checks:** Separate scripts/tests/remote state validate work; workers may not weaken baseline tests.
3. **Hard permission gates:** Concurrency caps, single-ask cards, and blocked entries are enforced in code.
4. **Secret isolation:** No real secrets in HTML/JS or outbound payloads; gate via `secret-guard.mjs` (exit `6`).
5. **Three exit states:** Explicitly return `DONE`, `BLOCKED`, or `BUDGET_OR_STALL`.
6. **Narrow handoffs:** Pass structured fields (`commits`, `files`, `rejected`, `unverified`) instead of long prose.
7. **Outbound idempotency:** Bind every side-effecting outbound action to a unique `action_id` via `outbound-guard.mjs`.
8. **Version binding:** Hash draft/exec with SHA-256 (`content_binding`) and attach `--fp-file`/`--fp-cmd` for dynamic sources.

## 3. Task Contract & Targeted-Rework Templates

Attach to heavy worker specs:

```text
Hard requirements (report BLOCKED if hindered; never silently downgrade):
- Goal and machine-checkable acceptance criteria: ...
- Protected areas: files/services/baseline tests that must not change

Swappable implementation assumptions (record dead ends in rejected): ...
Exit state: DONE / BLOCKED / BUDGET_OR_STALL
Narrow receipt: [RECEIPT] outcome / commits / files / scope_note / rejected / unverified
```

Targeted rework (fix only failing units; protect verified work):

```text
Rework scope: fix only <failing file or test>
Verified protected areas (no refactors, no scope expansion, no baseline test edits): ...
Last failure reason: <machine verdict>
Rejected approaches (do not repeat): <rejected>
Minimal verification command: ...
```

After 2 identical failures, rule out environment faults first, then restart cleanly (keeping hard constraints and verbatim Owner instructions, dropping failed narrative); place evaluation harnesses outside competing worktrees.

## 4. Four-State Idempotent Outbound (`outbound-guard.mjs`)

Every side-effecting outbound action (message, PR, comment, card, email, webhook) shares `state/action-ledger.json` (`chmod 600`):

```text
Planned (prepared / retry_allowed)
  └─▶ Submitted (dispatching)   <- persisted before sending
        ├─ Confirmed success ──▶ Confirmed (terminal; future calls return ALREADY_SENT exit 0)
        └─ Timeout/error     ──▶ Unknown (uncertain; blocks blind retries with exit 4)
                                   └─▶ reconcile --probe-cmd (0=confirmed / 3=not_sent retry once / else=keep Unknown exit 4)
```

Commands:

```sh
node scripts/outbound-guard.mjs run --action-id msg:demo:001 --kind message --channel email --cmd "<cmd>" --probe-cmd "<readonly-probe>"
node scripts/outbound-guard.mjs list --status needs_reconcile
node scripts/outbound-guard.mjs reconcile msg:demo:001 --probe-cmd "<readonly-probe>"
```

## 5. Outbound Secret Hard-Block (`secret-guard.mjs`)

- Scans 9 high-risk token regexes (`sk-*`, `ghp_*`, `github_pat_*`, `gh[ousr]_*`, `xox*`, `AKIA*`, `AIza*`, PEM headers, `tskey-auth-*`) plus local `~/.secrets/*.env` and single-value `*.txt` (override via `ORCA_KIT_SECRET_DIRS` / `SECRET_GUARD_DIRS`; ignores values `<12` chars and plain metadata keys).
- Exits **`6`** on match and reports ONLY rule names (`rule:<name>`) or source labels (`env:<file>:<KEY>` / `file:<file>`), **never echoing or slicing any secret character**.
- Integrated directly into `bot-card.mjs` and `outbound-guard.mjs`.

## 6. Honest Failure Footprint (`rearview.mjs`)

- Fail-closed vocabulary: accepts only allowlisted `source`, `chain`, `status` (`?` / `✓` / `!`), and `error_code`—rejects free text and never logs secrets, PII, or message bodies.
- Monotonic status: once a `run_id` records `!`, later retries can never overwrite it back to `✓` or `?`.
- Never injected into model contexts automatically; inspect weekly with `node scripts/rearview.mjs anomalies --days 7`.

## 7. Optional Pattern: Proactive Daily Brief (One Card, One Question)

When managing many projects, gather four factual buckets each morning via script (real progress, stalled >7d, decisions not followed, approaching hard deadlines):
- Handle small reversible internal chores directly via `internal.small_reversible` and log them with `trust-ladder.mjs log`;
- File approval cards only for direction, tradeoffs, spending, or external sends—**strictly one topic and one question per card**, never bundled checklists;
- Lead with who is doing what, current state, and why you are asking—no task codes, shell commands, or internal jargon.
