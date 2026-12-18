# 更新记录 / Changelog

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
