# Optional Connectors

> 简体中文: [connectors.md](connectors.md)

The core kit requires only **4 prerequisites**: Orca, Node.js 18+, Git, and any signed-in AI CLI (Claude Code, Antigravity, etc.). Email, workplace apps, browser automation, docs, design tools, and mobile devices plug in as **opt-in Connectors**—nothing vendor-specific is forced into the core repo.

The canonical catalog lives in `connectors/catalog.json` (read-only inspection and detection):

```sh
node scripts/connectors.mjs list --lang en
node scripts/connectors.mjs show browser --lang en
node scripts/connectors.mjs check --lang en
```

## Three-Rule Connector Contract

Every external integration follows three rules:
1. **Zero-token precheck gate:** Run a lightweight probe before waking a Bot; exit `1` when nothing is new so idle polling spends zero tokens.
2. **Credentials stay outside git:** Store tokens, cookies, and webhook URLs in local `chmod 600` files or environment variables—never in your workspace repo or Bot `MEMORY.md`; outbound text passes `scripts/secret-guard.mjs` (exit `6`, zero echo).
3. **Read autonomously, approve writes/sends first:** External sends, spending, and mutations always go through `scripts/bot-card.mjs` (content binding, exit `5`) and `scripts/outbound-guard.mjs` (4-state idempotent reconcile, exit `4`), with sender/source checks enforced in deterministic scripts rather than AI judgment alone.

## Four Categories of Companion Tools

| Category | Connector ID | Common / Recommended Tools | Typical Role |
|---|---|---|---|
| Messaging & Workplace | `email`, `im-work`, `meetings` | IMAP / Gmail / MS365, `hap-cli`, DingTalk `dws`, Slack, Feishu, WeCom, Tencent Meeting / Zoom OpenAPI | Mailroom intake, calendar/approval lookups, inline meeting reminders & transcripts |
| Browser & Preview Delivery | `browser`, `html-preview` | `browser-skill` (`bsk`), `vibeshare` or any static host | Reuse a signed-in Chromium session; publish mobile-friendly HTML review links |
| Docs & Design | `docs`, `design` | `wps365-cli`, Notion / Google Docs, Figma MCP | Read/write cloud docs via CLI; inspect design specs (put OAuth MCPs in your AI CLI config, see [pitfalls.en.md](pitfalls.en.md) #12) |
| Networking, Devices & Push | `mesh`, `phone`, `push` | Tailscale, Android ADB / Reelie, Bark / Pushover / ntfy | Private multi-machine mesh; Android notifications & gated actions; urgent-only mobile pushes |

See [optional.en.md](optional.en.md) for networking and mailroom setup notes.
