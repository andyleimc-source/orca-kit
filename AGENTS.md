# 给 AI 的安装说明（orca-kit）

> English guide: [AGENTS.en.md](AGENTS.en.md)

你是在帮用户（下文称「主人」）在他自己电脑上装好一套 Orca 工作体系：两个 Bot（工作执行官、运维管家）加一个工作目录。工作目录没有就新建，已有就帮他梳理升级。先读 [docs/framework.md](docs/framework.md) 理解思路，再按下面步骤做。细节和命令参数在 [docs/install.md](docs/install.md)，坑点在 [docs/pitfalls.md](docs/pitfalls.md)。

## 原则
- 主人多半不是工程师：少用术语，每步只告诉他要做什么、为什么。能自己做的全自己做，只有登录、点按钮、确认清单这几件事请他动手。
- **可重复跑**：每一步先检查是否已完成，完成了就跳过。主人说「升级」时走文末「升级」一节，只补新的，不覆盖他改过的 SOUL 和定时任务。
- 所有脚本都在本目录（解压出来的这个文件夹）里用 `node scripts/xxx.mjs` 运行，不要写成 `~/...`（Windows 不认 `~`）。脚本都只依赖 Node（18 以上）。所有 orca 写操作的脚本都支持 `--dry-run`，不确定时先预演。
- Orca 版本会变：开工前先跑 `orca agent-context --json` 看当前命令结构，和本文写法不一致时以它为准。
- 主人说「只预演」「dry-run」时：只做第 1 步检测，其余步骤一律加 `--dry-run` 或只打印将执行的命令，不建 Bot、不写文件。

## 开工前先告诉主人（一次说清）
你需要他做的事，最多 4 件：
1. 安装并登录 Orca（已经登录就跳过）。
2. 登录一个 AI 工具，Bot 要用它干活（已经登录就跳过）。
3. 看一眼我列的「工作目录方案」和「值班清单」，回一句行或改几处。
4. 在 Orca 里创建两个 Bot：第一个手动建，第二个我会发一张卡片，他点「创建」就行。

## 步骤

### 1. 检测
- 系统、Node 版本（`node -v`，低于 18 先引导装 Node LTS）。
- Orca：Mac 看 `/Applications/Orca.app`，命令行 `orca` 不在 PATH 时用 `/Applications/Orca.app/Contents/Resources/bin/orca`；Windows 看开始菜单里有没有 Orca。没装就让主人去官网下载安装 Orca（stablyai 出品的多 agent 终端；找不到官网就问分享这个工具包给他的人），打开后登录账号。**授权 1**
- 找不到 `orca` 命令（常见于 Windows）：在 Orca 安装目录里找 `orca` 或 `orca.cmd`，设环境变量 `ORCA_BIN=<它的绝对路径>` 后再跑脚本。
- `orca status --json` 能通说明 Orca 在运行。
- `orca agent installed` 看装了哪些 AI 工具。挑一个主人已登录的（问他平时用哪个），记为 `<agent>`。一个都没登录就请他登录一个。**授权 2**
- git：`git config user.email` 为空就问主人用什么名字和邮箱，帮他 `git config --global user.name/user.email` 设好（后面要提交）。
- 读用户目录下 `.orca-kit/config.json`，存在说明装过，这次是升级：访谈只问有变化的。

### 2. 访谈（一次问完，每问带推荐答案）
1. 怎么称呼你？（Bot 汇报时用）
2. 你有没有放工作文档的文件夹或 git 仓库？有就告诉我路径；没有我帮你在用户目录下建 `work-hub`。（不建在桌面：Mac 的桌面常开着 iCloud 同步，会把 git 仓库弄坏。想在桌面看到，装好后拖一个替身过去。）
5. 你做什么工作、管哪几块事、今年最重要的目标是什么？（用来挑职业包，见第 3 步）
3. 时区（推荐本机时区）。
4. 定时任务按中国法定工作日（含调休）算，还是周一到周五？（推荐中国工作日）

然后跑：
```
node scripts/install-kit.mjs --owner <称呼> --work-root <绝对路径> --tz <时区> --workday cn|weekday
```
已有仓库但不是 git 仓库：征得同意后在里面 `git init` 并做一次初始提交（只是加版本管理，不改任何文件）。主人不同意也行，只是 Bot 没法按 git 记录看每日进展，自检里那一项会显示提醒。

### 3. 工作目录方案和值班清单（授权 3）
先读 `workspace/RULES.md` 和 `workspace/ENTITIES.md`，跑 `node scripts/ws.mjs packs` 看有哪些职业包。

**新建的目录**（第 2 步刚建的）：按访谈第 5 问挑 1 到 3 个职业包（只有采购、法务这类没预制的岗位，照 `workspace/packs/PACK-SPEC.md` 现场写一个放进他的 `entities/`）。把今年目标里的大事拟成 1 到 3 个项目。

**已有的目录**：不动他原有的结构，先只读摸清：项目怎么分的、有没有通讯录或客户名单之类的表、文档放哪。再跑 `node scripts/ws.mjs scan --root <目录>` 看信号。出一张「整理清单」，每条写发现了什么、打算怎么改、为什么，比如：加 `entities/` 并把散在各处的联系人收进人表；老通讯录原地登记进 `schema.json` 不搬家；加某个职业包；补 `CLAUDE.md` 指向规则正本。他原有的命名和目录能沿用就沿用，不硬套 `P`/`T` 编号。

然后读各项目文档判断哪些要定时盯，`node scripts/bot-duty.mjs scan` 看已有的值班说明，出值班清单：每行「项目，节拍，每轮做什么，对外身份」。节拍宁松勿紧，默认工作日每天一次；没必要盯的不列。职业包 `PACK.md` 里的「工作节奏」可以直接拿来当候选。

两张清单一起给主人，按编号批。批了再动手：`ws.mjs add-pack <包名>`、`ws.mjs new-project <slug>`、整理清单逐条做；值班说明按 [templates/duty-section.md](templates/duty-section.md) 写进对应项目主文档末尾。做完 `ws.mjs check`，提交一次。

### 4. 建两个 Bot（授权 4）
名字必须一字不差：**工作执行官**、**运维管家**。
1. 请主人在 Orca 里新建 Bot，名字填「工作执行官」，AI 选 `<agent>`，用途填「值班调度员，盯工作项目的进度和期限」。
2. 建好后马上跑 `node scripts/seed-bots.mjs`。它先给工作执行官写好正式 SOUL（换掉 Orca 默认的只读限制）、初始记忆和巡检细则（放在 Bot 文件夹的 `playbooks/`，不放 `memory/`）；这时会提示还缺运维管家，正常。
3. 再跑：
   ```
   node scripts/bot-duty.mjs tell --home 工作执行官 "请运行 orca bot create --offer --name 运维管家 --agent <agent> --purpose '本机健康巡检和两个 Bot 的定时任务体检'，发出卡片后提醒主人点创建"
   ```
   约一分钟后卡片出现在工作执行官的对话里，请主人点「创建」。两分钟内没出现，就请主人照第 1 条手动建一个「运维管家」。
4. `orca bot list` 确认两个都在，再跑一次 `node scripts/seed-bots.mjs`，这次两个都应打勾。

### 5. 建定时任务
```
node scripts/install-automations.mjs --dry-run   # 先看
node scripts/install-automations.mjs
node scripts/bot-duty.mjs sync 工作执行官           # 立刻对账，把第 3 步的值班说明变成任务
```
运维管家会多一个「守护巡逻」任务（每 10 分钟，零 token，管干活会话限时和并发，只有新急项才叫醒 AI，运行记录里大多是「跳过」，属正常）。升级时默认不动已有任务；主人明确要恢复成模板时才加 `--update`（它不会去掉已有任务的 precheck，模板里取消闸门时要手动 edit）。已装过的人升级用 `--migrate`，见下面「升级」。

### 6. 自检和交代
- `node scripts/check.mjs` 全部打勾。约两分钟后 `node scripts/bot-duty.mjs list` 应出现「值班·」开头的任务。
- 告诉主人三件事（不超过 6 行）：
  1. 装好了什么：两个 Bot、工作目录在哪、装了哪些职业包和实体表、几个定时任务、几个项目在值班。
  2. 以后怎么用：运维管家每周一会体检工作目录，提最多 3 条整理建议等他批。想让 Bot 盯什么，对任何 AI 说「给 xx 项目加值班说明」，或直接在工作执行官的对话里说。待批的事会出现在 Orca 的事项卡片里。
  3. 提醒主人一件事：Bot 的主对话（直接跟它聊天的那个）会在凌晨至少隔 7 天换成新的，之前的聊天记录不在了，但 Bot 的记忆、定时任务和事项卡片都在，要留的话别只放在聊天里。
  4. 派活和守护的规矩见用户目录下 `.orca-kit/docs/dispatch.md`（Bot 自己会读，不用主人看）。
  5. 可选项见用户目录下 `.orca-kit/docs/optional.md`（多台电脑互连、手机查看、国内网络加速、消息归位），需要时再说。

## 升级（主人已装过，说「按 AGENTS.md 升级」）

原则不变：只补新的，不覆盖主人改过的 SOUL、定时任务和工作目录。按这个顺序，每步先 `--dry-run` 给主人看会改什么：

1. `node scripts/install-kit.mjs`（不带参数，沿用原配置）：把新版文档、脚本、模板复制到 `~/.orca-kit/`，`config.json` 和 `ops/`、`state/` 不动。
2. 定时任务先升级，再动 Bot 文件夹（因为旧任务指令里写着旧的手册路径，下一步会把手册搬走）：
   ```
   node scripts/install-automations.mjs --migrate --dry-run   # 先看
   node scripts/install-automations.mjs --migrate
   ```
   它只补升级字段：缺的闸门接在原 precheck 后面、复用主对话的改成每次新开对话、指令里旧的 `memory/` 手册和提醒记录路径改到 `playbooks/`、`state/`，并新建缺的任务（如「守护巡逻」）。**不动节拍，也不动主人改过的指令。**
3. `node scripts/seed-bots.mjs`：SOUL 里由 `<!-- orca-kit:pointers -->` 包起来的几行指针更新成新版（块外是主人的，一个字不动，旧文件备份为 `SOUL.md.bak`）；把旧的 `memory/` 下的手册、提醒记录搬到 `playbooks/`、`state/`（不覆盖已有的）；补上新手册 `action-cards.md`；`MEMORY.md` 只追加一行升级说明。
4. `node scripts/check.mjs` 全部打勾，再跑一次 `node scripts/bot-duty.mjs sync 工作执行官` 确认对账闸门正常（没变化会提示「跳过」）。
5. 告诉主人新增了什么（不超过 6 行）：干活会话限时和并发上限、对账和摘要不再空转、巡检建议带下一步动作卡、一次性任务统一入口、双轨时间发现（`due-scan.mjs`）与关联联动改期（`task-link-cascade.mjs`）及建卡分桶防互锁，以及 0.6.0 的单模型防缓存失效建议、`install-automations.mjs` 可选 `model`/`effort` 透传、动底层前 3 句话报备、长输出超 40 行落盘摘要和 `workers.mjs status` 实时看板，具体见 `CHANGELOG.md`。别忘了说一句：主对话会在凌晨至少隔 7 天换新，聊天记录不在了，记忆、任务和卡片都在。已有的定时任务指令保留主人自己的写法，新的巡检手册和下一步动作卡规矩通过 SOUL 里的指针块带给 Bot。

