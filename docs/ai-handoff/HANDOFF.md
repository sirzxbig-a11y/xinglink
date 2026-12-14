# HANDOFF — 品牌达人合作管理系统（主交接文档）

> 本文件以**当前仓库代码为唯一事实源**生成。仓库没有 `.git`，无法从提交历史还原过程；
> 标 `[代码确认]` / `[配置确认]` / `[推断]` 区分证据强度。无法确认的一律写「待确认」，
> 见 `OPEN_QUESTIONS.md`。

---

## 0. TL;DR

- **是什么**：本地单机版 Electron 桌面应用，管理「品牌 / 客户公司 / 达人合作明细」，并能从**爱推广后台**（`ruhnn.kol18.com`）内嵌浏览器抓取合作数据，做数据分析仪表盘。
- **当前状态**：抓取、明细管理、意向跟进、仪表盘、CSV 导出均可用；**不是 git 仓库**、**无自动化测试**、**未做打包发布**。
- **技术栈**：Electron 33.4.11 + Vue 3.5.44 + electron-vite 2.3.0 + Vite 5.4.21 + better-sqlite3 12.11.1 + Element Plus 2.14.7 + ECharts 6.1.0 `[配置确认]`
- **启动**：`pnpm install` → `pnpm dev`（或 `npm install` → `npm run dev`）。
- **最重要的 3 个约束**：
  1. 抓取入库的行固定 `detail_status = '已合作'`。
  2. **飞书同步已整体删除**（`src/main/sync/` 不存在），不要恢复；`feishu_record_id` 列与 `match_tasks` 表只是遗留。
  3. `better-sqlite3` 是原生模块，必须 `electron-rebuild` 匹配 Electron ABI，否则主进程直接崩。

---

## 1. 项目目标与当前功能范围

### 1.1 目标

把「品牌方 / 客户公司 / 达人（博主）合作明细」沉淀到本地 SQLite，减少手工整理；并从爱推广后台批量抓取合作记录，自动完成去重、意向回填、复投识别与统计。

### 1.2 已实现（均可在代码中定位）

| 功能 | 关键位置 |
|---|---|
| 本地 SQLite 数据层（5 张表 + 迁移链 v5→v9） | `src/main/db/schema.js`、`src/main/db/index.js` |
| 品牌 / 客户 / 明细 CRUD | `src/main/services/crud.js`、`src/renderer/src/DataManage.vue` |
| 爱推广内嵌浏览器（`WebContentsView`）+ 自动登录 + 验证码人工兜底 | `src/main/index.js`、`src/main/scraper/login.js` |
| 详情弹窗多博主拆分提取 | `src/main/scraper/extract.js` |
| 全量抓取自动翻页（`.ant-pagination-next`） | `src/main/scraper/extract.js`、`site.config.js` |
| 意向记录自动回填（抓取命中手动意向 → UPDATE 不新增） | `src/main/services/crud.js`、`db/index.js#findIntentDetail` |
| 重复行合并进意向记录（事务） | `db/index.js#mergeDuplicateIntoIntent` |
| 复投判定（同品牌+公司+博主、不同单号、间隔 > 30 天） | `src/main/services/crud.js` |
| 客户整体状态联动（`customers.overall_status`） | `crud.js#cascadeAndPush`、`db/index.js#cascadeCustomerStatus` |
| 意向跟进 / 数据管理 双页面业务隔离 | `IntentManage.vue`、`DataManage.vue` |
| 点击卡片 → 编辑弹窗（全字段） | `DataManage.vue`、`IntentManage.vue` |
| 仪表盘：指标卡 + 饼图 + 柱状图 + 三榜（博主/商家/品牌）+ 下钻抽屉 | `src/renderer/src/Dashboard.vue`、`src/main/services/dashboard.js` |
| 明细 CSV 导出 / 仪表盘各榜导出 | `DataManage.vue#exportData`、`Dashboard.vue#exportTab`、`main/index.js#export:save` |
| 品类字段（明细表冗余） | `schema.js`（`details.category`）、`transform.js`、`DataManage.vue` |
| 搜索筛选（商家/品牌/单号/达人/合作类型/日期 + 状态 Tab + 复投 Tab） | `DataManage.vue` |

### 1.3 计划中

代码中**没有** roadmap、TODO 清单或未接线功能。`site.config.js` 有 2 处 TODO 占位符（见 §11）。`[代码确认]`

### 1.4 已知问题（摘要，详见 §11）

- 仓库不是 git 仓库，无版本控制。
- 同时存在 `pnpm-lock.yaml` 与 `package-lock.json`，包管理器不唯一。
- `out/` 只有 `main`、`preload`，**没有 `renderer` 产物** → `pnpm build` 后无法直接运行生产包。
- 无任何自动化测试 / lint。
- 抓取强依赖爱推广线上 DOM，选择器一变即失效。

---

## 2. 技术栈、运行时与依赖

### 2.1 运行时与包管理器

| 项 | 值 | 证据 |
|---|---|---|
| Node（本机） | v26.13.0 | 实测 `node -v` `[配置确认]` |
| npm（本机） | 11.20.0 | 实测 `npm -v` `[配置确认]` |
| 包管理器 | **pnpm 优先**（有 `pnpm-workspace.yaml`），但 `node_modules` 实际是 npm 安装（存在 `package-lock.json`） | `[配置确认]` + `[推断]` |
| Electron 主进程 Node | Electron 33 内置 Node 20.x | `[推断]`（Electron 33 对应 Node 20） |

### 2.2 关键依赖（实装版本）

| 包 | package.json 声明 | 实装 |
|---|---|---|
| electron | `^33.2.0` | 33.4.11 |
| electron-vite | `^2.3.0` | 2.3.0 |
| vite | `^5.4.11` | 5.4.21 |
| vue | `^3.5.13` | 3.5.44 |
| better-sqlite3 | `^12.2.0` | 12.11.1 |
| element-plus | `^2.14.7` | 2.14.7 |
| echarts | `^6.1.0` | 6.1.0 |
| @vitejs/plugin-vue | `^5.2.1` | 5.2.4 |

注意：`element-plus`、`echarts`、`vue` 都被放在 **devDependencies**，只有 `better-sqlite3` 在 dependencies。生产打包时需确认渲染层依赖是否被正确内联 `[代码确认]`。

### 2.3 构建配置要点

- `electron.vite.config.mjs`：`main`/`preload` 使用 `externalizeDepsPlugin()`，把 `better-sqlite3` 外置为运行时 require；`renderer` 用 `@vitejs/plugin-vue`。别名 `@main` → `src/main`，`@renderer` → `src/renderer/src`。`[配置确认]`
- `pnpm-workspace.yaml`：`nodeLinker: hoisted`（扁平 node_modules，规避原生模块 ABI 问题）、`blockExoticSubdeps: false`、`allowBuilds` 白名单（electron / better-sqlite3 / esbuild）。`[配置确认]`

---

## 3. 快速启动

```bash
# 1) 安装依赖（postinstall 自动 electron-rebuild -f -w better-sqlite3）
pnpm install
# 若用 npm：
npm install

# 2) 开发（electron-vite dev：启动 Vite dev server + Electron）
pnpm dev
# 或
npm run dev

# 3) 构建产物（输出到 out/）
pnpm build

# 4) 更换 Electron 版本后手动重建原生模块
pnpm rebuild
```

>`package.json` 脚本全集：`dev`、`build`、`preview`、`rebuild`、`postinstall`。`[配置确认]`

**没有**测试脚本、lint 脚本、打包脚本（无 electron-builder / forge 配置）。

---

## 4. 目录结构与模块职责

```
brand-influencer-manager/
├── package.json                  # 脚本 + 依赖
├── electron.vite.config.mjs      # 三进程构建配置
├── pnpm-workspace.yaml           # pnpm: nodeLinker/allowBuilds
├── pnpm-lock.yaml                # pnpm 锁文件（9.0）
├── package-lock.json             # npm 锁文件（3）—— 与 pnpm 并存，属遗留
├── README.md                     # 早期说明（部分内容已过时，见 §10）
├── AGENTS.md                     # 给 AI 的根目录短规则
├── docs/
│   ├── 如何获取爱推广选择器.md     # F12 抓选择器图文指南
│   └── ai-handoff/               # 本次交接文档
└── src/
    ├── main/                     # Electron 主进程
    │   ├── index.js              # 入口：窗口 / WebContentsView / 全部 IPC
    │   ├── db/
    │   │   ├── schema.js         # 建表 SQL + SCHEMA_VERSION(=9)
    │   │   └── index.js          # 连接、迁移(v5~v9)、通用 CRUD、业务查询
    │   ├── scraper/
    │   │   ├── site.config.js    # ★ 所有 URL / 选择器 / 等待参数（唯一需手改的文件）
    │   │   ├── index.js          # 抓取流程编排（AitangScraper.scrape）
    │   │   ├── extract.js        # 注入 JS：卡片/弹窗/多博主/翻页/重试
    │   │   ├── transform.js      # 归一化：日期/金额/合作类型/垃圾过滤
    │   │   ├── login.js          # 自动登录 + 验证码检测
    │   │   ├── pre-actions.js    # 清时间筛选 / 勾「只看我的」
    │   │   ├── helpers.js        # 导航、等待、跨 iframe 的 PREAMBLE
    │   │   └── settings.js       # 账号明文 + 密码 safeStorage 加密
    │   └── services/
    │       ├── crud.js           # 业务层：状态联动 / 复投 / 意向回填 / 批量入库
    │       └── dashboard.js      # 仪表盘聚合 SQL + 下钻
    ├── preload/
    │   └── index.js              # contextBridge 暴露 window.api（24 个方法）
    └── renderer/
        ├── index.html
        └── src/
            ├── main.js           # createApp + ElementPlus(zhCn 语言包)
            ├── App.vue           # 外壳：侧边栏 + 路由式 v-if 切页
            ├── store.js          # 模块级 reactive 轻量 store
            ├── IntentManage.vue  # 意向跟进（5 个意向状态）
            ├── DataManage.vue    # 数据管理（已合作 / 已终止）
            ├── Console.vue       # 控制台：登录 / 抓取 / 日志
            ├── Dashboard.vue     # 仪表盘：指标 + 图表 + 三榜 + 抽屉
            ├── assets/main.css   # 全局样式（飞书配色 + 毛玻璃）
            └── components/
                ├── ConfirmDialog.vue  # 复投确认弹窗
                └── VChart.vue         # ECharts 封装（ResizeObserver）
```

---

## 5. 架构与数据流

### 5.1 三进程结构

```
Electron Main (Node)                     Renderer (Vue SPA)
  window BrowserWindow  ───preload──▶   window.api.*（contextBridge）
  WebContentsView(爱推广)                页面: intent / data / console / dashboard
  SQLite (better-sqlite3)                状态: store.js (reactive)
        ▲                                       │
        └────────── ipcMain.handle ◀────────────┘
```

- 主进程负责：窗口、内嵌浏览器、SQLite、抓取、文件导出、系统对话框。
- 渲染进程**无** Node 权限（`contextIsolation: true`、`nodeIntegration: false`），只能通过 `window.api`。
- 主窗口 `sandbox: false`（preload 可用 Node）；内嵌浏览器 `sandbox: true`、`partition: 'persist:aitung'`（登录态持久化）。`[代码确认]`

### 5.2 页面切换（无 vue-router）

`App.vue` 用 `store.view` + `v-if` 切页：

```html
<IntentManage v-if="store.view === 'intent'" />
<DataManage  v-else-if="store.view === 'data'" />
<Console     v-else-if="store.view === 'console'" />
<Dashboard   v-else />
```

`store.view` 取值：`'intent' | 'data' | 'console' | 'dashboard'`，默认 `'data'`。`[代码确认]`

### 5.3 抓取数据流（核心）

```
点击「全量抓取 / 最近 7 天」
  → renderer: window.api.runScrape(mode) → IPC 'scrape:run'
  → main: AitangScraper.scrape(mode)
      1. runPreActions()：清时间筛选、勾「只看我的」
      2. scrapeAllPages()：
           - 全量 → paginate=true，逐页点 .ant-pagination-next
           - 增量 → paginate=false，只抓当前页
           每页：waitForCards → 遍历卡片 → 点开弹窗 → extractDetail()
      3. normalizeRows()：日期/金额/类型归一 + 垃圾过滤
      4. 增量模式再按天数过滤（INCREMENTAL_DAYS=365）
      5. insertScrapedDetails()：意向回填 / 合并重复 / 复投 / 新增
      6. emitStatus('success' | 'reinvest' | 'result') → renderer 的 store.statusLog
```

**关键事实**：`executeJavaScript` 内部的 `console.log` 只进**浏览器控制台**，不会出现在 `npm run dev` 终端；需要排查的日志都在主进程侧 `console.log`。`[代码确认]`

### 5.4 单条明细提取（弹窗）

`extractDetail()` 在页面里执行：

1. 公共字段作用域 = `.g-content`（**不是** `.task-item-wrap`，否则客户公司会是空）。
2. 品牌：`.mr12.fb` 去掉「品牌：」前缀。
3. 客户公司：`.info-body .f14`。
4. 品类：`.mr12` 里含「品类」的元素，再正则去标签。
5. 博主：以 `div.f14.mr10.text-overflow.hover-line.link`（每个博主一个）为锚点，
   向上 `closest('.kol-wrap-box')` 取该博主的独立容器（**不能**用 `.kol-pub-wrap`，它可能包住多个博主）。
6. 金额 `div.text-num.f14.mr20`；子单号 `[id^="sub-task-"]` 或 `.text-bracket` 的 `【…】`。
7. 0 博主 → 打印弹窗全文并跳过；1 博主 → 打印全文便于排查。

### 5.5 CRUD 数据流

renderer → `window.api.createDetail/updateDetail/...` → IPC → `crud.js` → `db/index.js` → SQLite → 返回行 → `reloadData()` 刷新 `store.details`。

---

## 6. 数据模型与存储

### 6.1 存储位置

- 文件：`app.getPath('userData')/brand-influencer.db`（macOS：`~/Library/Application Support/brand-influencer-manager/`）
- `journal_mode = WAL`、`foreign_keys = ON`、`busy_timeout = 5000`。`[代码确认]`
- 数据库文件**不入库**（`.gitignore` 排除 `*.db` / `*.db-wal` / `*.db-shm`）。

### 6.2 表结构（`src/main/db/schema.js`，`SCHEMA_VERSION = 9`）

**brands**

| 字段 | 类型 | 约束 |
|---|---|---|
| id | INTEGER | PK 自增 |
| brand_name | TEXT | NOT NULL UNIQUE |
| category | TEXT | 可空（品类） |
| feishu_record_id | TEXT | 遗留列，未使用 |

**customers**

| 字段 | 类型 | 约束 |
|---|---|---|
| id | INTEGER | PK |
| brand_name | TEXT | NOT NULL |
| company_name | TEXT | NOT NULL |
| overall_status | TEXT | NOT NULL 默认 `初期接洽`，CHECK：`初期接洽/合作推进中/合同确认中/已合作/暂无意向/流失` |
| feishu_record_id | TEXT | 遗留列 |

唯一约束：`(brand_name, company_name)`。

**details**（核心表）

| 字段 | 类型 | 说明 |
|---|---|---|
| id | INTEGER | PK |
| brand_name | TEXT | NOT NULL |
| company_name | TEXT | NOT NULL（允许空字符串 `''`，手动录入可不填） |
| influencer_name | TEXT | NOT NULL |
| detail_status | TEXT | NOT NULL 默认 `暂无意向`，CHECK 7 值：`暂无意向/低意向-持续触达/中意向-沟通合作意向/高意向-选品及询单中/合同流程中/已合作/已终止或搁置` |
| cooperation_type | TEXT | CHECK 6 值：`单坑合作/小专场合作/共创款/共创+小专/线下佣金/框架合作` |
| category | TEXT | 品类（冗余存储，导出/列表直接用） |
| signed_amount | REAL | 签约金额 |
| order_id | TEXT | 爱推广订单号（可空） |
| cooperation_time | TEXT | `YYYY-MM-DD` |
| is_new_cooperation | INTEGER | 0/1，复投标记 |
| feishu_record_id | TEXT | 遗留列 |

唯一约束：`(brand_name, company_name, influencer_name, order_id)`。SQLite 把 `NULL` 视为互不相同，因此 `order_id` 为空时允许多条并存。

**settings**：`key TEXT PRIMARY KEY, value TEXT NOT NULL`（存爱推广账号、加密密码）。

**match_tasks**：飞书时代遗留表（`source/target_brand/matched_brand/status/payload/created_at`），当前业务未使用。

### 6.3 迁移链（`src/main/db/index.js`）

| 版本 | 内容 |
|---|---|
| < 5 | `details.detail_status='暂无意向'` → `'已合作'`；并联动 `customers.overall_status` |
| < 6 | 重建 `details` 表（统一 CHECK 写法） |
| < 7 | 清掉品牌名里的「品牌：」前缀（`details`/`brands`/`customers`） |
| < 8 | 合作类型「线下补佣」并入「线下佣金」；重建 `details` 表去掉该枚举 |
| < 9 | 合作类型脏数据归一：「线下补佣」→ 线下佣金；`%年框服务费%` → 框架合作 |

另有无版本号的幂等补列：`ensureColumn('brands'|'customers'|'details','feishu_record_id','TEXT')`、`ensureColumn('details','category','TEXT')`。`[代码确认]`

---

## 7. IPC / 接口清单

渲染进程通过 `window.api.*` 调用；主进程 `ipcMain.handle` 注册。**无 HTTP 服务、无鉴权**。`[代码确认]`

| IPC 通道 | preload 方法 | 用途 | 入参 | 返回 |
|---|---|---|---|---|
| `db:status` | `getDbStatus` | 数据库自检 | — | `{ path, tables, ... }` |
| `settings:get` | `getSettings` | 读账号密码 | — | `{ account, password }` |
| `settings:save` | `saveSettings` | 存账号密码 | `{ account, password }` | `{ ok }` |
| `login:auto` | `autoLogin` | 自动登录 | `{ account, password }` | `{ status, message }` |
| `login:continue` | `continueAfterCaptcha` | 验证码后继续 | — | 抓取结果 |
| `scrape:run` | `runScrape` | 抓取 | `mode: 'full'|'incremental'|'auto'` | `{ total, inserted, filled, skipped, dropped, reinvestCount, mode }` |
| `brand:list` | `listBrands` | 品牌列表 | — | `Brand[]` |
| `brand:create` | `createBrand` | 新增品牌 | `{ brand_name, category }` | `Brand` |
| `brand:update` | `updateBrand` | 改品牌 | `{ id, data }` | `Brand` |
| `brand:delete` | `deleteBrand` | 删品牌 | `id` | `{ ok }` |
| `customer:list` | `listCustomers` | 客户列表 | — | `Customer[]` |
| `customer:create` | `createCustomer` | 新增客户 | `{ brand_name, company_name }` | `Customer` |
| `customer:update` | `updateCustomer` | 改客户 | `{ id, data }` | `Customer` |
| `customer:delete` | `deleteCustomer` | 删客户 | `id` | `{ ok }` |
| `detail:list` | `listDetails` | 明细列表 | — | `Detail[]` |
| `detail:influencers` | `listInfluencers` | 去重博主名（排除空/未知） | — | `string[]` |
| `detail:create` | `createDetail` | 新增明细（含复投确认） | `{ data, confirmedReinvest }` | `{ ok, id, reinvest, row }` 或 `{ needConfirm, existing, data }` |
| `detail:update` | `updateDetail` | 改明细 | `{ id, data }` | `Detail` |
| `detail:delete` | `deleteDetail` | 删明细 | `id` | `{ ok }` |
| `reinvest:confirm` | `confirmReinvest` | 确认复投批量入库 | `rows` | `{ inserted }` |
| `view:set-browser` | `setBrowser` | 显隐内嵌浏览器 | `{ visible, left }` | `true` |
| `browser:reload` | `reloadBrowser` | 刷新右侧网页（白屏兜底） | — | `boolean` |
| `export:save` | `exportSave` | 弹保存框写 CSV | `{ defaultName, content }` | `{ ok, filePath }` / `{ ok:false, reason }` |
| `dashboard:get` | `getDashboard` | 仪表盘聚合 | `{ timeType, timeValue }` | `{ range, metrics, cooperationType, category, bloggers, companies, brands }` |
| `dashboard:details` | `getDashboardDetails` | 下钻明细 | `{ timeType, timeValue, dimension, value }` | `Detail[]` |

另有主进程 → 渲染进程单向事件：`scrape:status`（`window.api.onStatus(cb)` 订阅，返回取消订阅函数）。

`getDashboardDetails` 的 `dimension` 取值：`cooperation_type` / `category` / `influencer` / `company` / `brand`。

---

## 8. 环境变量

**没有任何自定义环境变量文件**（无 `.env`、`.env.example`）。`[代码确认]`

| 变量 | 来源 | 用途 |
|---|---|---|
| `ELECTRON_RENDERER_URL` | electron-vite dev 自动注入 | 开发模式下主窗口 `loadURL` 指向 Vite dev server；生产走 `loadFile('../renderer/index.html')` |

爱推广的账号密码不存环境变量，存在 SQLite `settings` 表（密码经 `safeStorage` 加密，前缀 `enc:`；不可用时降级 `plain:` + base64）。

---

## 9. 关键设计决策（详见 DECISIONS.md）

1. **放弃飞书同步，退回纯本地单机**：`src/main/sync/` 已删除；`crud.js` 里的 `pushAsync/pushDelete` 是空操作占位。
2. **内嵌浏览器用 `WebContentsView`，不用 Playwright**：直接复用用户登录态（`persist:aitung`），可人工过验证码。
3. **选择器集中到 `site.config.js`**：业务代码不硬编码 DOM 选择器。
4. **抓取行固定「已合作」**：抓到即代表后台已有订单。
5. **意向回填**：抓取时先按「品牌 + 博主 + 订单号为空 + 状态非已合作」找手工意向记录，命中则 UPDATE 不新增（公司名不参与匹配）。
6. **复投判定**：同品牌 + 同公司 + 同博主，订单号不同且时间间隔 > 30 天才算复投。
7. **品类冗余到 `details.category`**：仪表盘取值优先级 `details.category → brands.category → 未分类`。
8. **双页面业务隔离**：意向跟进只显示 5 个意向状态；数据管理只显示 `已合作` + `已终止或搁置`。
9. **导出用 CSV + BOM**（不引入 xlsx 库），复用系统保存框。

---

## 10. 多轮修改摘要（仅可确认内容）

仓库**无 git**，无法还原提交序列。以下结论来自代码状态与迁移链（`[代码确认]`）：

- 迁移 v5 表明早期抓取把明细误存成「暂无意向」，后统一改为「已合作」。
- 迁移 v7 表明抓取品牌名一度带「品牌：」前缀，后统一剥离。
- 迁移 v8/v9 表明合作类型曾新增又移除「线下补佣」，并把「年框服务费…」归一为「框架合作」。
- `README.md` 仍描述 `src/main/sync/`、`MatchTasksPanel.vue`、飞书三阶段，这些**已不存在**；README 的 `details` 表也未列 `category` → README 已过时（见 OPEN_QUESTIONS）。
- `src/main/index.js` 的 `App.vue` 侧边栏顺序显示「意向跟进」在「数据管理」之前，说明该页面是后加的。

---

## 11. 已知问题 / TODO / 技术债 / 临时方案

| # | 类型 | 内容 | 证据 |
|---|---|---|---|
| 1 | 版本控制 | **仓库不是 git 仓库**，无历史、无法 diff/回滚 | `git status` 报 `not a git repository` |
| 2 | 依赖 | `pnpm-lock.yaml` 与 `package-lock.json` 并存，包管理器不唯一 | 两文件都在根目录 |
| 3 | 构建 | `out/` 只有 `out/main/index.js`、`out/preload/index.js`，**缺 `out/renderer`** | `find out` |
| 4 | 测试 | 无测试、无 lint、无 CI | package.json 无对应脚本 |
| 5 | 死代码 | `match_tasks` 表、`feishu_record_id` 列、`crud.js` 的 `pushAsync/pushDelete` 空实现 | 代码确认 |
| 6 | 抓取脆弱性 | 依赖爱推广线上 DOM；`successMarker` 为空、`.captcha` 是猜测选择器 | `site.config.js` TODO |
| 7 | 金额 | `normalizeAmount` 有「万」单位处理分支，带 TODO 注释 | `transform.js:36` |
| 8 | 增量天数 | `INCREMENTAL_DAYS = 365`（注释写明「测试用，之后可改回 7」） | `scraper/index.js:15` |
| 9 | 数据 | 手动新增「非已合作」且未填金额时存 `0` 而非 `null` | `DataManage.vue#addDetail` |
| 10 | 数据 | 历史记录可能仍是空品类（`details.category` 为空），需重抓或手改 | 运行时数据 |

---

## 12. 测试与验证方式

**没有自动化测试。** 只能手动验证。建议的最小回归清单：

1. `pnpm dev` 能启动，左侧出现「意向跟进 / 数据管理 / 控制台 / 仪表盘」。
2. 数据管理：筛选、状态 Tab、复投 Tab、分页、点击卡片编辑、删除、`@click.stop` 不误触。
3. 意向跟进：默认状态为「高意向-选品及询单中」；改成「已合作」后该行从意向页消失、出现在数据管理。
4. 控制台：自动登录 → 「我已登录，继续抓取」→ 日志出现「正在抓取第 N 页…」「[翻页] 1 → 2，列表已刷新」。
5. 仪表盘：切换周/月/双月/半年/年 + 具体时段，指标卡/饼图/柱状图/三榜数值联动；点行出抽屉；三榜导出 CSV。
6. 导出：数据管理「导出数据」、仪表盘「导出明细」都能弹系统保存框并生成带 BOM 的 CSV。

环境/数据前置：需要爱推广后台可访问（`https://ruhnn.kol18.com`）且账号有效；数据库会自动建在 userData 目录。

---

## 13. 部署与发布

**目前没有可用的发布流程。** `[代码确认]`

- 无 electron-builder / electron-forge 配置，`package.json` 无 `dist`/`pack` 脚本。
- `pnpm build` 只产出 `out/`，且当前 `out/renderer` 缺失，生产环境 `loadFile('../renderer/index.html')` 会失败。
- 如需发布，需要：补 `electron-builder` 配置、确认 `out/renderer` 产物、处理 `better-sqlite3` 的 `asarUnpack`/原生模块签名。

---

## 14. 给其他 AI 的阅读顺序

1. `AGENTS.md`（规则）→ `docs/ai-handoff/HANDOFF.md`（本文件）
2. 数据层：`src/main/db/schema.js` → `src/main/db/index.js`（重点看迁移链）
3. 业务层：`src/main/services/crud.js`（意向回填/复投/联动）
4. 抓取：`src/main/scraper/site.config.js` → `scraper/index.js` → `scraper/extract.js`（`extractDetail` + `scrapeAllPages`）
5. 接口：`src/main/index.js`（IPC）→ `src/preload/index.js`
6. 前端：`src/renderer/src/store.js` → `App.vue` → `DataManage.vue` / `IntentManage.vue` / `Console.vue` / `Dashboard.vue`
7. 统计：`src/main/services/dashboard.js`

**改某功能的必读**：
- 改抓取/选择器 → `site.config.js` + `extract.js` + `docs/如何获取爱推广选择器.md`
- 改入库规则 → `crud.js#insertScrapedDetails` + `db/index.js#findIntentDetail`
- 改状态/复投 → `crud.js` + `schema.js`（CHECK）
- 改仪表盘口径 → `dashboard.js`（`RANGE_WHERE` 是唯一统计口径）

---

## 15. 修改约束与易踩坑

### 必须保持

- 抓取入库 `detail_status = '已合作'`。
- `details.category` 优先级高于 `brands.category`（仪表盘 `CATEGORY_EXPR`）。
- 意向回填匹配**不含公司名**（手动意向可不填公司）。
- 删除/更新重复行与意向记录时必须先 DELETE 再 UPDATE（否则唯一键冲突）；已在 `mergeDuplicateIntoIntent` 用事务封装。
- 渲染进程不得直接访问 Node；新增能力必须走 preload 白名单。

### 常见坑

1. **主进程改动必须完整重启**，HMR 只覆盖渲染层。
2. **`executeJavaScript` 的 `console.log` 不在终端**，要排查得把结果 return 回主进程再打印。
3. **`better-sqlite3` 的 ABI**：换 Electron 版本后必须 `pnpm rebuild`，否则 `NODE_MODULE_VERSION` 报错。
4. **`.kol-pub-wrap` 可能包住多个博主**：取金额/单号必须用 `closest('.kol-wrap-box')`。
5. **公共字段作用域**必须是 `.g-content`；用 `.task-item-wrap` 会导致客户公司抓空。
6. **WebContentsView 从隐藏恢复可能不重绘**（右侧灰白）：已有 1px 抖动 + 手动「刷新右侧网页」兜底。
7. **`cooperation_type` 的 CHECK** 只允许 6 值，改枚举必须走迁移重建表（SQLite 不能改 CHECK）。
8. **`company_name` NOT NULL**：允许 `''`，但不允许 `null`。

---

## 16. 文档证据与待确认项汇总

| 结论 | 证据等级 |
|---|---|
| 不是 git 仓库 | `[Git确认]`（`git status` 报错） |
| 依赖/版本/脚本 | `[配置确认]`（package.json + 实装 node_modules） |
| 数据库表/迁移/版本 9 | `[代码确认]`（schema.js + db/index.js） |
| IPC 清单（24 个） | `[代码确认]`（main/index.js + preload/index.js） |
| 飞书模块已删除 | `[代码确认]`（`src/main/sync/` 不存在） |
| 内存中 `out/renderer` 缺失 | `[代码确认]`（find out） |
| 打包/发布方式 | 待确认（无配置） |
| 业务口径（30 天复投、意向回填） | `[代码确认]` |
| 「为什么不打包」「是否要用 xlsx」 | 待确认，见 OPEN_QUESTIONS |
