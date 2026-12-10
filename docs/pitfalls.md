# 踩过的坑

1. **会话结束 60 秒后，它启动的后台进程会被清掉。** Bot 或 Orca 会话里直接 nohup、Popen 起的常驻进程，会继承 Orca 的进程树标记，会话结束约 60 秒就被杀。要长期跑的守护进程，交给系统托管：Mac 用 launchd（launchctl），Windows 用任务计划程序。
2. **`--runs-in chat` 会让对话越积越长。** 固定对话的任务，每轮都接着上一轮聊，上下文越来越大、越来越慢。只给每小时一次或更密的任务用；每天一次的用 `new`，每轮新开。
3. **新建 Bot 的 SOUL 默认带「只读」限制。** 不改的话 Bot 什么都不敢写。`seed-bots.mjs` 会换成正式 SOUL（旧的备份为 SOUL.md.bak）。
4. **Bot 文件夹里的 AGENTS.md、CLAUDE.md、bot.json 是 Orca 生成的。** 改了会被覆盖，只改 SOUL.md、MEMORY.md 和 memory/。
5. **记忆不能手删。** 手动删掉的 MEMORY 行会被放回来，要用 `orca bot memory forget`。
6. **在普通终端里跑 `orca orchestration send` 会报找不到终端。** 要给 Bot 传话用 `bot-duty tell`（原理是建一个一分钟后执行的一次性任务，在 Bot 的主对话里说出来）。
7. **卡片里的选项没被点过，状态会一直停在「Needs you」。** 主人口头批了，用 `bot-duty tell` 转达给 Bot，让它更新卡片。
8. **Bot 的定时任务读不到项目的规则文件。** 它跑在 Bot 自己的文件夹。重活用 `orca orchestration worker-start` 在项目目录开干活会话。
9. **手动点「立即运行」会跳过 precheck 闸门。** 测试时注意，周末手动跑一样会执行。
10. **Bot 名字必须一字不差。** 脚本和任务都按名字认 Bot，改名后要同步改 templates/automations.json 和 SOUL 里互相提到的名字。
11. **审稿给手机看的页面别只发本地路径。** 手机上的 Orca 打不开电脑上的 `file://` 文件，带图片的页面要发到线上再给链接。
12. **Orca 设置页里的 MCP 名单别乱加需要登录授权的服务**（比如 Figma）。这类要加到 AI 工具自己的配置里。
