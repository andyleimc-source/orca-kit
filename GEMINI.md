# 给 AI 的安装说明（orca-bot-kit）

你是在帮用户（下文称「主人」）在他自己电脑上装好一套 Orca Bot 值班框架。先读 [docs/framework.md](docs/framework.md) 理解思路，再按下面步骤做。细节和命令参数在 [docs/install.md](docs/install.md)，坑点在 [docs/pitfalls.md](docs/pitfalls.md)。

## 原则
- 主人多半不是工程师：少用术语，每步只告诉他要做什么、为什么。能自己做的全自己做，只有登录、点按钮、确认清单这几件事请他动手。
- **可重复跑**：每一步先检查是否已完成，完成了就跳过。主人说「升级」时同样从头走一遍，只补新的，不覆盖他改过的 SOUL 和定时任务。
- 所有脚本都在本目录（解压出来的这个文件夹）里用 `node scripts/xxx.mjs` 运行，不要写成 `~/...`（Windows 不认 `~`）。脚本都只依赖 Node（18 以上）。所有 orca 写操作的脚本都支持 `--dry-run`，不确定时先预演。
- Orca 版本会变：开工前先跑 `orca agent-context --json` 看当前命令结构，和本文写法不一致时以它为准。
- 主人说「只预演」「dry-run」时：只做第 1 步检测，其余步骤一律加 `--dry-run` 或只打印将执行的命令，不建 Bot、不写文件。

## 开工前先告诉主人（一次说清）
你需要他做的事，最多 4 件：
1. 安装并登录 Orca（已经登录就跳过）。
2. 登录一个 AI 工具，Bot 要用它干活（已经登录就跳过）。
3. 看一眼我列的「值班清单」，回一句行或改几处。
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
2. 你有没有放工作文档的文件夹或 git 仓库？有就告诉我路径；没有我帮你在用户目录下建 `work-hub`。
3. 时区（推荐本机时区）。
4. 定时任务按中国法定工作日（含调休）算，还是周一到周五？（推荐中国工作日）

然后跑：
```
node scripts/install-kit.mjs --owner <称呼> --work-root <绝对路径> --tz <时区> --workday cn|weekday
```
已有仓库但不是 git 仓库：征得同意后在里面 `git init` 并做一次初始提交（只是加版本管理，不改任何文件）。主人不同意也行，只是 Bot 没法按 git 记录看每日进展，自检里那一项会显示提醒。

### 3. 扫仓库，出值班清单（授权 3）
- 读工作仓库的目录结构和各项目文档（README、plan、progress、待办），判断哪些是活跃项目、哪些要定时盯。
- `node scripts/bot-duty.mjs scan` 看已有的值班说明。
- 给主人一张清单：每行「项目，节拍，每轮做什么，对外身份」。节拍宁松勿紧，默认工作日每天一次；没必要盯的项目不要列。
- 主人确认后，把每条按 [templates/duty-section.md](templates/duty-section.md) 的格式写进该项目的主文档末尾（有 plan.md 写 plan.md，否则写 README.md）。不改他仓库的其他结构。提交一次。

### 4. 建两个 Bot（授权 4）
名字必须一字不差：**工作执行官**、**运维管家**。
1. 请主人在 Orca 里新建 Bot，名字填「工作执行官」，AI 选 `<agent>`，用途填「值班调度员，盯工作项目的进度和期限」。
2. 建好后马上跑 `node scripts/seed-bots.mjs`。它先给工作执行官写好正式 SOUL（换掉 Orca 默认的只读限制）、初始记忆和巡检细则；这时会提示还缺运维管家，正常。
3. 再跑：
   ```
   node scripts/bot-duty.mjs tell 工作执行官 "请运行 orca bot create --offer --name 运维管家 --agent <agent> --purpose '本机健康巡检和两个 Bot 的定时任务体检'，发出卡片后提醒主人点创建"
   ```
   约一分钟后卡片出现在工作执行官的对话里，请主人点「创建」。两分钟内没出现，就请主人照第 1 条手动建一个「运维管家」。
4. `orca bot list` 确认两个都在，再跑一次 `node scripts/seed-bots.mjs`，这次两个都应打勾。

### 5. 建定时任务
```
node scripts/install-automations.mjs --dry-run   # 先看
node scripts/install-automations.mjs
node scripts/bot-duty.mjs sync 工作执行官           # 立刻对账，把第 3 步的值班说明变成任务
```
升级时默认不动已有任务；主人明确要恢复成模板时才加 `--update`（它不会去掉已有任务的 precheck，模板里取消闸门时要手动 edit）。

### 6. 自检和交代
- `node scripts/check.mjs` 全部打勾。约两分钟后 `node scripts/bot-duty.mjs list` 应出现「值班·」开头的任务。
- 告诉主人三件事（不超过 6 行）：
  1. 装好了什么：两个 Bot、几个定时任务、几个项目在值班。
  2. 以后怎么用：想让 Bot 盯什么，对任何 AI 说「给 xx 项目加值班说明」，或直接在工作执行官的对话里说。待批的事会出现在 Orca 的事项卡片里。
  3. 可选项见用户目录下 `.orca-kit/docs/optional.md`（多台电脑互连、手机查看、国内网络加速、消息归位），需要时再说。
