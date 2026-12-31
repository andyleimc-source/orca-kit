# Orca Kit

> [English](README.en.md) | 简体中文

一套装好就能用的工作体系：两个 Bot（工作执行官盯进度和期限，运维管家管机器和体检）加一个会自己长的工作目录（项目、任务、实体表、按岗位的职业包）。

1. 解压到任意目录。
2. 在这个目录里打开你常用的 AI（Claude Code、Antigravity、Codex、Grok 都行）。
3. 对它说：按 AGENTS.md 安装。

整个过程你只需要做几件事：登录 Orca、登录 AI 工具（已登录就跳过）、确认一张值班清单、在 Orca 里点两次「创建」。

想先了解这套办法，看 [docs/framework.md](docs/framework.md)；派活、守护和协作规矩看 [docs/dispatch.md](docs/dispatch.md)；可靠性三层底座、防重发外发与出站密钥硬拦看 [docs/reliability.md](docs/reliability.md)；可选外部连接器（邮箱、会议、`hap-cli` / `dws`、`browser-skill` / `bsk`、`wps365-cli`、Figma、Tailscale、ADB 等）见 [docs/connectors.md](docs/connectors.md)（`node scripts/connectors.mjs list|check`）。0.5.0 起新增双轨时间发现（`scripts/due-scan.mjs`）、关联联动改期（`scripts/task-link-cascade.mjs`）与三分类零 AI 提醒收件箱；0.6.0 新增单模型防缓存失效策略与可选 `model`/`effort` 透传、动底层前 3 句话报备、长输出落盘摘要，以及 `scripts/workers.mjs status` 实时看板；0.7.0 新增项目级定时账本与孤儿上游熔断（`duty-ledger.mjs`）、结构化待批卡与版本指纹（`bot-card.mjs`）、渐进自治信任梯子（`trust-ladder.mjs`）、收活机器验真（`worker-accept.mjs`）、WIP 冷静池（`wip-guard.mjs`）、优化复查台账（`opt-ledger.mjs`）与指数衰退护栏（`decay-guard.mjs`）；0.8.0 新增出站密钥硬拦（`secret-guard.mjs`，退码 `6` 零回显）、四态幂等外发与崩后先对账（`outbound-guard.mjs`，退码 `4`）、封闭词表诚实故障足迹（`rearview.mjs`）、一卡一问人话卡片与内容版本绑定（退码 `5`）、基准测试防改与智能合并父提交验真、`wip-guard.mjs admit` 进一出一、`gates.mjs` 冷却窗与 `internal.small_reversible`。以后收到新版 zip，解压后对 AI 说「按 AGENTS.md 升级」即可，不会覆盖你改过的东西。

## 来历

工作目录部分来自原先的两个公开仓库 workmd（项目任务框架）和 salesmd（销售客户管理），2026-12 并入本仓，那两个仓库已只读归档。

MIT 许可。
