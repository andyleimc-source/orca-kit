# Memory

一行一条事实，新的在前。长的放 memory/<主题>.md（memory/ 下的东西每次醒来都会被整段读进对话，要短；手册放 playbooks/，去重基线放 state/）。
- {{DATE}} 安装：由 orca-bot-kit {{VERSION}} 初始化。主人称呼 {{OWNER}}，真相源 {{WORK_ROOT}}，时区 {{TZ}}，工作日判定 {{WORKDAY_MODE}}。
- {{DATE}} 去重：提醒过的事记进 state/reminded-YYYY-MM-DD.md（不放 memory/，那里每次醒来都会被整段读进对话），未到下一窗口且状态未变不重复报。
