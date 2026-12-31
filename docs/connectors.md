# 可选连接器（Connectors）

> English: [connectors.en.md](connectors.en.md)

核心框架只依赖 **4 个底座**：Orca、Node.js 18+、Git，以及任一已登录的 AI 工具（Claude Code、Antigravity 等）。邮箱、协同平台、浏览器、文档、设计和手机等外部能力一律按**连接器（Connectors）**分层，按需选装，核心仓库不绑死任何特定外部服务。

清单正本在 `connectors/catalog.json`，随时可只读查看与探测：

```sh
node scripts/connectors.mjs list
node scripts/connectors.mjs show browser
node scripts/connectors.mjs check
```

## 三条接入契约

无论接入哪个外部工具，统一遵守三条底线：
1. **零 token 前置闸门**：周期读取外部消息或状态前先跑小探测脚本，没新输入退出码 1，不叫醒 AI。
2. **凭据绝不进仓库**：token、cookie、webhook 网址只存本机 `600` 权限文件或环境变量，绝不写进工作目录和 Bot `MEMORY.md`；出站内容过 `scripts/secret-guard.mjs`（退码 `6`，零回显）。
3. **读可自主，写与外发必先批**：发消息、花钱、改外部数据一律经 `scripts/bot-card.mjs`（内容绑定退码 `5`）与 `scripts/outbound-guard.mjs`（四态幂等、崩后先对账退码 `4`）等主人拍板；发件人和来源校验尽量落在确定性脚本层，不只靠 AI 判断。

## 四类推荐配套工具

| 分类 | 连接器 ID | 推荐/常见工具 | 典型用途 |
|---|---|---|---|
| 消息与办公 | `email`、`im-work`、`meetings` | IMAP / Gmail / MS365、`hap-cli`、钉钉 `dws`、Slack、飞书、企微、腾讯会议 / Zoom OpenAPI | 接入「收发室」模式自动归位消息、查审批与日程、建会改期入口同步提醒与拉取纪要 |
| 浏览器与审稿交付 | `browser`、`html-preview` | `browser-skill`（`bsk`）、`vibeshare` 或任意静态托管 | 复用已登录 Chrome 查看网页/填表；发布手机可看的 HTML 审稿链接 |
| 文档与设计 | `docs`、`design` | `wps365-cli`、Notion / Google Docs、Figma MCP | 命令行读写云文档和表格；读取设计稿组件与变量（OAuth MCP 配在 AI 工具里，见 [pitfalls.md](pitfalls.md) #12） |
| 跨机与移动扩展 | `mesh`、`phone`、`push` | Tailscale、Android ADB / Reelie、Bark / Pushover / ntfy | 私有内网多机与手机互连；安卓通知读取与受控操作；仅真急事件手机强推送 |

更多网络与消息归位实践见 [optional.md](optional.md)。
