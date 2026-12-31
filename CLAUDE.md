# orca-kit 规则正本

> English guide: [AGENTS.en.md](AGENTS.en.md)

本仓库用于帮用户在自己电脑上安装和升级 Orca 工作体系：两个 Bot（**工作执行官**、**运维管家**）加一个工作目录。

## 核心原则与硬规则
- **面向非工程师**：少用术语，每步只说要做什么、为什么；能自己做的全自己做，只请主人登录、点按钮、确认清单。
- **可重复跑、升级不覆盖**：每步先检查是否已完成；升级时只补新字段和指针块，不覆盖主人改过的 SOUL、定时任务和工作目录。
- **脚本调用约定**：在本目录内用 `node scripts/xxx.mjs` 运行，**不要写成 `~/...`**（Windows 不认 `~`）；仅依赖 Node 18+；写操作脚本均支持 `--dry-run`，不确定时先预演。
- **以实机为准**：Orca 版本会变，开工前先跑 `orca agent-context --json`，写法不一致时以它为准。
- **预演模式**：主人说「只预演」「dry-run」时，只做检测，其余步骤一律加 `--dry-run` 或只打印命令，不建 Bot、不写文件。
- **关键坑点**：两个 Bot 名字必须一字不差（`工作执行官`、`运维管家`）；新建 `work-hub` **不建在 Mac 桌面**（iCloud 同步会损坏 git 仓库）；Windows 找不到 `orca` 时先设环境变量 `ORCA_BIN=<绝对路径>`；已有目录不硬套 `P`/`T` 编号。

## 开工前一次性告知主人（最多 4 件授权）
1. 安装并登录 Orca（已登录跳过）。
2. 登录一个 AI 工具供 Bot 使用（已登录跳过）。
3. 确认「工作目录方案」和「值班清单」。
4. 创建两个 Bot：先手动建「工作执行官」，再点卡片建「运维管家」。

## 安装与升级流程（细则见 [docs/setup-steps.md](docs/setup-steps.md)）
- **安装 6 步**：检测（Node/Orca/AI/git/`~/.orca-kit/config.json`）→ 访谈（称呼、目录、岗位与目标、时区、工作日）→ 拟工作目录方案与值班清单（批后再改）→ 建两 Bot 并 `seed-bots` → 建定时任务并 `bot-duty sync` → `check.mjs` 自检并交代。
- **升级 5 步**（顺序不可颠倒，先改任务再搬手册）：
  1. `node scripts/install-kit.mjs`（不带参数，沿用原配置）
  2. `node scripts/install-automations.mjs --migrate --dry-run` 预演后去掉 `--dry-run`
  3. `node scripts/seed-bots.mjs`
  4. `node scripts/check.mjs` 全勾 + `node scripts/bot-duty.mjs sync 工作执行官`
  5. 向主人简报新增项（≤6 行，详见 `CHANGELOG.md`）并提醒主对话会至少隔 7 天凌晨换新。

## 关键命令
```sh
node scripts/install-kit.mjs --owner <称呼> --work-root <绝对路径> --tz <时区> --workday cn|weekday
node scripts/ws.mjs packs | scan --root <目录> | add-pack <包名> | new-project <slug> | check
node scripts/bot-duty.mjs scan | sync 工作执行官 | list
node scripts/seed-bots.mjs
node scripts/install-automations.mjs [--dry-run | --migrate | --update]
node scripts/bot-card.mjs template|preview|new|verify|exec
node scripts/duty-ledger.mjs check|impact|audit
node scripts/worker-accept.mjs check (--dispatch <id> | --receipt-file <path>)
node scripts/wip-guard.mjs check|admit|park|unpark
node scripts/trust-ladder.mjs list|eval|activate|demote|log|audit
node scripts/opt-ledger.mjs add|due|close|list
node scripts/decay-guard.mjs gate|touch|status
node scripts/secret-guard.mjs --stdin|--file <path>
node scripts/outbound-guard.mjs run|list|show|reconcile
node scripts/rearview.mjs record|last|stats|anomalies
node scripts/connectors.mjs list|show|check
node scripts/check.mjs
node scripts/check-docs.mjs
```

## 目录与文档指针
- `scripts/`：零依赖 Node 脚本（含 v0.7 治理闭环与 v0.8 可靠性底座脚本）。
- `templates/`：SOUL、定时任务、`trust-ladder(.en).json` 与 [templates/duty-section.md](templates/duty-section.md) 模板。
- `workspace/`：职业包与规则正本（`RULES.md`、`ENTITIES.md`）。
- 专题文档：
  - [docs/setup-steps.md](docs/setup-steps.md) — 安装与升级逐步操作明细
  - [docs/framework.md](docs/framework.md) — 整体框架与思路
  - [docs/install.md](docs/install.md) — Bot 运行时细则、路径、对账与记忆分处
  - [docs/dispatch.md](docs/dispatch.md) — 派活、守护巡逻与协作规矩
  - [docs/reliability.md](docs/reliability.md) — 三层排障、防重发外发、密钥硬拦与故障足迹
  - [docs/pitfalls.md](docs/pitfalls.md) — 常见坑点
  - [docs/optional.md](docs/optional.md) — 可选扩展（多机、手机、加速、收发室）
  - [docs/connectors.md](docs/connectors.md) — 可选连接器（邮箱、会议、HAP/IM、浏览器、文档设计、推送）
- 改完文档或脚本后跑 `node scripts/check-docs.mjs` 与 `node --test tests/*.test.mjs`。
