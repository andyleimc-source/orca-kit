# Optional Extensions

The core setup works standalone. Add any of these independent extensions later when needed. For the unified opt-in Connectors catalog (Email, `hap-cli` / `dws`, `browser-skill` / `bsk`, `wps365-cli`, Figma MCP, Tailscale, ADB / Reelie, mobile push), see [connectors.en.md](connectors.en.md) (`node scripts/connectors.mjs list|check`).

## A. Multi-Computer Access

Control Bots and sessions running on another machine from your main Orca window:
1. Ensure both machines share a LAN or Tailscale mesh (recommended).
2. On the host machine: `orca pair --address <LAN-or-Tailscale-IP>`.
3. On the client: `orca environment add --name <alias> --pairing-code '<link>'` (or Settings -> Remote Orca Servers -> Add Server).
4. Verify: `orca status --environment <alias> --json`.
- Pairing links are single-use (`--rotate` creates another).
- Bots and automations live only on the machine where they were created—run `orca-kit` on the always-on machine hosting your Bots.

## B. Mobile Access

- Install the Orca mobile app and scan `orca pair --mobile` on your computer.
- Add `--relay` (`orca auth login` required) when outside your LAN/Tailscale network.
- Inspect/revoke devices with `orca pair devices` and `orca pair revoke <id>`.

## C. Reverse Proxy Relay (Advanced)

If the default relay is slow in your region, terminate TLS with nginx or Caddy on a nearby cloud VM forwarding WebSocket traffic over Tailscale to Orca's local port, and pass `--address https://your-domain:port` without `--relay`.

## D. Automated Message Intake ("Mailroom" Pattern)

Route incoming work emails or chat messages into project tasks and file draft replies for approval:
1. **Zero-AI Probe:** Write a tiny precheck script returning `0` only when new messages wait and `1` when idle so frequent polling costs zero tokens.
2. **Overlap Guard:** Check `orca automations runs --id <id> --json` inside precheck and skip if a previous run is already dispatched and still running.
3. **Rate-Limited Errors:** On auth/network failures, allow at most one wakeup per hour so the AI can alert you without spamming every cycle.
4. **Three AI Actions Only:** Classify to project, log summary to project doc, and create a `T`-numbered task (`ws.mjs new-task`) + Needs-you draft reply card for anything needing a response. **Never send external replies without approval.**
5. **Privacy:** Log summaries and decisions in workspace docs, never raw private message dumps.
6. **Code Location:** Keep source and instructions inside `<workspace>/tools/mailroom/` and point the automation prompt to it.

## E. Private Remote Backup

To sync your workspace across machines or back it up, create a **private** repository on GitHub/GitLab, run `git remote add origin <url>`, verify no credentials are inside, and push.
