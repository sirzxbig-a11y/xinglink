# 星 Link —— 项目完整说明（给 AI 阅读）

> 这份文档的目的是：把整个 App 的**结构、数据、接口、业务规则、坑**一次性讲清楚，
> 让另一个 AI 不需要看源码也能理解项目并直接改代码。
>
> 生成时间：2026-11-24 ｜ 对应代码版本：`SCHEMA_VERSION = 16`

---

## 一、这是什么

一个**纯本地的 macOS 桌面应用**（Electron），用来管理品牌方与小红书达人的合作数据。

核心能力：

1. **抓取**：内嵌一个浏览器登录「爱推广」后台（`ruhnn.kol18.com`），自动逐条点开任务弹窗，把合作明细抓进本地 SQLite；
2. **管理**：意向跟进（漏斗） / 数据管理（正式合作）两个页面做增删改查、筛选、导出、备注；
3. **分析**：仪表盘（ECharts 图表 + 下钻）+ 双月数据（目标进度、周签约、博主金额、特定金额）；
4. **周边**：博主排期（日历 + 飞书拉取）、博主地址（通讯录）、博主刊例（报价单）、标签页（网址快捷入口）、控制台（登录/抓取/配置/日志）。

**没有云、没有账号体系、没有后端服务**。所有数据都在一台 Mac 上的一个 SQLite 文件里。
飞书只有一个单向拉取（把飞书多维表格的排期同步到本地），**不向飞书写任何数据**。

---

## 二、技术栈

| 项 | 版本 / 说明 |
|---|---|
| Electron | 33.4.11（主进程 Node 20） |
| electron-vite | 2.3.0（构建工具） |
| Vue | 3.5.x（`<script setup>` 组合式 API） |
| Element Plus | 2.14.7（中文 locale `zhCn`） |
| ECharts | 6.1.0（仪表盘图表，封装在 `components/VChart.vue`） |
| better-sqlite3 | 12.x（同步 API，原生模块） |
| electron-builder | 26.18.0（打包 macOS dmg / zip） |
| 状态管理 | **没有 Pinia / Vuex**，用 `src/renderer/src/store.js` 里的 `reactive` 单例 |
| 路由 | **没有 vue-router**，`App.vue` 用 `store.view` + `v-if` 切换页面 |

### 运行 / 构建命令

```bash
# 开发（热更新）
npm run dev

# 只构建前端产物到 out/
npm run build

# 打 macOS 安装包（dmg + zip，产物在 dist/）
npm run build:mac

# 只打 Apple Silicon / 只打 Intel
npm run build:mac:arm
npm run build:mac:intel
```

**重要**：改了 `src/main/**`、`src/preload/**`、`db/schema.js`、任何数据库迁移之后，**必须完整重启**（`Ctrl+C` → `npm run dev`），HMR 只对渲染层生效。

### 打包配置（package.json 的 `build` 字段）

```json
{
  "appId": "com.mycompany.brand-influencer-manager",
  "productName": "星 Link",
  "directories": { "output": "dist", "buildResources": "build" },
  "files": ["out/**/*", "package.json", "!**/*.map"],
  "asarUnpack": ["**/node_modules/better-sqlite3/**"],
  "npmRebuild": true,
  "mac": { "target": ["dmg", "zip"], "category": "public.app-category.business", "identity": null }
}
```

`asarUnpack` 是**必须的**：`better-sqlite3` 是原生模块（`.node` 文件），打进 asar 里无法 `dlopen`。
`identity: null` 表示不签名（本机无开发者证书）。

---

## 三、目录结构

```
brand-influencer-manager/
├── package.json                 # 依赖、脚本、electron-builder 配置
├── electron.vite.config.mjs     # main / preload / renderer 三段构建配置
├── out/                         # electron-vite 构建产物（main/preload/renderer）
├── dist/                        # electron-builder 打包产物（.app / .dmg / .zip）
├── docs/                        # 交接文档（本文件所在目录）
└── src/
    ├── main/                    # ===== 主进程 =====
    │   ├── index.js             # 入口：创建窗口、注册所有 IPC、内嵌浏览器 View
    │   ├── db/
    │   │   ├── schema.js        # 建表 SQL + SCHEMA_VERSION
    │   │   └── index.js         # 打开数据库、迁移、通用 CRUD、各表业务查询
    │   ├── services/
    │   │   ├── crud.js          # 业务层：增删改查、状态联动、复投判定、抓取入库
    │   │   ├── dashboard.js     # 仪表盘聚合 SQL + 时间范围计算
    │   │   └── bimonth.js       # 双月数据聚合 SQL + 双月/周计算
    │   ├── scraper/             # ===== 抓取模块 =====
    │   │   ├── index.js         # 主流程：登录 → 列表 → 逐条点开 → 翻页 → 入库
    │   │   ├── extract.js       # 核心：向页面注入 JS，从弹窗里抠数据
    │   │   ├── site.config.js   # 所有选择器 / 正则 / 等待时间（改选择器只改这里）
    │   │   ├── transform.js     # 抓取结果归一化（日期、金额、状态）
    │   │   ├── helpers.js       # 等待、点击、滚动等工具
    │   │   ├── login.js         # 自动登录
    │   │   ├── pre-actions.js   # 抓取前的前置操作
    │   │   └── settings.js      # 账号密码存取（safeStorage 加密）
    │   └── sync/
    │       └── feishu.js        # 飞书多维表格「单向拉取」排期（只读，不推送）
    ├── preload/
    │   └── index.js             # contextBridge 暴露 window.api（所有渲染层能调的接口）
    └── renderer/
        ├── index.html
        └── src/
            ├── main.js          # createApp + ElementPlus(zhCn)
            ├── App.vue          # 布局：左侧导航 + 右侧内容 + 全局弹窗守卫
            ├── store.js         # 全局状态（当前页、筛选条件、toast、日志…）
            ├── utils/influencer.js  # 博主名清洗 + 下拉分组
            ├── components/
            │   ├── ConfirmDialog.vue
            │   └── VChart.vue
            ├── IntentManage.vue # 意向跟进
            ├── DataManage.vue   # 数据管理
            ├── Schedule.vue     # 博主排期
            ├── AddressBook.vue  # 博主地址
            ├── RateCard.vue     # 博主刊例
            ├── BiMonthData.vue  # 双月数据
            ├── Dashboard.vue    # 仪表盘
            ├── Console.vue      # 控制台
            └── TabsPage.vue     # 标签页
    └── renderer/src/assets/main.css   # 全局样式（毛玻璃、表格、卡片、表单…约 2000+ 行）
```

---

## 四、数据存放位置

```
~/Library/Application Support/brand-influencer-manager/brand-influencer.db
```

**这个路径是写死的**（`app.getPath('appData') + 'brand-influencer-manager'`），不是 `app.getPath('userData')`。
原因：打包后 `app.name` 会变成 productName（中文），`userData` 目录会跟着变，导致打包版读不到开发版的数据。

数据库用 **WAL 模式**，同目录下还会有 `-wal` / `-shm` 两个文件。

账号密码用 Electron `safeStorage`（系统钥匙串）加密后存在 `settings` 表。

---

## 五、数据库结构

`SCHEMA_VERSION = 16`。所有建表语句在 `src/main/db/schema.js`，
启动时 `db.exec(SCHEMA_SQL)`（幂等 `CREATE TABLE IF NOT EXISTS`）+ `ensureColumn()` 补列 + 按 `user_version` 做增量迁移。

### 1. `brands` —— 品牌表

| 字段 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK | |
| brand_name | TEXT NOT NULL UNIQUE | 品牌名 |
| category | TEXT | 品类 |
| feishu_record_id | TEXT | **历史遗留**，飞书推送已废弃，勿使用 |

> 实际业务中这张表基本是空的（0 行），品牌信息主要冗余在 `details` 里。

### 2. `customers` —— 客户表

| 字段 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK | |
| brand_name | TEXT NOT NULL | |
| company_name | TEXT NOT NULL | |
| overall_status | TEXT NOT NULL | CHECK：初期接洽 / 合作推进中 / 合同确认中 / 已合作 / 暂无意向 / 流失 |
| feishu_record_id | TEXT | 遗留 |

唯一键：`(brand_name, company_name)`。

### 3. `details` —— 合作明细表（**最核心**）

| 字段 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK | |
| brand_name | TEXT NOT NULL | 品牌 |
| company_name | TEXT NOT NULL | 客户公司（**允许空字符串 `''`**） |
| influencer_name | TEXT NOT NULL | 博主（允许 `''`） |
| detail_status | TEXT NOT NULL | CHECK 七种：暂无意向 / 低意向-持续触达 / 中意向-沟通合作意向 / 高意向-选品及询单中 / 合同流程中 / 已合作 / 已终止或搁置 |
| cooperation_type | TEXT | CHECK 六种：单坑合作 / 小专场合作 / 共创款 / 共创+小专 / 线下佣金 / 框架合作（可空） |
| category | TEXT | 品类（从品牌冗余过来，导出/列表直接用） |
| remark | TEXT | 跟进备注（卡片内联编辑，失焦自动保存） |
| work_status | TEXT | 爱推广任务状态（待归档 / 已归档 / 待审核 / 已完成 / 已取消） |
| payback_amount | REAL DEFAULT 0 | 回款金额 |
| is_payback_conflict | INTEGER DEFAULT 0 | 回款冲突标记（1 = 需人工确认） |
| scraped_payback_amount | REAL | 抓取到但未确认的回款金额（冲突时暂存） |
| signed_amount | REAL | 签约金额 |
| order_id | TEXT | 爱推广子单号（如 `GRW2611016700`，可空） |
| cooperation_time | TEXT | 合作时间，格式 `YYYY-MM-DD`（**只到日，不带时分秒**） |
| is_new_cooperation | INTEGER DEFAULT 0 | 是否复投新起的一行 |
| feishu_record_id | TEXT | 遗留 |

唯一键：`(brand_name, company_name, influencer_name, order_id)`。
（SQLite 里 NULL 互不相等，所以 `order_id` 为 NULL 时同一品牌+公司+博主可以有多行。）

索引：`idx_details_influencer`、`idx_details_cooperation_time`。

### 4. `settings` —— 键值对配置

| key | 含义 |
|---|---|
| `aitung_account` / `aitung_password` | 爱推广账号密码（密码 `enc:` 前缀 + safeStorage 加密） |
| `feishu_app_id` / `feishu_app_secret` / `feishu_app_token` / `feishu_schedule_table_id` | 飞书配置 |
| `bimonth_target` | 双月签约目标金额 |

### 5. `match_tasks` —— 历史遗留表（品牌匹配待办），**代码已不再使用**。

### 6. `schedules` —— 博主排期（独立记事本）

| 字段 | 说明 |
|---|---|
| id | PK |
| influencer_name | 博主名 |
| schedule_date | `YYYY-MM-DD` |
| remark | 备注 |
| created_at | 本地时间 |

### 7. `addresses` —— 博主地址

| 字段 | 说明 |
|---|---|
| id | PK |
| influencer_name | 博主名 |
| address_text | 长文本地址（保留换行） |

### 8. `influencers` —— 博主名主表

| 字段 | 说明 |
|---|---|
| id | PK |
| name | TEXT NOT NULL UNIQUE |

作用：在控制台「新建博主」预置名字，让它们出现在「新增明细」的博主下拉里（哪怕还没有任何合作记录）。

### 9. `influencer_rates` —— 博主刊例（报价单）

全部 TEXT，以兼容 `40.6`、`18000+佣金` 这类内容：

| 字段 | 说明 |
|---|---|
| xhs_name | 博主名称（必填） |
| xhs_id | 小红书 ID |
| xhs_link | 小红书链接 |
| intro | 简介（长文本） |
| tags | 达人标签 |
| base | Base 地 |
| fans_count | 粉丝数（w） |
| coop_mode | 合作模式 |
| price_mix | 混播 / 单坑报价 |
| price_small | 拼专场 / 小专场报价 |
| price_big | 单品牌专场 / 大专场报价 |

### 10. `tab_links` —— 标签页快捷入口

| 字段 | 说明 |
|---|---|
| id | PK |
| name | 名称 |
| url | 网址（http/https） |
| logo | 自定义 logo：emoji / 文字 / 图片网址；为空则按域名自动识别品牌 |
| created_at | |

---

## 六、IPC 接口（`window.api`）

`src/preload/index.js` 用 `contextBridge` 暴露，全部是 `ipcRenderer.invoke`（Promise）。
按域分组：

### 数据库 / 设置
| 方法 | 说明 |
|---|---|
| `dbStatus()` | 数据库状态（表名、行数） |
| `getSettings()` / `saveSettings({account,password})` | 爱推广账号密码 |

### 品牌 / 客户 / 明细
| 方法 | 说明 |
|---|---|
| `listBrands` / `createBrand` / `updateBrand` / `deleteBrand` | 品牌 CRUD |
| `listCustomers` / `createCustomer` / `updateCustomer` / `deleteCustomer` | 客户 CRUD |
| `listDetails()` | **全部明细**（已按爱推广顺序排好序，见第七节） |
| `createDetail(data)` | 新增；若判定为复投会返回 `{ needConfirm: true }` |
| `updateDetail(id, data)` | 更新（字段白名单，见 crud.js） |
| `deleteDetail(id)` | 删除 |
| `listInfluencers()` | 明细里出现过的博主名（去重、排除空和「未知」） |
| `renameInfluencer(from, to)` | 合并/重命名博主（批量 UPDATE） |
| `confirmPayback(id)` | 回款冲突：用暂存的抓取金额覆盖本地 |
| `confirmReinvest(rows)` | 复投确认后批量入库 |

### 抓取
| 方法 | 说明 |
|---|---|
| `autoLogin(account, password)` | 自动登录爱推广 |
| `continueAfterCaptcha()` | 手动过验证码后继续 |
| `runScrape(mode)` | `mode = 'incremental' | 'full'` |
| `reloadBrowser()` | 刷新右侧内嵌网页（白屏兜底） |
| `setBrowser(visible, left)` | 显示/隐藏内嵌浏览器并设置左边距 |

### 仪表盘 / 双月
| 方法 | 说明 |
|---|---|
| `getDashboard(timeType, timeValue)` | 指标卡 + 饼图 + 柱图 + 排行 |
| `getDashboardDetails(timeType, timeValue, {dimension, value})` | 下钻明细 |
| `getBiMonthData()` | 双月数据四大模块（**时间范围完全由主进程按 `new Date()` 现算**） |
| `setBiMonthTarget(value)` | 保存双月目标 |

### 博主排期
| 方法 | 说明 |
|---|---|
| `listSchedules(month)` | `month = '2026-11'` |
| `searchSchedules(keyword)` | 跨月份模糊搜索（`LIKE %kw%`，最多 50 条） |
| `createSchedule` / `updateSchedule` / `deleteSchedule` | CRUD |

### 博主地址 / 博主名 / 刊例 / 标签页
| 方法 | 说明 |
|---|---|
| `listAddresses` / `createAddress` / `updateAddress` / `deleteAddress` | 地址 CRUD |
| `listInfluencersMaster` / `createInfluencerMaster` / `deleteInfluencerMaster` | 博主名主表 CRUD |
| `listInfluencerRates` / `createInfluencerRate` / `updateInfluencerRate` / `deleteInfluencerRate` | 刊例 CRUD |
| `listTabLinks` / `createTabLink` / `updateTabLink` / `deleteTabLink` | 快捷标签 CRUD |
| `openTabLink(url)` | 用系统默认浏览器打开任意 http/https 链接 |

### 飞书（**只读拉取**）
| 方法 | 说明 |
|---|---|
| `getFeishuConfig` / `saveFeishuConfig(cfg)` | 配置 |
| `syncFeishuSchedule()` | 拉取飞书排期 → **全量覆盖本地 `schedules`** |

### 系统
| 方法 | 说明 |
|---|---|
| `exportSave(filename, csv)` | 弹保存框写 CSV |
| `openExternal(url)` | **只允许飞书域名**（白名单 `n01829mgv57.feishu.cn`） |
| `onStatus(cb)` | 订阅主进程日志事件 |

---

## 七、核心业务规则（改代码前必须知道）

### 7.1 两个页面按状态隔离

- `IntentManage.vue`（意向跟进）只展示：
  `暂无意向 / 低意向-持续触达 / 中意向-沟通合作意向 / 高意向-选品及询单中 / 合同流程中`
- `DataManage.vue`（数据管理）只展示：
  `已合作 / 已终止或搁置`

明细状态一旦手动改成「已合作」→ 自动联动 `customers.overall_status`，并从前端提示「已转化为正式合作」。

### 7.2 列表排序（与爱推广一致）

```sql
ORDER BY cooperation_time DESC, order_id DESC, id DESC
```

- 主序：合作时间倒序；
- 次序：**子单号倒序**（`GRW2611016700` 里的数字随任务创建递增，等价于爱推广的时间倒序）；
- 最后：id 倒序。

前端 `filtered` 计算属性里也有一份完全相同的比较器（因为前端还会叠加「回款冲突置顶」）。

### 7.3 抓取入库的五种分支（`crud.insertScrapedDetails`）

按顺序判断：

1. **完全重复 + 存在意向记录** → 把重复行并进意向行，删掉重复行（`mergeDuplicateIntoIntent`）；
2. **完全重复**（同 品牌+公司+博主+单号）→ 只补空字段（品类/类型/金额/时间）+ **每次都刷新 `work_status`** + 应用回款规则；
3. **意向回填**（同品牌+同博主、订单号为空、状态不是已合作，**公司不参与匹配**）→ UPDATE 成已合作；
4. **复投判定**（同品牌+同公司+同博主、单号不同、时间跨度 **> 30 天**）→ 不插入，返回给前端弹「复投确认」；
5. 其余 → INSERT，`detail_status = '已合作'`。

### 7.4 回款金额规则（`buildPaybackPatch`）

| 抓取值 | 本地值 | 行为 |
|---|---|---|
| ≤ 0 | 任意 | **不覆盖**（保护手填） |
| > 0 | ≤ 0 | 直接覆盖 |
| > 0 | > 0 且不同 | **不覆盖**，`is_payback_conflict = 1` + 暂存 `scraped_payback_amount` |
| > 0 | > 0 且相同 | 不动（有历史冲突则清除） |

前端：冲突记录**强制置顶**，回款金额标红 + ⚠️ + 「确认并覆盖」按钮。

### 7.5 抓取时的过滤

- **状态为「已取消」的订单整单跳过**（判断 `.info-header` 下 `.tag-status` 的文本，排除子任务里的状态）；
- 品牌和单号都没有的行 → 丢弃；
- 品牌为空但有单号 → 用「未知」占位；
- 抓取入库的行 `detail_status` 一律为 `已合作`。

### 7.6 博主名清洗与下拉收敛（`utils/influencer.js`）

```js
cleanInfluencerName(raw)
// 1. 去首尾空格
// 2. 截掉括号及其后内容（全角/半角）
// 3. 去表情符号
// 4. 去首尾 _ - · ．. , 等

buildInfluencerOptions(rawNames)
// 清洗 → 去重 → 「短名是长名子串」时只保留短名
// 例：鸽鸽 dovle → 鸽鸽；💛小野智恩💜 → 小野智恩
```

过滤时用「包含匹配」（`String.includes`），等价 `LIKE %x%`。
**下拉框已关闭 `allow-create`**，新博主统一在控制台「新建博主」里预置。

### 7.7 双月数据（`services/bimonth.js`）

时间范围**全部由主进程用 `new Date()` 现算**，不受任何前端筛选影响：

- **当前双月**：奇数月为起点（1-2 / 3-4 / 5-6 / 7-8 / 9-10 / 11-12）
- **上周**：上周一 ~ 上周日；**本周**：本周一 ~ 本周日

四个模块：

1. **双月目标进度**：`SUM(signed_amount)` vs `settings.bimonth_target`，环形图；
2. **上周 / 本周签约客户**：按**品牌**分组，分别统计两周的金额与单量（`COUNT(id)`），有「复制上周」「复制本周」；
3. **博主双月签约金额**（5 张卡）：绒耳朵儿 / 尹建国 / 笑笑同学 / 上下名 / 其他（`LIKE '%名字%'` 模糊匹配）；
4. **特定金额**（3 张卡）：
   - 非年框 = `cooperation_type IS NULL OR <> '框架合作'`
   - 线下 = `= '线下佣金'`
   - 非年框非线下 = `IS NULL OR NOT IN ('框架合作','线下佣金')`

**一键复制战报** 的文本模板（注意：上下名并进「其他红人」，不单列）：

```
{双月月份}直播签约目标：{目标/10000}W
商家数：{双月去重公司数}家
上周签约金额：{上周金额/10000}W
上周签约商家数：{上周去重公司数}家
签约目标完成度：{百分比}%
截至目前签约金额：{双月总额/10000}W
非年框金额（仅增值服务费）：{...}W
线下佣金：{...}W
【绒耳朵】已签约金额：{...}W
【尹建国】已签约金额：{...}W
【笑笑同学】已签约金额：{...}W
其他红人：{(其他博主 + 上下名)/10000}W
```

### 7.8 仪表盘（`services/dashboard.js`）

- 时间维度：`week / month / bi_month / half / year`，各有对应 `timeValue`；
- **默认进入就是「双月 + 当前双月」**（`currentBiMonthValue()`）；
- 指标：合作品牌数、复投客户数、总签约金额、合作单量；
- 图表：合作类型饼图、品类柱图、博主排行表；
- 下钻：点行弹 `el-drawer`，按 `dimension`（cooperation_type / category / influencer / company / brand）查明细。

### 7.9 飞书同步（`sync/feishu.js`）

- **单向拉取**：`tenant_access_token` → 分页 `listRecords`（page_size 500）→ 字段映射：
  - `博主名称` → `influencer_name`
  - `直播时间`（毫秒时间戳）→ `schedule_date`（转 `YYYY-MM-DD`）
  - `备注` → `remark`
- **全量覆盖**：`replaceAllSchedules()` 在一个事务里 `DELETE FROM schedules` + 批量 INSERT。
  所以**本地手动加的排期会被飞书数据清空**，这是明确的产品决策。

### 7.10 内嵌浏览器与弹窗层级（**最容易踩的坑**）

右侧浏览器是原生 `WebContentsView`，**永远盖在 HTML 之上**。
所以任何弹窗（`.modal-mask`）打开时，必须隐藏它。

已用**全局方案**解决（在 `App.vue`）：

```js
const modalObserver = new MutationObserver(scheduleModalCheck)
modalObserver.observe(document.body, { childList: true, subtree: true })
// 检测 document.querySelector('.modal-mask') 出现/消失 → window.api.setBrowser(false/true)
```

**新页面写弹窗时，只要用 `.modal-mask` 这个类名，就自动生效**，不需要再单独调 IPC。

### 7.11 搜索条件持久化

`store.dataFilters` / `store.intentFilters` 是全局对象（不在组件内），
并且 deep watch 写进 `localStorage`（`bi_dataFilters` / `bi_intentFilters`）。
只有点「清空」按钮才会重置。

---

## 八、页面与导航

左侧导航顺序（`App.vue` 的 `NAVS` 数组）：

| # | 名称 | key | 组件 | 说明 |
|---|---|---|---|---|
| 1 | 意向跟进 | `intent` | `IntentManage.vue` | 漏斗页，默认首页 |
| 2 | 数据管理 | `data` | `DataManage.vue` | 正式合作明细 |
| 3 | 博主排期 | `schedule` | `Schedule.vue` | 日历 + 飞书同步 |
| 4 | 博主地址 | `address` | `AddressBook.vue` | 左列表右详情 |
| 5 | 博主刊例 | `ratecard` | `RateCard.vue` | 报价单表格 |
| 6 | 双月数据 | `bimonth` | `BiMonthData.vue` | 目标/周/博主/特定金额 |
| 7 | 仪表盘 | `dashboard` | `Dashboard.vue` | ECharts 图表 |
| 8 | 控制台 | `console` | `Console.vue` | 登录/抓取/配置/博主管理/日志 |
| 9 | 标签页 | `tabs` | `TabsPage.vue` | 网址快捷入口 |

页面切换：`store.setView(key)`，`App.vue` 里 `<Xxx v-if="store.view === 'key'" />`。
`setView` 里会顺便调用 `window.api.setBrowser(visible, left)` —— **只有控制台页显示内嵌浏览器**。

---

## 九、UI 风格约定

- 主色：飞书蓝 `#3370ff`（CSS 变量 `--primary`），错误 `#f54a45`，成功 `#00b578`，警告 `#ff8f1f`；
- 卡片：`.glass`（半透明白 + `backdrop-filter: blur(15px)` + 圆角 16px + 柔阴影）；
- 页面骨架：`.page`（滚动容器）→ `.page-sticky`（吸顶）→ `.page-header.glass`（标题 + 右侧按钮）；
- 表格：Element Plus `el-table`，操作列 `fixed="right"`；
- 弹窗：`.modal-mask` + `.modal.glass-strong`，标题 `.modal-head`，按钮 `.modal-actions`；
- 输入框：全局统一 38px 高 / 10px 圆角 / 细边框 / 聚焦 1px 飞书蓝；
- 所有页面都在 `main.css` 里追加样式，**不要另起一套配色**。

---

## 十、抓取模块细节（要改抓取必看）

- 所有选择器、正则、等待时间都在 `src/main/scraper/site.config.js`，**不要硬编码进 `extract.js`**；
- 流程：`login → orderListUrl → 遍历卡片 → 点开弹窗 → 等渲染 → extractDetail → closeDetail → 翻页`；
- 弹窗里的数据用 `webContents.executeJavaScript` 注入一段函数，把结果 **return** 回主进程（`executeJavaScript` 里的 `console.log` 只会进浏览器控制台，终端看不到）；
- **模板字符串转义坑**：注入的 JS 是写在反引号模板字符串里的，正则里的 `\d` / `\s` / `\.` **必须写成 `\\d` / `\\s` / `\\.`**，否则浏览器收到的是 `d` / `s` / `.`；
- 抓取增量默认 `INCREMENTAL_DAYS = 365`（`src/main/scraper/index.js`）；
- 全量抓取最多翻 `maxPages: 50` 页。

---

## 十一、已知的历史包袱 / 不要再碰的东西

| 项 | 状态 |
|---|---|
| `src/main/sync/` 的推送逻辑 | 已整体删除，只剩 `feishu.js` 的单向拉取 |
| `feishu_record_id` 列（brands / customers / details） | 遗留列，**代码已不使用**，不要恢复推送 |
| `match_tasks` 表 | 遗留表，从未接入流程 |
| `brands` 表 | 基本为空，品牌信息以 `details.brand_name` 为准 |
| `out/` 目录 | electron-vite 产物，不要手改 |
| `dist/` 目录 | electron-builder 产物，不要手改 |

---

## 十二、常见改动指引

### 加一个新页面

1. `src/renderer/src/XxxPage.vue`（沿用 `.page` / `.page-sticky` / `.page-header.glass`）；
2. `App.vue`：`import`、`NAVS` 数组加一项、内容区加 `v-else-if`；
3. 需要数据的话：`db/schema.js` 建表 → `db/index.js` 加查询 → `main/index.js` 加 IPC → `preload/index.js` 暴露。

### 给明细加字段

1. `db/schema.js` 的 `details` 建表语句加列 + `SCHEMA_VERSION` +1；
2. `db/index.js` 加 `ensureColumn('details', '新列', '类型')`（老库自动补列）；
3. `services/crud.js` 的 `updateDetail` 字段白名单加上；
4. `scraper/extract.js` 提取 + `scraper/transform.js` 归一化；
5. 前端卡片/弹窗展示。

### 改抓取选择器

只改 `src/main/scraper/site.config.js`，然后在 `extract.js` 里通过 `SITE.list.detail.selectors.*` 引用。

---

## 十三、当前数据规模（参考）

截至 2026-11-24：

| 表 | 行数 |
|---|---:|
| `details` 明细 | 718（其中「已合作」521） |
| 博主名（`details` 去重） | 34（清洗收敛后下拉约 24 个） |
| `schedules` 排期 | 37 |
| `influencer_rates` 刊例 | 15 |
| `addresses` 地址 | 22 |
| `tab_links` 标签页 | 12 |
| `influencers` 博主主表 | 0 |

（数字会随使用变化，仅用于理解量级。）

---

## 十四、一句话总结

> 这是一个「**抓爱推广 → 存 SQLite → 本地管理/分析**」的单机 Electron 应用。
> 数据只有一份、全在 `~/Library/Application Support/brand-influencer-manager/brand-influencer.db`；
> 改主进程要重启；弹窗用 `.modal-mask` 就会自动隐藏内嵌浏览器；
> 改选择器只改 `site.config.js`；注入 JS 的正则要写双反斜杠。
