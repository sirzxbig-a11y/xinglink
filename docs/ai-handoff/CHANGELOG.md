# CHANGELOG — 可确认的变更轨迹

> ⚠️ 本仓库**不是 git 仓库**（无 `.git`），没有提交历史、没有 diff。
> 因此本文件**只收录能从代码状态、数据库迁移链、注释、遗留文件**确认的变更。
> 没有证据的一律不写；推断项标 `[推断]`。

---

## 变更来源说明

可用的"历史证据"只有三类：

1. **数据库迁移链**（`src/main/db/index.js` 的 `prevVersion < N` 分支）——每个分支对应一次 schema/数据修复。
2. **代码中的遗留物**：空函数、未使用列/表、注释里的"已剥离/已删除"。
3. **文档与实现的落差**：`README.md` 描述的模块是否还存在。

---

## 按迁移版本可确认的变更

### v5 — 抓取明细状态修正

- 迁移内容：`UPDATE details SET detail_status='已合作' WHERE detail_status='暂无意向'`；并联动 `customers.overall_status='已合作'`。
- 可推断：早期抓取把明细误存为默认值「暂无意向」，后来统一定性为「已合作」。`[代码确认]`（迁移存在）+ `[推断]`（原因）

### v6 — `details` 表重建

- 迁移内容：重建 `details` 表（保留数据、统一 CHECK 写法、重建索引）。
- 目的：SQLite 不能 `ALTER` CHECK 约束，只能重建。`[代码确认]`

### v7 — 品牌名去「品牌：」前缀

- 迁移内容：`details` / `brands` / `customers` 的 `brand_name` 去掉开头的「品牌：」/「品牌:」。
- 配套代码：`extract.js#extractDetail` 里 `brand.replace(/^品牌[：:]/, '')`。
- 可推断：某次抓取改动让品牌选择器把「品牌：」标签一起抓了进来。`[代码确认]` + `[推断]`

### v8 — 移除合作类型「线下补佣」

- 迁移内容：`UPDATE details SET cooperation_type='线下佣金' WHERE cooperation_type='线下补佣'`；重建 `details` 表，CHECK 里删掉「线下补佣」。
- 说明：该枚举曾于 v6 被加入，v8 又被移除。`[代码确认]`

### v9 — 合作类型脏数据归一

- 迁移内容：
  - `cooperation_type='线下补佣'` → `'线下佣金'`
  - `cooperation_type LIKE '%年框服务费%'` → `'框架合作'`
- 配套代码：`transform.js#COOPERATION_TYPE_ALIAS` 增加 `['年框服务费…','框架合作']`。`[代码确认]`

---

## 按代码状态可确认的变更

### 飞书同步被整体移除

- `src/main/sync/` 目录不存在。
- `crud.js` 顶部保留三个空实现：

  ```js
  function pushAsync() {}
  function pushDelete() { return Promise.resolve() }
  ```

  注释：「飞书同步已剥离：以下推送函数均为空操作」。
- `brands/customers/details` 仍有 `feishu_record_id` 列（`ensureColumn` 补），`match_tasks` 表仍在 schema 中但无写入方。
- `README.md` 仍写着 `src/main/sync/*` 和 `MatchTasksPanel.vue` → README 落后于代码。`[代码确认]`

### 页面从 3 个扩展到 4 个

- `App.vue` 的 `NAVS` 顺序为：意向跟进 → 数据管理 → 控制台 → 仪表盘。
- `IntentManage.vue` 与 `DataManage.vue` 高度同源（前者是后者复制改造）。
- 推断：意向跟进是后期拆分出来的页面。`[推断]`

### 抓取从不翻页到支持翻页

- `site.config.js#list.nextPage` 现为 `'.ant-pagination-next'`；历史注释曾是 `''`（「如有分页，替换为…」）。
- `extract.js#scrapeAllPages` 现有 `paginate` 开关、页码读取、列表签名比对、防死循环。`[代码确认]`

### 多博主提取策略演进

- 现实现：以 `div.f14.mr10.text-overflow.hover-line.link` 为锚点，`closest('.kol-wrap-box')` 取每个博主的独立容器，金额/子单号从该容器取。
- 代码中已不存在早期方案（`.kol-pub-wrap` 遍历 / `parseBloggersFromText` 文本兜底）。`[代码确认]`

### 仪表盘榜单扩展

- `dashboard.js` 依次返回 `bloggers`（博主）、`companies`（商家）、`brands`（品牌）。
- `Dashboard.vue` 底部分段控件有 3 个 Tab，并支持按当前 Tab 导出 CSV。`[代码确认]`

### 明细新增 `category` 列

- `schema.js` 的 `details` 含 `category TEXT`；`db/index.js` 有 `ensureColumn('details','category','TEXT')`。
- 仪表盘品类表达式优先 `d.category`。`[代码确认]`

### Element Plus 中文化

- `src/renderer/src/main.js` 现为 `createApp(App).use(ElementPlus, { locale: zhCn })`。`[代码确认]`

---

## 兼容性注意事项

1. **老数据库升级会自动跑迁移**：应用启动即执行 `user_version` 判断，无需手动 SQL。升级前建议备份 `userData/brand-influencer.db`（WAL 模式下还要带上 `-wal`、`-shm`）。
2. **迁移 v6 / v8 会重建 `details` 表**：依赖旧表结构的自定义 SQL/视图会失效。
3. **`feishu_record_id` 不能删**：`ensureColumn` 与部分查询仍引用该列名（即使业务不用）。
4. **`cooperation_type` 只允许 6 个值**：手动写入非法值会被 CHECK 拒绝。

---

## 无法确认的内容

- 具体开发日期/提交顺序。
- 每次改动的作者与动机（除代码注释外）。
- 是否曾经成功打包过生产版本。
- 抓取逻辑改动与爱推广前端改版的时间关系。
