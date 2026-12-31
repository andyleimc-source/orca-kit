# 安装与运行细则

主流程见根目录 AGENTS.md，这里放 Bot 运行时要查的细则。

## 文件位置
| 东西 | 位置 |
|---|---|
| 工具、文档、模板 | `~/.orca-kit/`（每次安装或升级覆盖） |
| 配置 | `~/.orca-kit/config.json`（称呼、工作仓库、时区、工作日规则） |
| 闸门和守护的状态、日志 | `~/.orca-kit/state/`（`gates.json`、`gates.log`、`worker-guard.json`、`collab-audit.json`、`bot-card/`、`trust-ladder.json`、`trust-ladder-log.jsonl`、`decay-guard.json`、`action-ledger.json`、`rearview.jsonl`、`worker-accept-history.jsonl`；升级不动） |
| 运维管家的记录 | `~/.orca-kit/ops/`（git 管理，`optimizations.json` 也在其中，升级不动） |
| Bot 的家 | `~/.orca/bots/<目录>/`，按 bot.json 的 name 认 Bot。SOUL.md、MEMORY.md、memory/ 可以改；AGENTS.md、CLAUDE.md、bot.json 是 Orca 生成的，改了会被覆盖。`playbooks/`（巡检手册）、`state/`（去重基线）、`retired/`（收官项目手册）是本工具加的，Orca 不会自动读进对话，任务指令点名才读 |

## 对账
工作执行官每天 7:50 跑一次，也可以 `bot-duty sync 工作执行官` 立刻跑。这个任务带前置闸（`gates.mjs reconcile`）：值班说明和值班任务都没变就不叫醒 AI；`bot-duty sync` 也走这道闸，要强制跑加 `--force`。

1. `node ~/.orca-kit/scripts/bot-duty.mjs scan` 列出工作仓库里所有「## 值班说明」（跳过 archive 目录），只看「归谁」是工作执行官的。已归档、已结束的项目不算。
2. 每条节拍对应一个定时任务，名字叫「值班·<项目简称>·<节拍人话>」，比如「值班·官网改版·工作日 09:30」。指令只写一句：`按 <该文档的绝对路径> 的值班说明执行本轮。`
3. 建任务的写法：
   ```
   orca automations create --bot 工作执行官 --name "值班·<项目>·<节拍>" \
     --trigger "<5 段 cron>" --timezone <config 里的时区> --runs-in new --results-to chat \
     --prompt "按 <文档路径> 的值班说明执行本轮。" \
     [--precheck "\"<node 路径>\" \"~/.orca-kit/scripts/workday.mjs 的绝对路径\""]
   ```
   - 节拍里带「工作日」的加 precheck（node 路径和 workday.mjs 路径都从 config.json 取，写绝对路径）。
   - 一律 `--runs-in new`（每轮新开，上下文干净）。固定对话会让历史越滚越长、每次调用越贵，只有确实要接主对话上下文的才例外。
4. 缺的建，节拍变了用 `orca automations edit <id>` 改，项目归档或删了值班说明的 `orca automations remove <id>`。
5. **只动名字以「值班·」开头的任务**。常驻任务、临时一次性任务一律不碰。
6. 有增删改就在对话里列一句；没有就只回 NO_REPLY。

## 值班说明的写法
格式见 `templates/duty-section.md`。规矩：
- 「每轮做什么」只写指针（看哪个文件、用哪个技能），细节留在项目文档里。
- 对外动作默认先批；值班说明只能比这更严。要放宽，写明「主人 YYYY-MM-DD 授权」。
- 调节拍、改规矩、撤值班：只改值班说明，再 `bot-duty sync`。不改 Bot 的 SOUL。

## 健康巡检（运维管家）
- 跑 `node ~/.orca-kit/scripts/health.mjs` 拿快照。
- 可以自主做的：清可重建缓存（npm 缓存、`~/.cache` 下明确是缓存的子目录、Xcode DerivedData 等），结束已经没有父进程、长时间空转的命令行孤儿进程。
- 不可以做的：删用户文件，动正在用的应用和会话，强杀前台 GUI 应用，停系统服务，改系统权限。
- 拿不准的：建事项卡片，写清是什么、占多少、推荐怎么处理，等主人点。
- 结论记进 `~/.orca-kit/ops/YYYY-MM.md`，报过的问题指纹记进 `ops/fingerprints.md`，然后在 ops 目录 git commit。

## 工作目录体检（运维管家）
规则正本 `~/.orca-kit/workspace/RULES.md`，实体表写法 `workspace/ENTITIES.md`。
- `node ~/.orca-kit/scripts/ws.mjs scan --json` 给出确定的信号：实体表校验问题、表内疑似重复、表头相似的 md 表格、联系方式散在 md 里的文件、久未动的项目和任务、inbox 积压。
- 脚本找不出「新冒出来的反复出现的东西」，这一步靠你读最近两周的 git 改动判断：同一个人、机构、产品、合同在 3 个以上项目里反复出现，就是该建表或补关联的信号。也看主人的岗位有没有对应的职业包还没装（`ws.mjs packs`）。
- 五类建议：建表、补关联、合并重复、清理过时、归档久未动的。每周最多 3 条，按「省主人时间最多」排序。
- 每条一张卡片：标题一句话；描述写证据（文件路径、条数）、改法（动哪些文件、加什么表或字段）、不改的代价；转给工作执行官。主人批了由它改，改完跑 `ws.mjs check`。
- 主人拒了的，指纹（建议类型 + 涉及的表或目录）记进 `ops/workspace-rejected.md`，以后不再提，除非证据翻倍。

## 事项卡片与转派
- 建卡前先 `node ~/.orca-kit/scripts/bot-item-new.mjs --bot <自己> --title <标题> [--who <对方>]` 查重（支持 `T` 号、`Pxx-<ID>` 子号与同联系人基础 `P` 号回消息查重）；正式待批卡走 `node ~/.orca-kit/scripts/bot-card.mjs new <spec.json>`（一卡一问、禁打包清单与黑话、原话逐字在前、小结在后、可选 `undo`/`unverified`；指纹与 `content_binding` 退码 `5`；出站经 `secret-guard.mjs` 退码 `6` 零回显；命中已启用 L2 免批规则退码 `4`）。
- 定时账本、WIP 与外发：`duty-ledger.mjs check/impact/audit` 管孤儿上游熔断与停方案影响面；`wip-guard.mjs check/admit/park/unpark` 控单仓在制品、进一出一与豁免保护；`opt-ledger.mjs add/due/close` 强制先记改前数、7 天复查没效果就撤；`outbound-guard.mjs` 管四态幂等外发与崩后先对账（退码 `4`）；`rearview.mjs` 管封闭词表故障足迹。
- 收活验真：干活会话完工回报附 `[RECEIPT]`，跑 `node ~/.orca-kit/scripts/worker-accept.mjs check --receipt-file <路径> --repo <仓>` 核验文件、已推 commit、改动范围、智能合并提交父提交与基准测试防篡改（`[BASE TEST EDITED]`）。
- 等主人拍板的事：`orca bot item add --title <一句话> --description <背景、选项、推荐> --done-means <怎样算完>`。涉及具体任务时标题以对应 T 编号开头（如「T12 回复待批：某人 · 来源」），方便主人按号回复。
- 转给另一个 Bot：`orca bot item reassign <卡号> --to bot:<名字> --note <要点>`，对方会被叫醒接手。转出方回主人时给卡片链接，说「已转给 xx，进度看这张卡」。
- 接手方干完：`orca bot item comment` 写结论和产出位置，`orca bot item done`，再 `bot-duty tell --from <自己> <转出方> "第 N 号卡已完成：<一句话>"`。
- 主人口头批了但卡片还停在「Needs you」：用 `bot-duty tell` 转达，Bot 会更新卡片。

## 重活怎么干
Bot 的定时任务跑在 Bot 自己的文件夹，读不到项目目录的规则文件。改代码、写长文档这类重活用：
```
orca orchestration worker-start --spec "<要做什么，做完回报什么>" --agent <agent> --worktree path:<项目目录>
```
具体参数以 `orca orchestration worker-start --help` 为准。派活的规矩（一件事一个会话、指令写清目标约束验收、40 分钟或 150 次调用停下报告、改代码的开独立工作副本、两个 Bot 合计同时最多 4 个、成批的活写成脚本）见 `docs/dispatch.md`；超时的由运维管家的「守护巡逻」自动提醒和叫停。

## 守护巡逻与协作体检（运维管家）
- 「守护巡逻」每 10 分钟由闸门脚本 `scripts/patrol.mjs` 完成：干活会话超时提醒与叫停、主对话凌晨换新，只有新的急项才叫醒你。被叫醒时按指令跑 `node ~/.orca-kit/scripts/collab-audit.mjs --urgent --all` 逐项处理。
- 每周 Bot 任务体检先跑 `node ~/.orca-kit/scripts/collab-audit.mjs`（只打印新问题）。处理办法见 `docs/dispatch.md`「守护与体检」。
- 一次性任务一律用 `node ~/.orca-kit/scripts/bot-once.mjs` 建。

## 记忆
- 加一行：直接写进 MEMORY.md，带日期，一行一件事实。
- 删一行：`orca bot memory forget --bot <名字> --fact '<原文>'`（单引号包住；原文里的单引号写成 `'\''`）。手动删会被放回。
- 不存密码、密钥，只记放在哪。
- 分处：`MEMORY.md` 和 `memory/` 每次醒来都整段进对话，只放每轮都要用的事实；巡检手册放 Bot 文件夹 `playbooks/`；提醒记录这类去重基线放 `state/`；收官项目的手册放 `retired/`。
- **夜间记忆整理注意**：Orca 自带的夜间记忆整理若一次净新增超过 6 行会整次作废且进度不前移，连续失败 10 次会自动关闭。保持每天跑（不要改成每周），项目专属口径放 `playbooks/`，避免把长口径堆进 `MEMORY.md`。
