# 实体表写法

不建数据库。每类实体一个 JSON 文件，放 `entities/`；`entities/schema.json` 是总目录（脚本读它校验），`entities/README.md` 用人话讲每张表干什么。git 能看出每次改了什么，任何 AI 都能直接读写。单表过几千条再考虑换 SQLite。

## 总目录 `entities/schema.json`
`tables` 下每张表一项，键是表名（复数英文，如 `people`）：
- `file`：数据文件路径（相对工作目录）。已有的老文件（比如别处的通讯录 json）可以原地登记，不必搬家。
- `prefix`：编号前缀。`label`：中文名。`purpose`：一句话用途。`pack`：来自哪个职业包（基础表写 `base`）。
- `fields`：`{字段名: {"label": 中文, "required": true/false, "ref": 关联到的表名, "remind": true}}`。`ref` 表示这个字段存对方的编号；`remind` 表示到期要提醒。
- `snapshot: true`：只读快照（比如从别的系统导出的花名册，格式不是数组），只登记位置，不参与校验。

编号前缀全目录唯一：基础表 `PER` 人、`ORG` 机构、`PLC` 地点；职业包和后加的表用 3 个大写字母，冲突了换一个。

## 记录格式
JSON 数组，一个对象一条记录：
- `id`：前缀加三位以上数字，如 `ORG-012`，只增不复用。
- 关联字段写对方的 `id`（单个字符串或数组），字段名用对方表名单数，如 `org`、`people`。
- 日期一律 `YYYY-MM-DD`，字段名以 `_date` 结尾（如 `renew_date`、`next_followup_date`）；登记为提醒字段的，到期由工作执行官的期限巡检提醒。
- 长篇内容（沟通日志、档案正文）不塞 JSON：加 `doc` 字段指向一份 md（如 `entities/docs/ORG-012.md`），日志只追加不删改。
- 不放密码和密钥。

## 校验
`ws.mjs check` 查：编号重复、关联指向不存在的编号、缺必填字段、日期格式不对。改完表跑一次。
