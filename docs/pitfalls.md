# 踩过的坑

1. **会话结束 60 秒后，它启动的后台进程会被清掉。** Bot 或 Orca 会话里直接 nohup、Popen 起的常驻进程，会继承 Orca 的进程树标记，会话结束约 60 秒就被杀。要长期跑的守护进程，交给系统托管：Mac 用 launchd（launchctl），Windows 用任务计划程序。
2. **`--runs-in chat` 会让对话越积越长。** 固定对话的任务，每轮都接着上一轮聊，每次调用都要把全部历史重发一遍，越来越慢越来越贵。反复跑的定时任务一律用 `new`，每轮新开；只有确实要接主对话上下文的才例外。主对话本身也会越滚越长，守护巡逻会在凌晨给它换新。
3. **新建 Bot 的 SOUL 默认带「只读」限制。** 不改的话 Bot 什么都不敢写。`seed-bots.mjs` 会换成正式 SOUL（旧的备份为 SOUL.md.bak）。
4. **Bot 文件夹里的 AGENTS.md、CLAUDE.md、bot.json 是 Orca 生成的。** 改了会被覆盖，只改 SOUL.md、MEMORY.md 和 memory/。
5. **记忆不能手删。** 手动删掉的 MEMORY 行会被放回来，要用 `orca bot memory forget`。
6. **在普通终端里跑 `orca orchestration send` 会报找不到终端。** 要给 Bot 传话用 `bot-duty tell`（原理是建一个一分钟后执行的一次性任务，在 Bot 的一个新对话里说出来，话要自包含）。
7. **卡片里的选项没被点过，状态会一直停在「Needs you」。** 主人口头批了，用 `bot-duty tell` 转达给 Bot，让它更新卡片。
8. **Bot 的定时任务读不到项目的规则文件。** 它跑在 Bot 自己的文件夹。重活用 `orca orchestration worker-start` 在项目目录开干活会话。
9. **手动点「立即运行」会跳过 precheck 闸门。** 测试时注意，周末手动跑一样会执行。
10. **Bot 名字必须一字不差。** 脚本和任务都按名字认 Bot，改名后要同步改 templates/automations.json 和 SOUL 里互相提到的名字。
11. **审稿给手机看的页面别只发本地路径。** 手机上的 Orca 打不开电脑上的 `file://` 文件，带图片的页面要发到线上再给链接。
12. **Orca 设置页里的 MCP 名单别乱加需要登录授权的服务**（比如 Figma）。这类要加到 AI 工具自己的配置里。
13. **Bot 自己建的一次性任务默认跑进主对话，补跑宽限默认 720 分钟。** 不传 `--runs-in` 就进主对话；电脑睡醒后会补发早就过时的提醒。一律用 `scripts/bot-once.mjs` 建（固定新对话，宽限 60 分钟，时效类 15 分钟）。
14. **precheck 里 PATH 很短。** Orca 跑闸门命令时找不到 `orca`、`node`、`git`。闸门命令里一律写绝对路径（`install-automations.mjs` 已经这么生成），脚本里自己找 `orca` 的位置（`lib.mjs` 已处理）。
15. **`orca ... --json` 的输出不一定是单行。** `worker-show --full` 是多行缩进的 JSON，前面还可能混着提示行；按行解析必崩。要整段解析，失败再从第一个 `{` 起重试（`lib.mjs` 的 `parseJson`）。另外 worker 的开始时间在 `result.dispatch.dispatchedAt` 下，不在最外层。这个坑让一次「90 分钟强制叫停」悄悄失灵过。
16. **「跑满 40 分钟就停」写在指令里只靠 AI 自觉。** 长会话每次调用都重发全部历史，一个会话能烧掉几千万 token。靠守护巡逻（`worker-guard`）按时间强制提醒和叫停，指令里的话只是第一道。
17. **`orca orchestration worker-list` 不带 `--run` 时，在 Bot 对话里跑只列这个对话所属的那一轮。** 数并发会少数。全局数要在对话之外跑（`worker-guard` 就是）。
18. **两个 Bot 各建了同一任务号的卡。** 一件事干两遍。建卡前用 `bot-item-new.mjs` 查重；找错 Bot 的活只转卡、不动手。
19. **旧版把巡检手册和提醒记录放在 `memory/`。** `memory/` 每次醒来都整段读进对话，白白变胖。0.4.0 起手册放 `playbooks/`、提醒记录放 `state/`，升级时 `seed-bots.mjs` 会自动搬过去。
