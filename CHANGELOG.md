# 更新记录 / Changelog

## 0.6.0
- 单模型防缓存失效与可选模型透传：推荐停用规划/执行双模型自动切换，Bot 默认、常规定时与干活会话统一锁单模型中档，仅少数低频深度复盘/审计任务显式锁单模型强档；`scripts/install-automations.mjs` 新增纯函数 `buildScheduleArgs`，支持模板可选字段 `model`/`effort` 按需透传为 `--model`/`--effort`（未填不传，完全向后兼容）；`templates/automations(.en).json` 补充字段说明且不硬编码厂商模型 ID。
- 操作护栏（3 句话报备 + 长输出落盘摘要）：`docs/dispatch(.en).md`、`docs/framework(.en).md`、`workspace/RULES(.en).md` 及 4 份 SOUL 指针块（`<!-- orca-kit:pointers v0.6.0 -->`）同步加入动底层前「3 句话报备」（病根、保护区、可见变化，含连续两轮只回「好/行」触发）与长命令输出预计超 40 行先落盘再吐 ≤15 行摘要。
- 干活会话实时看板与白天防膨胀提示：`scripts/workers.mjs` 保留原有导出并新增 `formatWorkerStatus` 与 `node scripts/workers.mjs status [--json]` 入口（展示在途数/上限、Bot、目录简称、运行分钟数、是否疑似卡住/超限）；`scripts/home-rollover.mjs status` 补齐白天长对话收尾/换话题按需新开提示。
- 踩坑与单测：`docs/pitfalls(.en).md` 新增 #27（双模型自动切换击穿提示词缓存）与 #28（白天主对话滚胖与长命令日志倒进上下文）；新增零依赖单测 `tests/v06-guardrails-board.test.mjs`。
- Single-model cache strategy & optional model passthrough: recommend disabling automatic planning/execution dual-model switching—pin Bot defaults, routine automations, and workers to one mid-tier model, and pin a stronger single model only on rare low-frequency deep review/audit tasks; `scripts/install-automations.mjs` exports `buildScheduleArgs` and forwards optional `model`/`effort` fields as `--model`/`--effort` (omitted when unset for full backward compatibility); `templates/automations(.en).json` document the optional fields without hardcoding vendor model IDs.
- Operational guardrails (3-sentence briefing + long-output summary): `docs/dispatch(.en).md`, `docs/framework(.en).md`, `workspace/RULES(.en).md`, and all four SOUL pointer blocks (`<!-- orca-kit:pointers v0.6.0 -->`) add the 3-sentence briefing before touching core systems (root cause, protected areas, visible change; also triggered after two "ok/yes" turns in a row) and saving outputs expected to exceed 40 lines to a temp file before printing a <=15-line summary.
- Live worker status board & daytime anti-bloat tip: `scripts/workers.mjs` keeps existing exports and adds `formatWorkerStatus` plus `node scripts/workers.mjs status [--json]` (showing active count/cap, Bot, folder name, runtime minutes, and warn/stop flags); `scripts/home-rollover.mjs status` adds a daytime tip to start a fresh chat when wrapping up or switching topics.
- Pitfalls & tests: `docs/pitfalls(.en).md` add #27 (dual-model switching breaking prompt caching) and #28 (daytime Home-chat bloat and raw long command logs); added zero-dependency unit test suite `tests/v06-guardrails-board.test.mjs`.

## 0.5.0
- 双轨时间与统一发现闸：新增 `scripts/due-scan.mjs`（零依赖 Node ESM），严格区分稀缺硬截止 `due` 与日常行动/检查日 `next_at`（支持 `recur`、`snooze_count`、隐式 `last_real_touch + 14d` 兜底检查日、`--lint` 校验、跳过 `[记账]`/`[bookkeeping]` 提交、暂停项目硬 `due` 豁免、`snooze_count >= 3` 自动升级），实时聚合 P↔T 统计与里程碑冲突，支持 `--gate` / `--shadow` 及 `--write-state` 原子输出 `due-scan-<scope>.json`、`project-reviews.json`、`reminders-inbox.json`（schema_version 1）。
- 关联发现与安全联动改期：新增 `scripts/task-link-cascade.mjs`（`graph` / `plan` / `apply`），通过显式 `relates`/`depends_on` 与正文引用构建活跃 `P`/`T` 关系图（限深 2 层 BFS 防环），自动拆分 `auto_updates`、`hard_due_conflicts`（绝不覆盖正式硬 `due`）与 `manual_review`，支持 `--dry-run`、`--include-text-refs` 与带 `[bookkeeping]`/`[记账]` 前缀的 `--commit`。
- 建卡查重分桶升级：`scripts/bot-item-new.mjs` 与 `scripts/lib.mjs` 支持 2/3/4 位 T 号（`T12`/`T104`/`T1001`）；`[提醒]`/`[Reminder]` 前缀独立分桶防与拍板卡互锁；仅同 Bot 同桶退出 3，跨 Bot 同 T 号仅打印提示不误拦。
- 体检与单测：`scripts/check.mjs` 纳入 `due-scan.mjs`、`task-link-cascade.mjs` 检查；`scripts/health.mjs` 优雅展示 `due-scan` 状态；新增零依赖单测 `tests/v05-time-tier.test.mjs`。
- 规则、模板与文档双语升级：`workspace/RULES(.en).md`、`workspace/skeleton(-en)/`、`ws.mjs`、`templates/duty-section(.en).md`（`### 已授权自动做` 单源白名单）、`templates/playbooks/`（三分类、4 项硬指标与前 30 天只报不改观察期）、`docs/framework(.en).md`、`docs/dispatch(.en).md`、`docs/pitfalls(.en).md`（新增 7 条 v0.5 防线）、`README(.en).md` 与 `AGENTS(.en).md`。
- Dual-track timing & discovery gate: new zero-dependency `scripts/due-scan.mjs` separating scarce hard `due` from everyday `next_at` (`recur`, `snooze_count`, implicit `last_real_touch + 14d` fallback, `--lint`, skipping `[bookkeeping]`/`[记账]` commits, paused-project hard-`due` exemption, `snooze_count >= 3` escalation), live P↔T aggregation and milestone conflict detection, `--gate`/`--shadow`, and atomic `--write-state` outputs (`due-scan-<scope>.json`, `project-reviews.json`, `reminders-inbox.json`, schema_version 1).
- Linked discovery & safe cascade rescheduling: new `scripts/task-link-cascade.mjs` (`graph`/`plan`/`apply`) combining explicit `relates`/`depends_on` and body references via cycle-guarded 2-hop BFS, splitting `auto_updates`, `hard_due_conflicts` (never overwriting formal hard `due`), and `manual_review`, with `--dry-run`, `--include-text-refs`, and `[bookkeeping]`/`[记账]` `--commit`.
- Item deduplication buckets: `scripts/bot-item-new.mjs` and `scripts/lib.mjs` now support 2/3/4-digit T codes, separate `[Reminder]`/`[提醒]` from decision cards to prevent interlocks, block only same-Bot same-bucket matches (exit 3), and only warn on cross-Bot matches.
- Checks & tests: `scripts/check.mjs` validates `due-scan.mjs` and `task-link-cascade.mjs`; `scripts/health.mjs` gracefully displays `due-scan` status; added zero-dependency `tests/v05-time-tier.test.mjs`.
- Bilingual rules, templates & docs: updated `workspace/RULES(.en).md`, `workspace/skeleton(-en)/`, `ws.mjs`, `templates/duty-section(.en).md` (single-source pre-approved actions), `templates/playbooks/` (three-bucket triage, 4 hard metrics, 30-day observe-only window), `docs/framework(.en).md`, `docs/dispatch(.en).md`, `docs/pitfalls(.en).md` (7 new v0.5 pitfalls), `README(.en).md`, and `AGENTS(.en).md`.

## 0.4.0
- 守护零 token：新增 `gates.mjs`（对账闸：值班说明和值班任务没变就不叫醒 AI；有新改动才放行闸：执行摘要当天没动静就不跑；发送窗口闸）。新增运维管家的常驻任务「守护巡逻」（每 10 分钟，闸门脚本 `patrol.mjs` 自己做事，只有新急项才叫醒 AI）：`worker-guard.mjs` 干活会话 45 分钟提醒收尾、90 分钟强制叫停、两个 Bot 合计并发上限 4；`home-rollover.mjs` 凌晨给太久没换的主对话换新。
- 协作体检：`collab-audit.mjs`（零 token）查撞卡、越界卡、一次性任务跑进主对话或宽限过长、定时任务复用同一个对话、没闸门反复叫醒 AI、对账放行过频，并进每周 Bot 任务体检；急项由守护巡逻带上。
- 事项卡与一次性任务：`bot-item-new.mjs` 建卡前按任务号查重；`bot-once.mjs` 建一次性任务统一入口（强制新对话、宽限 60/15 分钟、发送窗口）；`bot-duty tell` 默认新对话（`--home` 才进主对话）、错过只补跑 10 分钟、任务名防撞；`bot-duty sync` 走对账闸（`--force` 强制）。
- 派活规矩与新文档 `docs/dispatch.md`：一件事一个会话、指令写目标约束验收、40 分钟或 150 次调用停下报告、改代码开独立工作副本、成批的活写脚本；转派规矩和「建错地方怎么纠正」。
- 记忆分处：巡检手册放 Bot 的 `playbooks/`、去重基线放 `state/`、收官手册放 `retired/`，不再塞进每次醒来都读的 `memory/`。所有常驻定时任务一律每次新开对话。巡检建议带「下一步动作卡」（`playbooks/action-cards.md`，一个动作一张卡、每轮最多 5 张、对外先批）。
- 升级：`install-automations.mjs --migrate` 只补闸门、新对话和路径，不动节拍和指令；`seed-bots.mjs` 更新 SOUL 里 `<!-- orca-kit:pointers -->` 包起来的指针块、搬旧手册，块外内容不动。`check.mjs` 新增对应检查，`health.mjs` 显示守护和闸门近况。`lib.mjs` 修了 `--json` 输出多行或带提示行时解析失败的问题。
- Guards cost zero tokens: new `gates.mjs` (duty-sync gate, changed-since-last-pass gate for the daily summary, send-window gate) and a standing "Guard Patrol" task for Ops Guard (every 10 minutes; the gate script `patrol.mjs` does the work itself and wakes the AI only for new urgent items): `worker-guard.mjs` nudges workers at 45 min, stops them at 90 min, and caps concurrency at 4 across both Bots; `home-rollover.mjs` rolls over stale Home chats early in the morning.
- Collaboration audit: `collab-audit.mjs` (zero tokens) finds duplicate or out-of-role items, one-off tasks running in Home or with long grace, recurring tasks reusing one chat, ungated tasks waking the AI too often, and over-frequent duty-sync passes; folded into the weekly Bot audit, with urgent findings carried by Guard Patrol.
- Items and one-off tasks: `bot-item-new.mjs` dedupes by task code before filing; `bot-once.mjs` is the single entry for one-off tasks (new chat, 60/15-minute grace, send window); `bot-duty tell` now defaults to a new chat (`--home` for Home) with a 10-minute replay limit and collision-proof names; `bot-duty sync` goes through the duty gate (`--force` overrides).
- Dispatch rules and new `docs/dispatch.en.md`: one job per session, goal/constraints/acceptance in the spec, stop after 40 minutes or 150 calls, separate working copy for code changes, one script for batches; reassignment rules and how to fix "created in the wrong place".
- Memory homes: check handbooks in the Bot's `playbooks/`, dedup baselines in `state/`, finished handbooks in `retired/`, nothing bulky in `memory/` (injected on every wake). Every standing automation now opens a new chat per run. Checks attach "next-action cards" (`playbooks/action-cards.md`: one action per card, at most 5 per run, external actions approved first).
- Upgrade path: `install-automations.mjs --migrate` adds only gates, new-chat settings, and path fixes without touching schedules or prompts; `seed-bots.mjs` refreshes the pointer block wrapped in `<!-- orca-kit:pointers -->` and moves old handbooks, leaving everything outside the block alone. `check.mjs` verifies the new pieces and `health.mjs` shows guard/gate activity. `lib.mjs` now parses multi-line or notice-prefixed `--json` output.

## 0.3.0
- 新增原生英文支持（`install-kit.mjs --lang en`；默认保持 `--lang zh` 向后兼容）。英文安装默认工作日闸门为 `weekday`（周一到周五），Bot 为 `Work Chief` 与 `Ops Guard`，全套脚本、模板、工作区底座（`skeleton-en`、`RULES.en.md`、`ENTITIES.en.md`）、9 个职业包（`pack.json` 英文字段 + `PACK.en.md`）与 `bot-duty.mjs`（同时支持 `## Duty` / `Duty · ` / `Duty Sync · `）全面双语化。
- Added native English support (`--lang en`, preserving `--lang zh` backward compatibility): English entry guides (`README.en.md`, `AGENTS.en.md`, `docs/*.en.md`), English Bot templates (`Work Chief`, `Ops Guard`), `workspace/skeleton-en`, English rules/entity specs, bilingual schema metadata and `PACK.en.md` across all 9 opt-in role packs, plus bilingual duty scanning in `bot-duty.mjs`.

## 0.2.1
- 收发室需处理/回复的消息若无对应任务必自动建 `T` 任务；工作执行官待批卡片标题和决策条目统一带 `T` 编号（无任务按 `1/2/3` 顺排），方便主人按号回复。

## 0.2.0
- 新增工作目录：规则、底座和脚本都在工具包里（`workspace/`、`scripts/ws.mjs`），主人的目录只放数据。没有目录就新建，已有的出整理清单批了再改。
- 实体表：人、机构、地点三张基础表，JSON 加编号关联，`ws.mjs check` 校验；提醒类日期字段进期限巡检。
- 9 个职业包：管理者、销售、客服、市场营销、产品、研发、运营、财务、人事。
- 运维管家新增「每周工作目录体检」，最多提 3 条整理建议，转工作执行官落地。

## 0.1.0
- 首版：工作执行官、运维管家两个 Bot；值班说明加每日对账；工作日闸门（中国法定工作日或周一到周五）；7 个常驻任务；一键自检。
