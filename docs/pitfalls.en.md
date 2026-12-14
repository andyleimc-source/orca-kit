# Common Pitfalls

1. **Background processes started inside a session are killed ~60s after the turn ends.** Any long-running daemon must be managed by OS supervision (`launchd` on macOS, Task Scheduler on Windows).
2. **`--runs-in chat` grows context forever.** Use `chat` only for hourly-or-denser runs; use `new` for daily or weekly automations.
3. **Fresh Orca Bot SOULs default to read-only.** `seed-bots.mjs` replaces it with the real SOUL (backing up the original to `SOUL.md.bak`).
4. **Orca regenerates `AGENTS.md`, `CLAUDE.md`, and `bot.json` inside each Bot folder.** Customize `SOUL.md`, `MEMORY.md`, and `memory/` only.
5. **Never delete `MEMORY.md` lines manually.** Orca restores deleted lines unless removed via `orca bot memory forget`.
6. **`orca orchestration send` does not work from a plain terminal outside an Orca session.** Use `node scripts/bot-duty.mjs tell` instead (creates a 1-minute one-shot relay into the Bot's Home chat).
7. **Unclicked Needs-you cards remain `Needs you` even after verbal approval.** Use `bot-duty.mjs tell` to pass verbal approval so the Bot updates the item.
8. **Bot automations run inside Bot folders and do not load project rules.** Always delegate code/heavy doc work via `orca orchestration worker-start` inside the target project directory.
9. **Manual "Run now" bypasses precheck gates.** Remember that weekend manual triggers still execute even when `workday.mjs` precheck is attached.
10. **Bot names must match character for character.** Scripts and automations match `Work Chief` / `Ops Guard` (or `工作执行官` / `运维管家`) literally.
11. **Avoid bare local `file://` HTML links for mobile review.** Mobile Orca cannot open files outside a Bot's folder; host visual HTML pages online or attach static images directly to items.
12. **Do not add OAuth-gated MCP servers (like Figma) to Orca's global MCP list**—configure them in your AI CLI's own MCP config instead.
