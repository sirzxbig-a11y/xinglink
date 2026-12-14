# 星 Link（品牌达人合作管理系统）

本地桌面端应用，用于管理**客户品牌**、**达人合作明细**，并进行**数据分析**。

技术栈：Electron + Vue3 + Node.js + better-sqlite3（SQLite）。

> ⚠️ **本 README 写于项目早期，部分内容已过时**（尤其是「飞书同步」相关章节，
> 代码已整体删除）。接手/维护请以 **`docs/ai-handoff/HANDOFF.md`** 为准；
> 当前状态、迁移链、IPC 清单、已知问题都在那套文档里。
> 交接文档索引：`AGENTS.md`、`docs/ai-handoff/{HANDOFF,ARCHITECTURE,DECISIONS,CHANGELOG,OPEN_QUESTIONS}.md`。

## 目录结构

```
brand-influencer-manager/
├── package.json                 # 依赖与脚本
├── electron.vite.config.mjs     # electron-vite 构建配置
├── pnpm-workspace.yaml          # pnpm 设置（nodeLinker / 构建白名单等）
├── pnpm-lock.yaml               # 依赖锁定文件
├── src/
│   ├── main/                    # Electron 主进程
│   │   ├── index.js             # 入口：创建窗口 + WebContentsView + 注册 IPC
│   │   ├── db/
│   │   │   ├── schema.js        # 建表 SQL（brands/customers/details/settings/match_tasks）
│   │   │   └── index.js         # 连接 / 初始化 / 设置读写 / 明细批量入库 / 待确认任务
│   │   ├── scraper/             # 第二阶段：爱推广抓取模块
│   │   │   ├── site.config.js   # ★ 所有网址与 CSS 选择器（替换选择器只改这里）
│   │   │   ├── login.js         # 自动登录 + 验证码兜底
│   │   │   ├── extract.js       # 注入 JS 提取表格 + 翻页
│   │   │   ├── transform.js     # 数据归一化 / 增量日期过滤
│   │   │   ├── settings.js      # 账号密码（safeStorage 加密）存储
│   │   │   ├── helpers.js       # 导航 / 等待 / 选择器探测
│   │   │   └── index.js         # 抓取流程编排
│   │   ├── (sync/ 已删除)         # 飞书同步模块已整体移除，勿恢复
│   │   └── services/
│   │       ├── crud.js            # 第四阶段：CRUD 服务层（自动推 + 状态联动 + 复投判定）
│   │       └── dashboard.js       # 第五阶段：仪表盘聚合查询（指标/饼图/柱状/博主/下钻）
│   ├── preload/
│   │   └── index.js             # contextBridge 暴露受控 API（window.api）
│   └── renderer/                # Vue3 渲染进程（左侧控制面板 + 仪表盘）
│       ├── index.html
│       └── src/
│           ├── main.js
│           ├── App.vue
│           ├── IntentManage.vue        # 意向跟进（5 个意向状态）
│           ├── DataManage.vue          # 数据管理（已合作 / 已终止）
│           ├── Console.vue             # 控制台（登录 / 抓取 / 日志）
│           ├── Dashboard.vue           # 数据分析仪表盘
│           ├── store.js                # 全局 reactive 状态
│           ├── assets/main.css
│           └── components/
│               ├── ConfirmDialog.vue     # 复投确认弹窗
│               └── VChart.vue            # ECharts 封装（自适应 + 点击下钻）
├── docs/
│   └── 如何获取爱推广选择器.md   # ★ 小白按 F12 抓选择器的图文指南
```

## 数据库设计（第一阶段）

数据库文件运行期自动生成在 Electron 的 `userData` 目录下，文件名为
`brand-influencer.db`，不纳入版本控制。

### 1. 品牌表 `brands`

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | INTEGER | 主键，自增 | |
| brand_name | TEXT | NOT NULL, UNIQUE | 品牌名称（唯一） |
| category | TEXT | 可空 | 品类（字符串） |

### 2. 客户表 `customers`

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | INTEGER | 主键，自增 | |
| brand_name | TEXT | NOT NULL | 品牌名称 |
| company_name | TEXT | NOT NULL | 客户公司名称 |
| overall_status | TEXT | NOT NULL, 默认「初期接洽」 | 整体状态 |

- 唯一约束：`(brand_name, company_name)`。
- `overall_status` 取值（CHECK 约束）：
  `初期接洽 / 合作推进中 / 合同确认中 / 已合作 / 暂无意向 / 流失`。

### 3. 合作明细表 `details`

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | INTEGER | 主键，自增 | |
| brand_name | TEXT | NOT NULL | 品牌名称 |
| company_name | TEXT | NOT NULL | 客户公司名称 |
| influencer_name | TEXT | NOT NULL | 博主名称 |
| detail_status | TEXT | NOT NULL, 默认「暂无意向」 | 明细状态 |
| cooperation_type | TEXT | 可空 | 合作类型（CHECK 6 值） |
| category | TEXT | 可空 | 品类（冗余存储，导出/列表直接用） |
| signed_amount | REAL | 可空 | 签约金额（浮点数） |
| order_id | TEXT | 可空 | 爱推广后台订单号 |
| cooperation_time | TEXT | 可空 | 合作时间（`YYYY-MM-DD`） |
| is_new_cooperation | INTEGER | NOT NULL, 默认 0 | 是否复投新起的一行（布尔 0/1） |

- 唯一约束：`(brand_name, company_name, influencer_name, order_id)`。
- `detail_status` 取值（CHECK 约束）：
  `暂无意向 / 低意向-持续触达 / 中意向-沟通合作意向 / 高意向-选品及询单中 /
  合同流程中 / 已合作 / 已终止或搁置`。
- `cooperation_type` 取值（CHECK 约束）：
  `单坑合作 / 小专场合作 / 共创款 / 共创+小专 / 线下佣金 / 框架合作`。

> 说明：SQLite 的 `UNIQUE` 把 `NULL` 视为“互不相同”，因此 `order_id` 为空的
> 多条明细可并存，补上订单号后才强制唯一——符合业务预期。

## 类型约定

- 布尔值 → `INTEGER`（0/1）
- 浮点数 → `REAL`
- 日期 → `TEXT`（统一 `YYYY-MM-DD`）

## 开发

```bash
pnpm install       # 安装依赖（postinstall 会自动 electron-rebuild 重建 better-sqlite3）
pnpm dev           # 启动开发（electron-vite dev）
pnpm build         # 构建产物
pnpm rebuild       # 手动重建原生模块（更换 Electron 版本后需要）
```

> `better-sqlite3` 是原生模块，必须针对 Electron 的 ABI 重建（`electron-rebuild`）
> 才能被主进程加载，否则会出现 `NODE_MODULE_VERSION` 不匹配报错。

## 第二阶段：内嵌浏览器 + 爱推广抓取

使用 Electron 原生 `WebContentsView`（非 Playwright）内嵌爱推广后台，通过
`webContents.executeJavaScript` 自动登录并提取表格数据，写入 `details` 表。

- 登录：左侧面板填入账号密码 →「自动登录」自动填充并提交。
- 验证码兜底：检测到验证码/滑块时自动暂停，你在右侧网页手动完成后点「我已登录，继续抓取」。
- 抓取：首次全量、后续增量（最近 7 天），按 `(品牌+公司+博主+订单号)` 唯一约束去重落库。
- **选择器替换**：`src/main/scraper/site.config.js` 里所有 `TODO` 占位符需替换为真实选择器，
  步骤见 [`docs/如何获取爱推广选择器.md`](docs/如何获取爱推广选择器.md)。

## 第三阶段（已废弃）：飞书多维表格 API 对接

> ⚠️ **该阶段代码已整体删除**（`src/main/sync/` 不存在，`MatchTasksPanel.vue` 已删）。
> 仅保留以下遗留物，业务上不使用：
> - `brands` / `customers` / `details` 的 `feishu_record_id` 列；
> - `match_tasks` 表（schema 中仍在，无写入方）；
> - `crud.js` 中的空实现 `pushAsync()` / `pushDelete()`。
>
> 不要试图恢复飞书同步，详见 `docs/ai-handoff/DECISIONS.md`。

## 第四阶段：状态流转 / 单向推拉 / 复投判定

- **状态联动**：明细状态改为「已合作」→ 自动联动该客户 `overall_status` 为「已合作」并推送飞书。
- **复投判定**：手动新增或抓取到「同品牌+公司+博主、但订单号/时间不同」的明细时弹窗确认，
  确认后旧记录不变、新记录 `is_new_cooperation=1` 入库。
- **单向自动推**：三张表 CRUD 由 `src/main/services/crud.js` 统一入口——先写 SQLite，再静默推飞书；
  推送失败不阻断本地，通过 Toast 提示。本地行带 `feishu_record_id`，更新走 record_id、新建先查重。
- **单向手动拉**：「一键同步」调用 `src/main/sync/puller.js`，拉取三张表 → matcher 模糊匹配品牌 →
  匹配成功按 record_id/唯一键覆盖本地，匹配失败生成 `match_tasks` 待确认任务。
- **人工确认拦截 UI**：侧边栏「待确认匹配」红点 + 下拉框选择正确品牌完成入库；复投确认用
  `ConfirmDialog` 弹窗。

## 第五阶段：数据分析仪表盘（Dashboard）

- **后端聚合**：`src/main/services/dashboard.js` 用 SQLite SQL 完成统计（尽量 SQL 计算），
  经 IPC 传给前端。口径统一为 `detail_status='已合作'` 且 `cooperation_time` 落在时间范围内。
- **时间维度**：本周 / 本月 / 双月 / 半年度 / 全年。
- **指标卡**：合作品牌数（去重）、复投客户数、总签约金额、合作单量。
- **图表**：合作类型饼图（单量占比）、品类柱状图（签约金额）、博主排行表格
  （合作家数/复投客户数/总金额/主要品类/合作类型金额）。
- **点击下钻**：点击饼图 / 柱状图 / 博主行 → 弹出抽屉展示该切片的具体合作明细。
- **技术栈**：ECharts（`VChart.vue` 封装，ResizeObserver 自适应）+ Element Plus（表格/抽屉/选择器）。
- 入口：侧边栏右上角「仪表盘」按钮切换，切换时自动隐藏内嵌浏览器。
