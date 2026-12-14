# DECISIONS — 关键设计决策与已废弃方案

> 只写能从**代码 / 配置 / 迁移链**确认的决策；无证据的写「待确认」。
> 仓库无 git，无法从提交信息取证据。

---

## A. 已确认的设计决策

### A1. 纯本地单机，不做服务端

- 证据：`package.json` 依赖只有 `better-sqlite3`；无 HTTP 服务、无网络请求（除爱推广页面）。`[代码确认]`
- 原因（代码可推导）：数据敏感、单机使用、避免账号密码离开本机。

### A2. 放弃飞书多维表格同步

- 证据：`src/main/sync/` 目录**不存在**；`src/main/services/crud.js` 顶部保留三个空实现 `pushAsync()` / `pushDelete()`，注释写明「飞书同步已剥离」。`[代码确认]`
- 后果：
  - `brands/customers/details` 仍保留 `feishu_record_id` 列（`ensureColumn` 会补）。
  - `match_tasks` 表仍在 schema 中，但无任何业务代码写入/读取。
  - `db/index.js` 仍导出 `listRowsWithoutFeishuId` / `getByFeishuRecordId` / `setFeishuRecordId`，属死代码。
- **不要恢复飞书**：没有配置、没有 UI、没有 API 封装，恢复成本高于重建。

### A3. 内嵌浏览器用 `WebContentsView` 而不是 Playwright/Puppeteer

- 证据：`src/main/index.js#createBrowserView` 使用 `new WebContentsView(...)` + `win.contentView.addChildView(view)`。`[代码确认]`
- 原因：
  - 复用用户真实登录态（`partition: 'persist:aitung'`，cookie 持久化）。
  - 验证码/滑块可以人工在右侧网页完成，脚本只负责检测并暂停。
- 代价：`WebContentsView` 从隐藏恢复时常不重绘（右侧灰白），因此有 1px 抖动重绘 + `browser:reload` 兜底。

### A4. 选择器全部集中到 `site.config.js`

- 证据：`src/main/scraper/site.config.js` 顶部注释「唯一需要你手动修改的文件」；`extract.js` 里所有选择器都从 `SITE` 读取。`[代码确认]`
- 目的：爱推广前端改版时只改一个文件。

### A5. 抓取入库固定 `detail_status = '已合作'`

- 证据：`crud.js#insertScrapedDetails` 所有 `insertRow` 都带 `detail_status: '已合作'`；`transform.js#normalizeRow` 也写死 `detail_status: '已合作'`。`[代码确认]`

### A6. 意向记录自动回填（抓取命中手动意向 → UPDATE）

- 证据：`db/index.js#findIntentDetail` 条件为
  `brand_name = ? AND influencer_name = ? AND (order_id IS NULL OR order_id = '') AND detail_status <> '已合作'`；**不匹配 company_name**。`[代码确认]`
- 原因：手动建意向时客户公司可以留空，严格匹配公司会漏。
- 配套：`mergeDuplicateIntoIntent`（事务：先删重复行再更新意向，避免唯一键冲突）；回填时 `company_name` 为空则用抓取到的公司补全。

### A7. 复投判定：间隔 > 30 天

- 证据：`crud.js#insertScrapedDetails` 中
  `existing.order_id !== r.order_id && daysBetween(existing.cooperation_time, r.cooperation_time) > 30`。`[代码确认]`
- 原因（注释）：同一弹窗拆出的不同博主是不同达人、同一时间，不应互相判为复投。

### A8. 品类冗余存到 `details.category`，仪表盘三级回退

- 证据：`dashboard.js` 的 `CATEGORY_EXPR =
  COALESCE(NULLIF(TRIM(d.category),''), NULLIF(TRIM(b.category),''), '未分类')`。`[代码确认]`
- 背景：`brands` 表长期为空表，只读 `brands.category` 会导致全量「未分类」。

### A9. 意向跟进 / 数据管理 双页面业务隔离

- 证据：
  - `DataManage.vue`：`PAGE_STATUSES = ['已合作','已终止或搁置']`
  - `IntentManage.vue`：`PAGE_STATUSES = ['暂无意向','低意向-持续触达','中意向-沟通合作意向','高意向-选品及询单中','合同流程中']`
  - 两个页面的 `filtered` 首行都有 `if (!PAGE_STATUSES.includes(...)) return false`
- 流转：改状态 → `reloadData()` → 过滤条件自然把行「移走」。`[代码确认]`

### A10. 导出用 CSV（BOM）而非 xlsx

- 证据：`main/index.js#export:save` 用 `dialog.showSaveDialog` + `writeFileSync` 写文本；`DataManage.vue#exportData` 与 `Dashboard.vue#exportTab` 都手拼 CSV 并前置 `\uFEFF`。`[代码确认]`
- 现状：未安装 `xlsx` / `exceljs`。

### A11. 原生模块外置

- 证据：`electron.vite.config.mjs` 中 main/preload 使用 `externalizeDepsPlugin()`。`[配置确认]`
- 原因：`better-sqlite3` 是 `.node` 原生模块，必须运行时 require，不能被打进 bundle。

### A12. pnpm 扁平安装

- 证据：`pnpm-workspace.yaml` `nodeLinker: hoisted`，注释说明为避免 pnpm 软链接导致 Electron/原生模块 ABI 解析问题。`[配置确认]`

---

## B. 已废弃 / 被替换的方案

| 曾用方案 | 现状 | 证据 |
|---|---|---|
| 飞书多维表格同步（`src/main/sync/*`、`MatchTasksPanel.vue`） | **已删除** | 目录/文件不存在；`crud.js` 留空实现占位 |
| `detail_status` 抓取默认「暂无意向」 | 已改为「已合作」（迁移 v5 + `normalizeRow`） | `db/index.js` 迁移 v5；`transform.js` |
| 品牌名带「品牌：」前缀 | 已剥离（迁移 v7 + `extract.js` 正则） | `db/index.js` v7；`extract.js#extractDetail` |
| 合作类型「线下补佣」 | 已并入「线下佣金」（迁移 v8/v9） | `db/index.js` v8/v9；`transform.js#COOPERATION_TYPE_ALIAS` |
| 合作类型「年框服务费（大服饰直播」 | 已归一为「框架合作」（v9 + 别名） | `db/index.js` v9；`transform.js` |
| 用 `.kol-pub-wrap` 遍历博主 | 已改为以博主名字元素为锚点、`closest('.kol-wrap-box')` 取容器 | `extract.js#extractDetail` |
| 公共字段作用域 `.task-item-wrap` | 已改为 `.g-content`（否则客户公司抓空） | `extract.js#extractDetail` |
| 文本兜底 `parseBloggersFromText` | 已删除（会产出「粉丝：207542」等垃圾行） | `extract.js` 中已不存在 |

---

## C. 待确认的设计问题

1. **为什么 `out/renderer` 缺失**：是 `pnpm build` 失败、从未执行，还是被清理？待确认。
2. **是否要用真正的 .xlsx**：目前 CSV 满足需求，但用户曾提过 `xlsx`；未决定。
3. **`match_tasks` 是否要删表**：当前是 schema 遗留，删表需要迁移；未决定。
4. **`INCREMENTAL_DAYS = 365`** 是临时值还是最终值？代码注释写「测试用，之后可改回 7」。
5. **`brands` 表是否要填数据**：目前列表为空，品类只靠 `details.category`；是否需要「新增品牌」流程填充。
6. **打包发布方式**：无 electron-builder/forge 配置，未决定。
