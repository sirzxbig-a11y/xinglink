# AGENTS.md — 给 AI 编程助手的根目录规则

本文件只放最短的强制规则；完整背景与证据见 `docs/ai-handoff/`。

## 启动与验证
- 安装：`pnpm install`（或 `npm install`）。`postinstall` 会执行 `electron-rebuild -f -w better-sqlite3`。
- 开发：`pnpm dev`（= `electron-vite dev`）。改了 `src/main/**`、`src/preload/**`、`schema.js`、迁移后**必须完整重启**（`Ctrl+C` → `pnpm dev`）。
- 构建：`pnpm build`。原生模块重建：`pnpm rebuild`。
- 仓库**不是 git 仓库**（无 `.git`）；无自动化测试、无 lint 配置，验证靠手动跑 App。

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
