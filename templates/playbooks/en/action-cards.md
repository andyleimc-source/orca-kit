# Checks that Produce Actions: Next-Action Cards (shared by both Bots, copied under playbooks/; read only when a task prompt names it)

A check does not only remind. For items that can be pushed forward, attach one next action and file one approval item; the action runs only after {{OWNER}} approves.

## What counts as an action
Asking someone for status, nudging an owner, sending an email or message, rescheduling, closing, dispatching work (a worker session). **Anything external needs approval first.** Only bookkeeping such as updating a task card's "now / next" fields is done directly.

## One action per card
- At most 5 cards per Bot per run: pick the ones that move things most; list the rest in the report.
- Title: `T12 next action pending: <action> · <target>` (use the project code or a short reason when there is no task code).
- The card is self-contained so that, days later, a fresh chat can act on it directly: task code, why now, who the target is, the full message text, the exact command to run after approval, and what to verify before running it.
- Buttons "Send as is / Let me edit / Skip", recommended one first. If the target is uncertain, turn the candidates into buttons for {{OWNER}} to choose; do not guess.

## Before and after filing
- Before filing, run `node {{KIT}}/scripts/bot-item-new.mjs --bot <self> --title <title>` (supports 2/3/4-digit T codes; `[Reminder]` / `[提醒]` titles live in a separate bucket and never block decision cards; cross-Bot matches only warn). If an open item already exists in the same Bot and bucket, progress that one and write "already tracked in #N" in the report.
- After approval, verify first: if the other side already replied or the matter is settled, close the item without sending and write one line why.
- Do not re-file unapproved cards; mention "still waiting for you" in the report. After 3 workdays without movement, cancel it and note it on the task.
- Any card proposing a new autonomous rule must include a 1-line verbatim rule (`- [R-Pxx-yy] ...`) and only be added to `### Pre-approved autonomous actions` after Owner approval.

## Never
- Never send anything external unless the card is approved. Never spend money or change project goals.
