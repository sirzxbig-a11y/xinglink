# AGENTS.md — 给 AI 编程助手的根目录规则

本文件只放最短的强制规则；完整背景与证据见 `docs/ai-handoff/`。

## 启动与验证
- 安装：`npm install`。原生模块 `better-sqlite3` 由根目录 `.npmrc`（`runtime=electron` + `target=33.4.11`）在安装时**直接下载 Electron 预编译二进制**；**不要把 `postinstall: electron-rebuild -f` 加回来**——`-f` 会强制源码编译，在 Windows 上因 VS 版本不匹配必然失败。
- 开发：`npm run dev`（= `electron-vite dev`）。改了 `src/main/**`、`src/preload/**`、`schema.js`、迁移后**必须完整重启**（`Ctrl+C` → `npm run dev`）。
- 构建：`npm run build`（产物到 `out/`）。打包：`npm run build:mac` / `build:win` / `build:all`。
- 仓库已托管：`github.com/sirzxbig-a11y/xinglink`（分支 `main`）。改代码后按下方「发版」执行，打包由 GitHub Actions 完成，**本机不需要（也打不出）Windows 包**。

## 发版（每次改完代码都要做，并主动提醒用户）
- **改完代码 → 主动提醒用户发版**，不要改完就结束会话；否则用户拿不到新安装包。
- 一键发版：`npm run release`（= `npm version patch` + `git push` + 推 tag）。
- 版本号以 `package.json` 的 `version` 为准，产物名为 `xinglink-<version>-<arch>.exe|dmg`。**不要只打 tag 不改 version**（会出现 tag 是 v0.1.2、包名却是 0.1.0）。
- CI：`.github/workflows/build.yml`，tag `v*` 触发；产物在 Actions → 对应 run → Artifacts（`xinglink-mac` / `xinglink-win`），保留 30 天。
- 改 Electron 版本时，**同步改 `.npmrc` 的 `target=`**，否则下载到的预编译包 ABI 不匹配，运行时会报 `NODE_MODULE_VERSION` 错误。
- `.github/workflows/**` 属于 GitHub 限制路径：现有 PAT 没有 `workflow` 权限，**改工作流只能让用户在网页上编辑**。

## 必读顺序
1. `docs/ai-handoff/HANDOFF.md`
2. `docs/ai-handoff/ARCHITECTURE.md`
3. `docs/ai-handoff/DECISIONS.md`
4. 改抓取前必读 `src/main/scraper/site.config.js` + `src/main/scraper/extract.js` + `docs/如何获取爱推广选择器.md`

## 禁止事项
- 不要恢复飞书同步：`src/main/sync/` 已整体删除，`feishu_record_id` 列与 `match_tasks` 表只是遗留。
- 不要伪造订单号；不要把主单号当子单号；取不到就留 `null`。
- 抓取入库的行必须是 `detail_status = '已合作'`。
- 不要把内嵌浏览器的 `console.log` 当终端日志：`executeJavaScript` 里的日志只进浏览器控制台。
- 不要在未理解迁移链（v5→v9）时改 `SCHEMA_VERSION` 或 `CHECK` 约束。

## 修改前检查
- 改表结构 → 同步 `src/main/db/schema.js`（含 CHECK）+ `SCHEMA_VERSION` + `src/main/db/index.js` 的迁移。
- 改 IPC → 同步 `src/main/index.js`、`src/preload/index.js`、渲染层调用点三处。
- 改选择器 → 只改 `src/main/scraper/site.config.js`，不要把选择器硬编码进 `extract.js`。
