# Checks that Produce Actions: Next-Action Cards (shared by both Bots, copied under playbooks/; read only when a task prompt names it)

A check does not only remind. For items that can be pushed forward, attach one next action and file one approval item; the action runs only after {{OWNER}} approves. Issue approval cards through `node {{KIT}}/scripts/bot-card.mjs`.

## What counts as an action
Asking someone for status, nudging an owner, sending an email or message, rescheduling, closing, dispatching work (a worker session). **Anything external needs approval first.** Only bookkeeping such as updating a task card's "now / next" fields is done directly.

## Structured Layout (`bot-card.mjs`)
- At most 5 cards per Bot per run: pick the ones that move things most; list the rest in the report.
- Title: `<Type>: <one plain sentence>` (`Reply`, `Decision`, `Action Needed`, or `FYI`)—no task codes, shell commands, or file paths in the title or body.
- Body order: verbatim chronological messages (with optional `zh`/translation; long threads auto-truncate and attach the full log) -> verbatim evidence -> draft reply -> summary strictly at the end.
- Keep execution commands in `exec` (keyed by button label) and task codes in `code` (dedupe only).
- Put the recommended option first. If the target is uncertain, turn candidates into buttons; do not guess.

## Before/After Filing, Fingerprints & Trust Ladder
- **Verify at the source first:** confirm the task is still open and unanswered, and record what you checked in `checked`.
- **Material version fingerprints:** attach `--fp-file <path>` or `--fp-cmd <label=read-only-cmd>` on mutable or time-sensitive cards. `bot-card.mjs exec <id>` re-samples before printing commands and blocks with exit code **`5`** if the source changed.
- **Trust ladder (L0/L1/L2):** `bot-card.mjs new` checks `trust-ladder.mjs`; matching an active L2 internal rule returns exit code **`4`** (execute directly and record with `trust-ladder.mjs log`; demote immediately with `demote` on first error). L0 actions (spending, contracts, executives, releases, deleting data, strategy shifts) never auto-execute.
- **Dedupe:** run `node {{KIT}}/scripts/bot-item-new.mjs --bot <self> --title <title>` first; `bot-card.mjs new` exits **`3`** on open duplicates (same Bot + task code, plus recipient for Reply cards).
- **Verify again after approval:** if the other side already replied or the item is settled, close without sending and note why. Cancel unmoved items after 3 workdays.
- Any card proposing a new autonomous rule must include a 1-line verbatim rule (`- [R-Pxx-yy] ...`) and only be added to `### Pre-approved autonomous actions` and activated with `trust-ladder.mjs activate` after Owner approval.

## Never
- Never send anything external unless the card is approved (or covered by an active, non-demoted approved rule). Never spend money or change project goals.
