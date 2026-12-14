# OPEN_QUESTIONS — 文档缺口、矛盾点与待人工确认项

> 这些是**不能靠读代码确定**的问题。请项目所有者确认后再更新对应文档。

---

## 1. 仓库与流程

| # | 问题 | 影响 | 当前证据 |
|---|---|---|---|
| Q1 | 为什么没有初始化 git？是否要补 `git init` 并把当前状态作为首个提交？ | 无法 diff / 回滚 / 追责；交接只能依赖文档 | 根目录无 `.git`，`git status` 报 `not a git repository` |
| Q2 | 实际使用哪个包管理器：pnpm 还是 npm？ | 两个锁文件不一致会导致依赖漂移 | 同时存在 `pnpm-lock.yaml`(9.0) 与 `package-lock.json`(3)；`pnpm-workspace.yaml` 表明设计上用 pnpm |
| Q3 | 是否需要用 `xlsx` 导出真正的 .xlsx（带样式/列宽）？ | 当前只有 CSV | 无 `xlsx` 依赖；导出走 `export:save` 写 CSV |
| Q4 | 是否有发布计划？目标平台（macOS only？） | 当前无打包配置，`out/renderer` 缺失 | 无 electron-builder/forge 配置 |

---

## 2. 构建与产物

| # | 问题 | 影响 | 当前证据 |
|---|---|---|---|
| Q5 | `out/` 里为什么没有 `out/renderer`？`pnpm build` 是否成功过？ | 生产模式 `loadFile('../renderer/index.html')` 会失败 | `find out` 只有 `main/index.js`、`preload/index.js` |
| Q6 | `element-plus` / `echarts` / `vue` 放在 `devDependencies` 是否有意？ | 生产打包可能缺渲染层依赖 | `package.json` 的 `dependencies` 只有 `better-sqlite3` |
| Q7 | 是否需要补测试（哪怕只测 `transform.js` / `crud.js` 纯函数）？ | 目前零测试，回归全靠手点 | 无 test 脚本、无测试目录 |

---

## 3. 数据与业务口径

| # | 问题 | 影响 | 当前证据 |
|---|---|---|---|
| Q8 | `INCREMENTAL_DAYS = 365` 是临时值还是最终值？ | 「最近 7 天」实际拉一年 | `scraper/index.js:15` 注释「测试用，之后可改回 7」 |
| Q9 | 复投阈值 30 天是否要可配置？ | 硬编码在 `crud.js` | `daysBetween(...) > 30` |
| Q10 | `match_tasks` 表与 `feishu_record_id` 列是否清理？ | 死结构增加认知负担 | schema 仍在，业务未用 |
| Q11 | `brands` 表长期为空，是否要靠「新增品牌」手工维护？还是从抓取自动 upsert？ | 目前品类只靠 `details.category`；`brands` 空则仪表盘回退到品牌表那一步永远走不到 | 运行时数据：`brands` 0 行 |
| Q12 | 「复投客户」筛选（`is_new_cooperation=1`）与「同客户多次合作」是否要区分？ | 目前只按标记筛选（82 条），而多次合作的品牌+公司组合约 99 组 | `DataManage.vue` 过滤逻辑 |
| Q13 | 手动新增非「已合作」且金额留空 → 存 `0`，是否符合预期？ | 统计时 `SUM` 会把 0 计入 | `DataManage.vue#addDetail` |
| Q14 | `company_name` 允许空字符串 `''`，是否要改成「未知」占位或强制必填？ | 空公司会导致商家榜过滤掉这些行 | `createDetail` 只校验品牌+博主；商家榜 SQL 有 `TRIM(company_name) <> ''` |

---

## 4. 抓取与站点

| # | 问题 | 影响 | 当前证据 |
|---|---|---|---|
| Q15 | `site.config.js` 里的 `successMarker` 为空、`.captcha` 是猜测选择器，是否需要补真实值？ | 登录成功判断与验证码检测可能不准 | 文件内 `TODO` 注释 |
| Q16 | 爱推广改版后选择器是否还会变？谁负责维护？ | 抓取完全依赖 DOM | 选择器集中在 `site.config.js` |
| Q17 | 抓取时是否需要处理「列表按时间倒序」以外的排序？ | 影响增量 `shouldStop` 判断 | `scraper/index.js` 注释假定倒序 |
| Q18 | 弹窗内 `.g-content` 与 `.detail-css` 两个容器在不同任务类型下是否都稳定？ | 公共字段抓空的根因曾是作用域 | `container: '.g-content, .detail-css'` |

---

## 5. 文档一致性

| # | 问题 | 当前矛盾 |
|---|---|---|
| Q19 | `README.md` 与实现不一致 | README 仍描述 `src/main/sync/*`、`MatchTasksPanel.vue`、飞书三阶段；`details` 表未列 `category`；目录树未含 `IntentManage.vue`。本次已在 README 顶部加说明并修正主要段落，但**未全文重写**。 |
| Q20 | `docs/如何获取爱推广选择器.md` 是否仍准确？ | 内容讲怎么用 F12 取选择器，仍适用；但其中的占位符清单未随选择器更新（如分页器 `.ant-pagination-next`）。 |
| Q21 | 是否需要把 `AGENTS.md` 之外的规则（如提交规范）写下来？ | 当前无团队规范文档 |

---

## 6. 运行时环境

| # | 问题 | 影响 |
|---|---|---|
| Q22 | 生产用户机器是否安装了 Node？（应用本身不需要，但 `pnpm install` 需要） | 安装步骤依赖 Node |
| Q23 | 密码降级为 `plain:` + base64 的场景（`safeStorage` 不可用）是否可接受？ | 安全性下降 | 
| Q24 | 数据库备份策略？WAL 模式下直接拷 `.db` 会丢未 checkpoint 的数据 | 迁移重建表前建议备份 `.db` + `-wal` + `-shm` |

---

## 7. 文档自检发现的缺口（已尽量补进正文）

1. 没有任何地方记录「如何新增一个页面/一个 IPC」的步骤 → 已在 HANDOFF §15 给出「改 IPC 要同步三处」。
2. 没有记录迁移链的全貌 → 已在 HANDOFF §6.3 + DECISIONS 补齐。
3. 没有记录抓取失败排查路径 → 已在 HANDOFF §5.3 与 §15 给出「日志在哪、常见原因」。
