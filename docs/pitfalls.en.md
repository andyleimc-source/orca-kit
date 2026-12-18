# Common Pitfalls

1. **Background processes started inside a session are killed ~60s after the turn ends.** Any long-running daemon must be managed by OS supervision (`launchd` on macOS, Task Scheduler on Windows).
2. **`--runs-in chat` grows context forever.** Every call re-sends the whole history, so each run gets slower and costlier. Use `new` for every recurring automation; make an exception only when a task must continue the Home conversation. The Home chat itself keeps growing too; Guard Patrol rolls it over in the early morning.
3. **Fresh Orca Bot SOULs default to read-only.** `seed-bots.mjs` replaces it with the real SOUL (backing up the original to `SOUL.md.bak`).
4. **Orca regenerates `AGENTS.md`, `CLAUDE.md`, and `bot.json` inside each Bot folder.** Customize `SOUL.md`, `MEMORY.md`, and `memory/` only.
5. **Never delete `MEMORY.md` lines manually.** Orca restores deleted lines unless removed via `orca bot memory forget`.
6. **`orca orchestration send` does not work from a plain terminal outside an Orca session.** Use `node scripts/bot-duty.mjs tell` instead (creates a 1-minute one-shot relay in a new chat of the Bot, so make the message self-contained).
7. **Unclicked Needs-you cards remain `Needs you` even after verbal approval.** Use `bot-duty.mjs tell` to pass verbal approval so the Bot updates the item.
8. **Bot automations run inside Bot folders and do not load project rules.** Always delegate code/heavy doc work via `orca orchestration worker-start` inside the target project directory.
9. **Manual "Run now" bypasses precheck gates.** Remember that weekend manual triggers still execute even when `workday.mjs` precheck is attached.
10. **Bot names must match character for character.** Scripts and automations match `Work Chief` / `Ops Guard` (or `工作执行官` / `运维管家`) literally.
11. **Avoid bare local `file://` HTML links for mobile review.** Mobile Orca cannot open files outside a Bot's folder; host visual HTML pages online or attach static images directly to items.
12. **Do not add OAuth-gated MCP servers (like Figma) to Orca's global MCP list**—configure them in your AI CLI's own MCP config instead.
13. **One-off tasks a Bot creates itself run in the Home chat by default, with a 720-minute missed-run grace.** Without `--runs-in` they land in Home, and after the computer wakes from sleep they replay long-stale reminders. Always create them with `scripts/bot-once.mjs` (new chat, 60-minute grace, 15 for time-critical).
14. **The PATH inside a precheck is very short.** Orca cannot find `orca`, `node`, or `git` when it runs a gate command. Use absolute paths in gate commands (`install-automations.mjs` generates them that way) and locate `orca` yourself inside scripts (`lib.mjs` handles it).
15. **`orca ... --json` output is not always one line.** `worker-show --full` prints multi-line indented JSON, possibly with a notice line first; line-by-line parsing breaks. Parse the whole output and, on failure, retry from the first `{` (`parseJson` in `lib.mjs`). Also, a worker's start time is under `result.dispatch.dispatchedAt`, not at the top level. This quietly disabled a "stop at 90 minutes" safety net once.
16. **"Stop after 40 minutes" in a prompt relies on the AI's goodwill.** A long session re-sends its whole history on every call and can burn tens of millions of tokens. Guard Patrol (`worker-guard`) enforces the nudge and the stop by time; the sentence in the spec is only the first line of defense.
17. **`orca orchestration worker-list` without `--run`, run inside a Bot chat, lists only the Run bound to that chat.** It undercounts concurrency. Count globally from outside a chat (as `worker-guard` does).
18. **Both Bots filed an item for the same task code.** The job gets done twice. Run `bot-item-new.mjs` before filing; when asked for something that is not your job, only reassign the item and do not start work.
19. **Older versions kept check handbooks and reminder logs under `memory/`.** `memory/` is injected in full on every wake, so it only gets fatter. From 0.4.0, handbooks live in `playbooks/` and reminder logs in `state/`; `seed-bots.mjs` moves them during upgrade.
