# ARCHITECTURE — 架构、模块职责与数据流

> 证据来源：当前仓库代码。标 `[代码确认]` 的结论可直接在对应文件核对。

---

## 1. 进程与边界

```
┌──────────────────────────── Electron Main (Node) ────────────────────────────┐
│  app.whenReady                                                               │
│   ├─ initDatabase(userData/brand-influencer.db)   ← better-sqlite3（原生）    │
│   ├─ registerIpc()                                 ← 全部 ipcMain.handle        │
│   └─ createWindow()                                                          │
│        ├─ BrowserWindow(1400×900)  → 渲染层（Vue）                            │
│        └─ WebContentsView(爱推广)  → 内嵌浏览器，persist:aitung 会话          │
│                                                                              │
│  services/crud.js       业务规则（回填/复投/联动）                             │
│  services/dashboard.js  聚合统计（SQL 为主）                                  │
│  scraper/*              抓取编排与 DOM 提取                                    │
│  db/*                   schema + 迁移 + 通用查询                              │
└──────────────────────────────────────────────────────────────────────────────┘
                    ▲ ipcMain.handle                  │ webContents.send
                    │                                  ▼
┌──────────────── Preload (contextBridge) ─────────────────────────────────────┐
│  window.api = { 24 个方法 }  ── 渲染层唯一可用能力入口                         │
└─────────────────────────────────────────────────────────────────────────────┘
                    ▲ window.api.*
                    │
┌──────────────── Renderer (Vue 3 SPA) ───────────────────────────────────────┐
│  store.js（reactive） → App.vue（v-if 切页）                                  │
│  IntentManage / DataManage / Console / Dashboard                             │
│  components: ConfirmDialog / VChart                                          │
└─────────────────────────────────────────────────────────────────────────────┘
```

安全边界 `[代码确认]`：

| 进程 | contextIsolation | nodeIntegration | sandbox |
|---|---|---|---|
| 主窗口 | true | false | false |
| 内嵌 WebContentsView | true | false | true |

---

## 2. 模块职责表

| 模块 | 路径 | 职责 | 不负责 |
|---|---|---|---|
| 应用入口 | `src/main/index.js` | 建窗口、建 WebContentsView、注册所有 IPC、浏览器显隐/重绘兜底、CSV 保存框 | 业务规则 |
| DB 结构 | `src/main/db/schema.js` | `SCHEMA_SQL`（5 表 + 索引 + CHECK）、`SCHEMA_VERSION` | 迁移执行 |
| DB 连接/迁移 | `src/main/db/index.js` | 打开库、WAL、`ensureColumn`、v5~v9 迁移、通用 CRUD、业务查询（`findIntentDetail` / `mergeDuplicateIntoIntent` / `cascadeCustomerStatus` 等） | 业务编排 |
| 业务层 | `src/main/services/crud.js` | 三表 CRUD、状态联动、复投判定、意向回填、批量入库、复投确认 | DOM 抓取 |
| 统计层 | `src/main/services/dashboard.js` | 时间区间计算、指标/饼图/柱状/三榜聚合、下钻明细 | 前端渲染 |
| 抓取编排 | `src/main/scraper/index.js` | `AitangScraper`：登录→前置动作→翻页抓取→归一化→入库→发状态 | 具体 DOM 选择器 |
| 抓取提取 | `src/main/scraper/extract.js` | `executeJavaScript` 注入：卡片定位（跨 iframe）、弹窗等待与重试、多博主拆分、翻页、日志回传 | 数据归一化 |
| 归一化 | `src/main/scraper/transform.js` | 日期/金额/合作类型归一、垃圾行过滤、增量时间比较 | 入库 |
| 站点配置 | `src/main/scraper/site.config.js` | URL、全部 CSS 选择器、正则、等待参数 | 逻辑 |
| 登录 | `src/main/scraper/login.js` | 自动填账号密码、点登录、验证码检测 | 抓取 |
| 前置动作 | `src/main/scraper/pre-actions.js` | 清时间筛选、勾「只看我的」 | — |
| 辅助 | `src/main/scraper/helpers.js` | 导航、sleep、等待选择器、`PREAMBLE`（跨文档查询工具） | — |
| 凭据 | `src/main/scraper/settings.js` | 账号明文 + 密码 `safeStorage` 加密存 `settings` 表 | — |
| 预加载 | `src/preload/index.js` | `contextBridge` 暴露 `window.api` + `onStatus` 订阅 | — |
| 全局状态 | `src/renderer/src/store.js` | `reactive` store（view/busy/toast/日志/三表数据/复投弹窗）、`reloadData`、`setView` | 业务计算 |
| 页面 | `src/renderer/src/*.vue` | 各业务页面 UI 与前端筛选/导出 | 直接访问 DB |

---

## 3. 数据流

### 3.1 启动

1. `main/index.js` `app.whenReady` → `initDatabase(...)` 打开 SQLite 并跑迁移（`user_version` 决定跑哪些）。
2. `registerIpc()` 注册全部通道。
3. `createWindow()` 建窗口 + WebContentsView（默认加载 `SITE.loginUrl`）。
4. 渲染层 `main.js` `createApp(App).use(ElementPlus,{locale:zhCn})`。
5. `App.vue` `onMounted`：读设置 → `initStatusSubscription()` → `setView('data')`（触发 `reloadData`）。

### 3.2 抓取写入

```
Console.vue 点击「全量抓取」
 → window.api.runScrape('full')
 → IPC scrape:run → AitangScraper.scrape('full')
 → runPreActions → scrapeAllPages(paginate=true)
 → 每页每卡片：clickCard → waitForContainer → scrollToTriggerLazyLoad → waitForPopupReady
                → waitForBloggerCount → extractDetail → parseDetailRows
 → normalizeRows（全量：不过滤；增量：365 天过滤）
 → insertScrapedDetails：
      ① 完全重复 + 有意向记录 → 事务合并（删重复、更新意向）
      ② 完全重复，无意向     → 补全缺失字段或跳过
      ③ 命中意向记录         → UPDATE 回填（状态改已合作）
      ④ 复投（>30 天+不同单）→ 收集，交前端确认
      ⑤ 其余                 → INSERT（已合作）
 → emitStatus('success'|'reinvest'|'result')
 → 渲染层 store.statusLog / store.lastResult / 复投弹窗
```

### 3.3 手动编辑

```
DataManage.vue 点击行 → openEdit(d) → editForm 回显
 → 保存 → window.api.updateDetail(id, data) → crud.updateDetail
 → updateRow → 若状态变为已合作 → cascadeAndPush（联动 customers）
 → reloadData() → store.details 重新拉取
```

### 3.4 仪表盘

```
Dashboard.vue 切换 timeType/timeValue → load()
 → getDashboard(timeType,timeValue) → dashboard.js
    - getTimeRange() 算出 [start,end]
    - RANGE_WHERE = detail_status='已合作' AND cooperation_time 落在区间
    - 指标 / 饼图 / 柱状 / bloggers / companies / brands
 → 渲染层 computed 生成 ECharts option 与表格数据
点击某行 → getDashboardDetails(dimension,value) → 抽屉明细
```

---

## 4. 外部服务

| 服务 | 地址 | 用途 | 备注 |
|---|---|---|---|
| 爱推广后台 | `SITE.loginUrl = https://ruhnn.kol18.com` | 登录 | 根地址会重定向到登录页 |
| 爱推广订单列表 | `SITE.orderListUrl = https://ruhnn.kol18.com/vaservice/ad-task` | 抓取目标页 | 卡片 `div[class*="listItem__"]` |

**没有任何 HTTP API 服务端**：应用是纯本地单机，不对外提供接口，也不调用除爱推广以外的网络服务（飞书已移除）。`[代码确认]`

---

## 5. 前端页面结构

| 页面 | 文件 | 数据范围 | 关键交互 |
|---|---|---|---|
| 意向跟进 | `IntentManage.vue` | 5 个意向状态 | 新增默认「高意向-选品及询单中」；改成已合作时弹「✨ 恭喜…已移动至数据管理」 |
| 数据管理 | `DataManage.vue` | `已合作` + `已终止或搁置` | 状态 Tab / 复投 Tab / 搜索 / 编辑弹窗 / 删除 / 导出 CSV |
| 控制台 | `Console.vue` | — | 账号密码、自动登录、继续抓取、全量/最近 7 天、刷新右侧网页、运行日志 |
| 仪表盘 | `Dashboard.vue` | `已合作` + 时间区间 | 指标卡 / 饼图 / 柱状图 / 三榜切换 / 下钻抽屉 / 导出明细 |

`DataManage.vue` 与 `IntentManage.vue` 是**同源代码**（后者由前者复制后改常量与文案），修改时注意两处同步。

---

## 6. 样式体系

- 全局样式在 `src/renderer/src/assets/main.css`（877 行）：飞书配色变量（`--primary` 等）、毛玻璃 `.glass` / `.glass-strong`、侧栏 `.nav`、搜索区 `.search-bar` / `.search-grid` / `.search-foot`、行卡片 `.drow`、模态 `.modal`、Toast。
- `Dashboard.vue` 使用 `<style scoped>`，自成一套浅色卡片风格（`#2563eb` 蓝）。
- Element Plus 语言包在 `main.js` 全局注入 `zhCn`（日期选择器/分页器中文）。
