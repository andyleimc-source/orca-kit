# 派活、守护与协作规矩

> English: [dispatch.en.md](dispatch.en.md)

Bot 平时只做轻活，重活派「干活会话」。这份讲怎么派、怎么不让它们失控、两个 Bot 之间怎么不打架。两个 Bot 的 SOUL 里只留一行指向这里，每次醒来不重复注入。

## 1. 派干活会话的做法

长会话每次调用都要把全部历史重发一遍，一个会话跑飞了能烧掉几千万 token。所以：

- **一件事一个会话**，别在同一个会话里接着派下一件事。
- **指令写清三样**：目标、约束、验收标准。长的写成任务卡文件，用 `--spec-file <路径>` 交给它。凡是主人交代的活，**逐字附上主人原话**、截图绝对路径、报错原文与链接（两边冲突以原话为准，不要只给摘要）。再加两句：「模型调用超过 150 次或跑满 40 分钟还没完，就停下用 worker_done 报进度和卡点。」「命令输出预计超 40 行先落盘到临时文件，对话里只吐 ≤15 行摘要。」
- **收活机器验真（v0.7/v0.8）**：完工回报带 `[RECEIPT]` 块（`outcome`、`commits`、`files`、`urls`、`items`、`scope_note`、`rejected`、`unverified`），协调员必跑 `node scripts/worker-accept.mjs check --receipt-file <路径> --repo <仓>`（支持 `--base-ref`、`--check-worktree`、`--allow-base-test-edit`、`--record`）。退码 `0` PASS、`2` WARN（纯文字无实证须抽查）、`1` FAIL（缺文件/临时路径/未推远端/越界/`[BASE TEST EDITED]` 擅改基准测试）；智能识别合并提交父提交（`upstream-into-branch` 取 `p2`，`feature-into-main` 取 `p1`），共享主线只查声明文件，连续 2 轮同错触发停滞换路。
- **停滞后换路、入口处理与 PDF/长图护栏（v0.8）**：连续 2 轮同错先排除环境故障，再干净重开新路（保留硬约束与主人原话，多路比选验收放副本外）；能在建会/改期/建卡入口当场处理的事不靠高频轮询补漏；PDF/长图先抽文字再拼缩略图，每轮最多读 2 张（防单轮读整份 PDF 页面图导致请求超时卡死）。
- **保持一致的默认模型配置**：避免运行中途临时切换模型击穿提示词缓存（跨模型切换会让大量历史输入按全价重算）。Bot 默认、常规定时与干活会话尽量沿用一套一致的默认模型配置；仅少数低频深度复盘/审计类定时任务按需显式指定（模板可选填 `model`/`effort`，`install-automations.mjs` 会透传为 `--model`/`--effort`）。
- **动底层前「3 句话报备」**：停后台服务、批量改定时/配置、大量删改或改核心架构前（以及主人连续两轮只回「好/行」时），先用 3 句大白话说明「① 病根是什么 ② 哪些进保护区绝不动 ③ 改完一眼可见的变化」，确认后再动手。
- **主对话（Home）只用来跟主人说话、拍板、转派**。预计超过十来次工具调用的活，派干活会话，别在主对话里接着干；白天长对话收尾或换话题时也建议按需新开对话，避免历史滚胖后每轮重算。
- 参数以 `orca orchestration worker-start --help` 为准。

### 在哪里干活（同一份目录别多人同时写）
- 会改代码、改多个文件的：用 `--worktree new-child` 在新的工作副本里开，别占主线目录。
- 只读查资料、只记账的：可以用主线（`--worktree current`）。
- 在主线上提交前：先 `git pull --rebase`，只 `git add` 自己改的文件（不要 `git add -A`），提交后马上 push，别让提交在本地过夜。

### 全局并发上限：两个 Bot 合计最多 4 个
同时在跑的干活会话最多 4 个，超了排队，不要各数各的。数法：

```
orca orchestration worker-list --terminal-state active --json
```

只数 `outcome` 是 `in_progress`、`liveness` 是 `live` 的。注意：不带 `--run` 时，在 Bot 对话里跑只列出这个对话所属的那一轮，可能少数；`worker-guard` 在对话之外跑，数的是全部。已经满了，就把这件事记进待办，下一轮醒来再派。

### 成批的活合成一个
- 同类事成批（几十条要查、要发、要改）：先写脚本批量跑，别一件一个会话。
- 同一个任务分好几波做（分批发送、分批核对）：一个脚本或一个会话跑完所有波次，别一波开一个。

## 2. 守护与体检（零 token）

大原则：**先用不花 token 的小脚本判断「有没有事」，有事才叫醒 AI。** Orca 的定时任务有个 `--precheck`：开跑前先跑一条命令，退出码 0 才叫醒 AI，1 就跳过。这套工具里的守护都是这么做的。

### 守护巡逻（运维管家的常驻任务，每 10 分钟）
`scripts/patrol.mjs` 做三件事，自己把事做完，只有「新急项」才返回 0 叫醒运维管家：
1. `worker-guard`：干活会话跑满 45 分钟提醒收尾（只提一次）、跑满 90 分钟强制叫停并转告派它的 Bot；同时在跑超过 4 个转告各 Bot 别再加派。时限可在 `config.json` 里加 `"guard": {"softMin":45,"hardMin":90,"maxParallel":4}` 调整。归属按工作目录认：在 `workRoot` 里的算工作执行官，其余算运维管家。随时看在途会话实时看板：`node scripts/workers.mjs status`（脚本用加 `--json`）。
2. `home-rollover`：凌晨 2 点到 6 点、主对话静置 3 小时以上、距上次换新 7 天以上，就给 Bot 开一个新的主对话（SOUL、记忆、事项卡都不受影响，最后几轮存在 Bot 文件夹 `state/prev-home-tail.md`）。`node scripts/home-rollover.mjs status` 看现状。
3. `collab-audit --gate`：有新的急项才叫醒运维管家，同一项 24 小时内不重复叫。

所以「守护巡逻」在 Orca 的运行记录里绝大多数是「跳过」，这是正常的，不花钱。

### 协作体检（运维管家每周一）
`node scripts/collab-audit.mjs` 只打印比上一份新出现的问题：

| 问题 | 含义 | 怎么处理 |
|---|---|---|
| dup-t（急） | 两个 Bot 各有一张没关的卡、同一任务号 | 留一张，另一张取消或转派 |
| guard / runaway / parallel（急） | 超时保险失灵、会话失控、并发超限 | 先叫停，再建卡 |
| ops-ext | 运维管家名下有对外沟通类的卡 | 转给工作执行官 |
| once-home | 一次性任务跑进主对话 | 改成新对话 |
| once-grace | 一次性任务错过补跑宽限过长 | 时效类 15，其余 60 |
| chat-loop | 不密的定时任务复用同一个对话 | 改成每次新开 |
| wake-rate | 没闸门的定时任务 7 天叫醒 AI 太多次 | 加闸门 |
| reconcile | 对账 7 天放行太多次 | 看值班说明是否频繁在改 |

`--all` 全部打印，`--urgent` 只看急项，`--json` 给脚本读。

### 省 token 的四道闸
1. **precheck 先挡**：新写任何定时任务，先想清楚「没有新输入时怎么不叫醒 AI」。工具包自带三个闸门（`scripts/gates.mjs`）：`reconcile`（值班说明和值班任务都没变就不对账）、`changed`（工作目录自上次放行后有新改动才放行）、`window`（只在发送窗口放行）；再加上原来的工作日闸 `workday.mjs`。要加别的（比如「有新消息才放行」）照这个模式写小脚本，退出码 0 放行、1 跳过。
2. **反复跑的定时任务一律新开对话**（`--runs-in new`）：长期复用一个对话，每次调用都要重发全部历史。
3. **主对话定期换新**：见上面的 `home-rollover`。
4. **成本护栏**：`collab-audit` 的 wake-rate 是粗的一档。想更细，可以按任务统计 `orca automations runs` 里不是 `skipped_precheck` 的次数，超过自己平时水平的 3 倍就提醒；按会话统计 token 取决于你用的 AI 工具，工具包不内置。

## 3. 一次性任务：只用 bot-once

Bot 自己建的一次性定时任务（会前提醒、到期复查、定点发送）不传 `--runs-in` 会默认跑进主对话，而且错过补跑宽限默认 720 分钟，电脑睡醒后会补发早就过时的提醒。所以一律：

```
node scripts/bot-once.mjs --bot <Bot名> --name <任务名> --at "2026-12-20 10:00" --prompt <话> [--urgent] [--send-window]
```

固定新开对话；宽限 60 分钟，`--urgent`（时效类）15 分钟；`--send-window` 只在工作日 9 点到 19 点真跑，窗口外这次就跳过、不补。时间按 `config.json` 里的时区。

## 4. 事项卡：查重、转派、建错了怎么办

- **建卡、外发与退出码契约（v0.7/v0.8）**：
  - 查重：`node scripts/bot-item-new.mjs --bot <自己> --title <标题> [--who <对方>]`（2/3/4 位 `T` 号、`Pxx-<ID>` 子号及同联系人基础 `P` 号回消息查重，`[提醒]` 独立分桶，同 Bot 同桶命中退码 **`3`**）。
  - 正式待批卡：`node scripts/bot-card.mjs new <spec.json> [--fp-file <p>] [--fp-cmd <label=cmd>]`（一卡一问、禁打包清单与内部黑话、原文逐字在前、小结在后、可选 `undo`/`unverified`、命令存 `exec`）。退出码 **`3`**=同号重复未关卡、**`4`**=命中已启用 L2 免批规则（含 `internal.small_reversible`，办完记 `trust-ladder.mjs log`）、**`5`**=材料指纹或内容绑定 `content_binding` 失配（支持 `--expect-hash`/`--check-spec` 硬拦）、**`6`**=出站命中真实密钥（`secret-guard.mjs`，零回显）。
  - 有副作用外发：`node scripts/outbound-guard.mjs run`（四态幂等台账；超时/异常落 `Unknown`，退码 **`4`** 须先 `reconcile --probe-cmd` 对账，退码 **`6`** 密钥拦截）；详细排障见 [reliability.md](reliability.md)。
- **账本、WIP 与衰减护栏（v0.7/v0.8）**：停方案前先跑 `duty-ledger.mjs impact`；控制单仓在制品跑 `wip-guard.mjs check/admit/park/unpark`（`wip_pool: parked` 静音常规提醒并保留硬 `due`；`admit` 支持进一出一硬闸与豁免保护退码 `2`）；低活跃巡检挂 `decay:<key>` 使用 `decay-guard.mjs` 自动降频休眠；`rearview.mjs anomalies --days 7` 查封闭词表异常排行。

### 按层排障速查表（排查铁律）
| 层级 | 先查哪份轨迹 | 根治动作（脚本优先，提示词最后） |
|---|---|---|
| 第 1 层：外壳与权限闸 | `state/gates.log`、`state/trust-ladder-log.jsonl`、`secret-guard.mjs` 退码 `6` | 补硬闸条件、调整 `trust-ladder` 策略（1 错即降级） |
| 第 2 层：循环验真与终态 | `worker-accept.mjs`、`state/bot-card/<id>.json`、`state/action-ledger.json` | 指纹与内容绑定（退码 `5`）、外发先对账（退码 `4`）、防改基准测试 |
| 第 3 层：流程依赖与版本 | `duty-ledger.mjs audit`、`opt-ledger.mjs due`、`rearview.mjs anomalies` | 修账本依赖、对齐正本清理漂移、无改前数不改阈值 |
- **转派**：事情归另一个 Bot 管，不自己干，建卡转过去：`orca bot item reassign <卡号> --to bot:<名字> --note <要点>`。转出方回主人时给卡片链接，说「已转给 xx，进度看这张卡」，别给对方对话的链接。接手方干完写结论、`orca bot item done`，再 `node scripts/bot-duty.mjs tell --from <自己> <转出方> "第 N 号卡已完成：<一句结论>"`。等主人拍板的事，由接手方建待批卡，不要转回转出方。分工原则：机器、Orca 任务本身的问题归运维管家；跟谁联系、发什么话、项目推进一律归工作执行官。
- **建错了地方怎么纠正**：
  - 找错 Bot：**不动手**，直接建卡 `reassign` 给对的 Bot（或主人），回一句已转。
  - 任务建在错的项目里：在对的项目下用 `ws.mjs new-task` 建新卡，把内容搬过去，旧卡开头写「已移至 Txx」后用 `ws.mjs finish-task` 归档；提到旧任务号的事项卡，用 `bot-duty tell` 请原 Bot 改标题或转派。（工具包只管一个工作目录；如果你有好几个仓，照这个步骤手搬，并且旧卡里留指针，别两边各留一张。）
  - 一件事两个 Bot 各建了一张：留先建的，另一张 `orca bot item cancel` 并写明「重复，见 #N」。
- **`bot-duty tell`**：让 Bot 在一个新对话里接话。默认新对话（别把越滚越长的主对话反复叫醒），话要自包含（卡号、完整命令写进去）；确实要接主对话上下文才加 `--home`。错过只补跑 10 分钟，任务名带秒和随机后缀防撞名。

## 5. 记忆分处

Orca 每次叫醒 Bot，会把 `MEMORY.md` 和 `memory/` 整段塞进对话，所以：
- `MEMORY.md`、`memory/`：只放每轮都要用的事实，一行一件，带日期。
- `playbooks/`：某个定时任务才用的手册（期限巡检细则、告警规则、下一步动作卡规矩）。Orca 不自动注入，任务指令里点名才读。
- `state/`：按天生成的去重基线、提醒记录（`reminded-*.md`）、换新主对话前存的尾档。
- `retired/`：收官项目的手册。

## 6. 巡检出动作

巡检别只报问题，能往前推的项配一个下一步动作，建一张待批卡，主人批了才执行。一个动作一张卡，每个 Bot 每轮最多 5 张，卡片自带全部上下文，对外的动作一律先批。完整规矩在 Bot 的 `playbooks/action-cards.md`。

## 7. 可选：多台电脑轮流当值班机（进阶）

Bot 和定时任务只存在建它的那台电脑。想「换一台电脑接班」，需要有一个所有机器都认的「值班机开关」（比如工作仓库里的一个文件），每个定时任务的 precheck 第一段先看自己是不是值班机，不是就不放行；换机后，旧机上没关的事项卡要在新机重建。这是进阶做法，工具包不内置，只建议：想做时让 AI 按你的机器情况现场设计，并先在 `--dry-run` 下走一遍。
