# 星 Link

本地桌面端应用：管理**品牌方 / 客户 / 小红书达人**的合作数据，支持从「爱推广」后台抓取合作明细，并做本地管理与数据分析。

**纯本地**：没有云、没有账号体系、没有后端服务。所有数据都在本机的一个 SQLite 文件里。

| 项 | 说明 |
|---|---|
| 技术栈 | Electron 33 + Vue 3 + Element Plus + ECharts + better-sqlite3 |
| 当前版本 | **0.1.4** |
| 平台 | macOS（Apple Silicon）/ Windows |
| 数据库版本 | `SCHEMA_VERSION = 16` |

---

## 功能一览

| 页面 | 说明 |
|---|---|
| 意向跟进 | 漏斗页：暂无意向 / 低意向 / 中意向 / 高意向 / 合同流程中 |
| 数据管理 | 正式合作明细（已合作 / 已终止或搁置），筛选、导出、备注 |
| 博主排期 | 日历 + 跨月份搜索 + 飞书「单向拉取」同步 |
| 博主地址 | 博主通讯录（长文本地址） |
| 博主刊例 | 报价单（粉丝数 / 合作模式 / 三档报价） |
| 双月数据 | 目标进度、上周/本周签约客户、博主金额、特定金额、一键复制战报 |
| 仪表盘 | ECharts 图表 + 下钻明细 |
| 控制台 | 登录、抓取、博主名管理、日志 |
| 标签页 | 网址快捷入口（系统默认浏览器打开） |

抓取相关：

- **内嵌浏览器**登录爱推广（`ruhnn.kol18.com`），自动逐条点开任务弹窗抓取明细；
- 三种抓取模式：**最近 7 天** / **最新 5 条**（只抓列表最前 5 张）/ **全量抓取**；
- 状态为「已取消」的订单整单跳过；
- 明细里会记录爱推广任务状态（`待归档 / 已归档 / 待审核 / 已完成 / 已取消`）；
- 飞书仅支持**单向拉取**排期（不向飞书推送任何数据）。

---

## 下载与安装

安装包由 GitHub Actions 构建，在对应版本的 Actions run 里下载 **Artifacts**：

- `xinglink-win` → `xinglink-<version>-arm64.exe`
- `xinglink-mac` → `xinglink-<version>-arm64.dmg`

> Actions 页面：https://github.com/sirzxbig-a11y/xinglink/actions
> Artifacts 保留 30 天。

**重装 / 升级不会覆盖数据**（数据在用户目录，不在安装目录）：

- macOS：`~/Library/Application Support/brand-influencer-manager/brand-influencer.db`
- Windows：`C:\Users\<用户名>\AppData\Roaming\brand-influencer-manager\brand-influencer.db`

安装前建议先退出正在运行的 App。

---

## 开发

```bash
npm install          # 安装依赖（better-sqlite3 走 .npmrc 预编译二进制）
npm run dev          # 启动开发（electron-vite dev，带热更新）
npm run build        # 构建到 out/
```

改完 `src/main/**`、`src/preload/**`、`schema.js`、数据库迁移后**必须完整重启**（`Ctrl+C` → `npm run dev`）。

> `better-sqlite3` 是原生模块，由根目录 `.npmrc`（`runtime=electron` + `target=33.4.11`）在安装时直接下载 Electron 预编译二进制。
> **不要把 `postinstall: electron-rebuild -f` 加回来**——`-f` 会强制源码编译，在 Windows 上容易失败。
> 改 Electron 版本时，记得同步改 `.npmrc` 的 `target=`。

### 打包

```bash
npm run build:mac    # macOS（dmg + zip）
npm run build:win    # Windows（nsis）
npm run build:all    # 两个都打
```

Windows 包由 GitHub Actions 构建，本机（macOS）不需要也打不出 Windows 包。

---

## 发版

改完代码后执行：

```bash
npm run release          # patch 版本（0.1.4 → 0.1.5）
npm run release:minor    # minor 版本
```

`npm run release` = `npm version patch`（改版本号 + 提交 + 打 tag）+ `git push` + `git push origin --tags`。

推送 tag 后 `.github/workflows/build.yml` 会自动触发，构建 macOS + Windows 两个包。

**注意**：

- 版本号以 `package.json` 的 `version` 为准，产物名为 `xinglink-<version>-<arch>.exe|dmg`；
- **不要只打 tag 不改 version**（会出现 tag 和包名不一致）；
- `.github/workflows/**` 是 GitHub 限制路径，改工作流只能让用户在网页上编辑。

---

## 目录结构

```
brand-influencer-manager/
├── package.json                 # 依赖、脚本、electron-builder 配置
├── electron.vite.config.mjs     # electron-vite 构建配置
├── .npmrc                       # better-sqlite3 预编译二进制配置
├── out/                         # 构建产物（main / preload / renderer）
├── dist/                        # 本机打包产物（dmg / zip / .app）
├── docs/
│   ├── AI-项目完整说明.md        # ★ 给 AI / 接手人看的完整项目说明
│   ├── ai-handoff/              # 交接文档（HANDOFF / ARCHITECTURE / DECISIONS / CHANGELOG）
│   └── 如何获取爱推广选择器.md    # 抓取选择器的 F12 教程
└── src/
    ├── main/                    # 主进程
    │   ├── index.js             # 窗口、内嵌浏览器、注册 IPC
    │   ├── db/{schema,index}.js # 建表 SQL / 迁移 / 通用 CRUD
    │   ├── services/            # crud / dashboard / bimonth 业务层
    │   ├── scraper/             # 爱推广抓取（site.config.js 放选择器）
    │   └── sync/feishu.js       # 飞书排期单向拉取
    ├── preload/index.js         # contextBridge 暴露 window.api
    └── renderer/src/            # Vue 页面（9 个页面 + store.js + main.css）
```

---

## 数据库

- 存放路径见上文「下载与安装」，固定为 `appData/brand-influencer-manager/brand-influencer.db`（不用 Electron `userData`，避免打包后目录变化导致读不到数据）。
- SQLite WAL 模式，同目录有 `-wal` / `-shm` 文件。
- 共 **10 张表**：`brands`、`customers`、`details`、`settings`、`match_tasks`、`schedules`、`addresses`、`influencers`、`influencer_rates`、`tab_links`。
- 核心表是 `details`（合作明细），唯一键 `(brand_name, company_name, influencer_name, order_id)`。
- 建表 / 迁移在 `src/main/db/schema.js` + `src/main/db/index.js`；改表结构要同步 `SCHEMA_VERSION` 与 `ensureColumn` 迁移。
- `brands` / `customers` / `details` 的 `feishu_record_id` 列和 `match_tasks` 表是**历史遗留**，代码已不使用。

---

## 抓取与排序规则（摘要）

- 明细列表排序：`cooperation_time DESC, order_id DESC, id DESC`（与爱推广列表顺序一致）；
- 抓取入库的行 `detail_status` 一律为 `已合作`；
- **年框合作（框架合作）按打款录入**：只认「已付款」的打款，按打款日期累计；付清几个子任务就录几行，合作时间 = 付清该子任务的那笔打款日期，签约金额 = 回款金额 = 该子任务金额（在「查看订单」的收款明细里取）；
- **手动改过的记录以星 Link 为准**：在星 Link 里改过「抓取字段」的明细会标记 `is_manual=1`，后续抓取不会覆盖这一行（只改跟进备注不算）；
- 回款金额冲突规则：本地为 0 时才覆盖；两边都有且不同则标记 `is_payback_conflict=1`；
- 抓取选择器 / 正则 / 等待时间**只改** `src/main/scraper/site.config.js`，不要写进 `extract.js`；
- 注入的 JS 写在模板字符串里，正则要写**双反斜杠**（`\\d`、`\\s`）。

---

## 许可

内部工具，未公开发布。
