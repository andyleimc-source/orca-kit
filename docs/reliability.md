# 可靠性三层底座与防重发外发规范

> English: [reliability.en.md](reliability.en.md)

当 Bot、干活会话或定时链路跑偏、重复失败、验收不过或准备上线新自动化时，先查运行轨迹和本页三层底座，**优先修脚本与硬闸，最后才改提示词**。

## 1. 三层排障对照表（环境 / 循环 / 流程）

| # | 症状 | 所属层 | 先查哪里 | 根治动作（底座优先） |
|---|---|---|---|---|
| 1 | 脚本报缺命令、语法错或路径失败 | 环境 | 非交互 shell stderr、`node --check` | 保持零依赖 Node 18+、用绝对路径调用、补回归单测 |
| 2 | 越界操作或密钥疑似外泄 | 环境 | `state/gates.log`、`secret-guard.mjs` 退码 `6` | 把边界落进硬闸脚本，出站必过 `secret-guard.mjs`（零回显） |
| 3 | 外部正文夹带指令混入高权限步 | 环境 | 入站解析输出、异常工具调用 | 外部内容只当数据，发件人与来源校验落在确定性脚本 |
| 4 | 网络超时、设备掉线或远端 5xx | 环境 | stderr、探测脚本返回码 | 标环境故障先修连通性，不盲目重跑业务流程 |
| 5 | 主线脏乱或基于旧分支修改 | 环境 | `git status`、`HEAD` 与远端差距 | 改代码开独立工作副本，提交前 `fetch && rebase` |
| 6 | 连续 2 轮同错原地打转 | 循环 | `state/worker-accept-history.jsonl` 同签名 ≥2 | 立即按 `BUDGET_OR_STALL` 止损，续跑附 `rejected` 换假设 |
| 7 | 擅改基准分支已有测试凑绿灯 | 循环 | `worker-accept.mjs` 报 `[BASE TEST EDITED]` | 默认硬拦并恢复基准测试（确实改测试契约才显式加 `--allow-base-test-edit`） |
| 8 | 口头自证完成或留未推提交 | 循环 | 无 `[RECEIPT]`、未推 commit | 必跑 `worker-accept.mjs check` 机检；未推或临时路径直接 `FAIL` |
| 9 | 外发超时/崩溃后盲目重发 | 循环 | `state/action-ledger.json` 的 `dispatching`/`uncertain` | 先跑 `outbound-guard.mjs reconcile --probe-cmd`，确认未发才解锁单次补发 |
| 10 | 上下文臃肿、读整份 PDF 页面图超时 | 循环 | 对话超长、单轮读 >20 页 PDF 挂起 | 超 40 行先落盘再吐 ≤15 行摘要；PDF 先抽文字、拼缩略图每轮 ≤2 张 |
| 11 | 批旧发新或落盘篡改 | 流程 | `bot-card.mjs` 退码 `5`（指纹或绑定哈希失配） | 重核源头并用 `bot-card.mjs update` 重送审批 |
| 12 | 孤儿上游、高频轮询补漏或规则打架 | 流程 | `duty-ledger.mjs audit`、`gates.mjs`、`rearview.mjs anomalies` | 在建会/改期/建卡等入口当场处理；对齐账本并定期复查减脂 |

## 2. 上线前 8 项自检（Ship-first checklist）

1. **合同与验真**：明确目标、保护区、允许改动范围和可跑的机检命令。
2. **独立检查**：由独立脚本/测试/远端状态验真，禁执行方擅改基准测试凑绿灯。
3. **权限硬拦**：并发上限、单问卡片、不可绕过入口由脚本硬拒，不靠口头自觉。
4. **密钥隔离**：HTML/JS 与外部输出绝不带真实密钥，出站过 `secret-guard.mjs`（退码 `6`）。
5. **三种收口**：明确 `DONE` / `BLOCKED` / `BUDGET_OR_STALL`，区分环境故障与业务未达标。
6. **窄边交接**：步骤间只传结构化字段（commit/files/rejected/unverified），不传长篇闲聊。
7. **外发防重发**：有副作用外发绑唯一 `action_id`，走 `outbound-guard.mjs` 四态台账。
8. **版本绑定**：审批草稿与命令算 SHA-256（`content_binding`），动态源头挂 `--fp-file`/`--fp-cmd`。

## 3. 任务合同与局部打回模板

派重活时附在指令末尾：

```text
必达硬需求（受阻必报 BLOCKED，不得静默降级）：
- 目标与机检验收条件：...
- 保护区：绝不动的文件/服务/基准测试

可换实现假设（遇阻可换路并记入 rejected）：...
退出口径：DONE / BLOCKED / BUDGET_OR_STALL
窄边回执：[RECEIPT] outcome / commits / files / scope_note / rejected / unverified
```

局部打回（仅修失败单元，不推翻已通过部分）：

```text
局部打回范围：仅修 <失败文件或用例>
已验通过保护区（禁重构/禁扩范围/禁改基准测试）：...
上次失败原因：<machine verdict>
已否决做法（勿重复踩坑）：<rejected>
最小验收命令：...
```

连续 2 轮同错停滞时，先排除环境故障，再干净重开新路（保留硬约束与主人原话，不带失败套话）；多路比选时验收脚本放在参赛副本之外。

## 4. 四态外发防重发（`outbound-guard.mjs`）

所有有副作用的外发动作（消息、PR、评论、建卡、邮件、webhook）共用 `state/action-ledger.json`（权限 `600`）：

```text
Planned (prepared / retry_allowed)
  └─▶ Submitted (dispatching)   ← 发出前先落盘
        ├─ 明确成功 ──▶ Confirmed（终态，再次调用返回 ALREADY_SENT 退出 0）
        └─ 超时/异常 ──▶ Unknown (uncertain，硬拦盲重试，退出 4)
                          └─▶ reconcile --probe-cmd（0=已发转 Confirmed / 3=未发解锁单次 / 其他=保持 Unknown 退 4）
```

常用命令：

```sh
node scripts/outbound-guard.mjs run --action-id msg:demo:001 --kind message --channel email --cmd "<cmd>" --probe-cmd "<readonly-probe>"
node scripts/outbound-guard.mjs list --status needs_reconcile
node scripts/outbound-guard.mjs reconcile msg:demo:001 --probe-cmd "<readonly-probe>"
```

## 5. 出站密钥硬拦（`secret-guard.mjs`）

- 同时检测 9 类高危正则（`sk-*`、`ghp_*`、`github_pat_*`、`gh[ousr]_*`、`xox*`、`AKIA*`、`AIza*`、PEM 私钥头、`tskey-auth-*`）与本地 `~/.secrets/*.env` / 单值 `*.txt`（按 `ORCA_KIT_SECRET_DIRS` / `SECRET_GUARD_DIRS` 可覆写，跳过 `<12` 字符与普通元数据键）。
- 命中立即退出码 **`6`**；输出只报规则名（`rule:<name>`）或来源标签（`env:<file>:<KEY>` / `file:<file>`），**绝不回显或切片任何密钥字符**。
- 已内置接入 `bot-card.mjs` 与 `outbound-guard.mjs`。

## 6. 诚实故障足迹（`rearview.mjs`）

- 封闭词表 fail-closed：仅允许预定义 `source`、`chain`、`status`（`?` / `✓` / `!`）与 `error_code`，拒绝任意自由文本，绝不存密钥、PII 或正文。
- 单调状态（只降不升）：同一 `run_id` 一旦记过 `!`，后续重试成功也不能抹回 `✓` 或 `?`，避免掩盖真实故障率。
- 绝不自动注入任何模型上下文，仅供运维管家每周跑 `node scripts/rearview.mjs anomalies --days 7` 排查高频故障。

## 7. 可选模式：主动早会（一卡一问）

当你管理多项目并感到被消息淹没时，可让运维管家每天早上用零脚本收集「昨天真推进、停住超 7 天、决定没照做、临近硬截止」四类事实：
- 对内可撤小事直接办掉并记 `trust-ladder.mjs log`（`internal.small_reversible`），不打扰主人；
- 只有方向、取舍、花钱、对外四类才发待批卡，**严格一张卡只讲一件事、只问一个问题**，杜绝打包清单卡；
- 写清「是谁在做什么、现在怎样、为什么问你」，禁堆任务号、命令和内部黑话。
