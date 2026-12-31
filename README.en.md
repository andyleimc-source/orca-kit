# Orca Kit

> English | [简体中文](README.md)

A ready-to-use personal & work operating kit for Orca: two Bots (**Work Chief** tracks projects, deadlines, and daily summaries; **Ops Guard** handles machine health and automation/workspace audits) plus a self-evolving workspace repository (projects, tasks, JSON entity tables, and optional role packs).

## Quick Start

1. Unzip to any folder (or clone the repository).
2. Open your AI coding assistant inside that folder (Claude Code, Antigravity, etc.).
3. Tell it: **`Follow AGENTS.en.md to install`**

You only need to handle four things yourself: sign in to Orca, sign in to one AI CLI (skip if already signed in), confirm a setup proposal, and click Create twice in Orca.

To learn the design first, see [docs/framework.en.md](docs/framework.en.md); for dispatch, guard, and collaboration rules see [docs/dispatch.en.md](docs/dispatch.en.md); for the 3-layer reliability foundation, idempotent outbound, and zero-echo secret blocking see [docs/reliability.en.md](docs/reliability.en.md); for opt-in external Connectors (Email, Meetings, `hap-cli` / `dws`, `browser-skill` / `bsk`, `wps365-cli`, Figma, Tailscale, ADB, etc.), see [docs/connectors.en.md](docs/connectors.en.md) (`node scripts/connectors.mjs list|check`). Starting in 0.5.0, the kit adds dual-track time discovery (`scripts/due-scan.mjs`), linked cascade rescheduling (`scripts/task-link-cascade.mjs`), and a three-bucket zero-AI reminder inbox; 0.6.0 adds the single-model cache strategy with optional `model`/`effort` passthrough, the 3-sentence briefing before touching core systems, dumping long (>40-line) outputs before summarizing, and the live `scripts/workers.mjs status` board; 0.7.0 adds the duty & resource ledger with orphan-upstream breaking (`duty-ledger.mjs`), structured approval cards with version fingerprints (`bot-card.mjs`), progressive autonomy trust ladder (`trust-ladder.mjs`), machine-verified worker acceptance (`worker-accept.mjs`), WIP parking pool (`wip-guard.mjs`), optimization recheck ledger (`opt-ledger.mjs`), and exponential anti-idle decay gate (`decay-guard.mjs`); 0.8.0 adds zero-echo secret hard-blocking (`secret-guard.mjs`, exit `6`), 4-state idempotent outbound with reconcile-first recovery (`outbound-guard.mjs`, exit `4`), closed-vocabulary monotonic failure footprints (`rearview.mjs`), one-card-one-question plain approval cards with SHA-256 content version binding (exit `5`), baseline-test tampering protection & smart merge-parent diffs, `wip-guard.mjs admit` one-in-one-out gating, `gates.mjs` cooldown deduplication, and `internal.small_reversible`. When you receive a newer zip later, unzip it and tell your AI **`Follow AGENTS.en.md to upgrade`**—your existing data, customized Bot SOULs, and automations will not be overwritten.

## Origin

The workspace engine originated from two public repositories—`workmd` (project/task framework) and `salesmd` (sales CRM starter)—merged into Orca Kit in Dec 2026 (those two repos are archived read-only).

MIT License.
