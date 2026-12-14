# 更新记录 / Changelog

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
