/**
 * 数据库表结构定义（第一阶段 3 张核心表 + settings / match_tasks 配置表）
 *
 * SQLite 类型约定（SQLite 无原生布尔/日期类型，统一映射如下）：
 *   - 布尔值   → INTEGER（0 / 1）
 *   - 浮点数   → REAL
 *   - 日期     → TEXT，统一格式 'YYYY-MM-DD'
 *   - 字符串   → TEXT
 *
 * 关于 details 表唯一约束的说明：
 *   SQLite 中 UNIQUE 约束把 NULL 视为“互不相同”。因此当 order_id 为 NULL 时，
 *   同一 (brand_name + company_name + influencer_name) 的多条“尚未关联订单号”的明细
 *   可以并存；一旦补上 order_id 才会被唯一约束拦截。
 *   这符合“未关联订单号的明细允许多条、关联后必须唯一”的预期。
 */
export const SCHEMA_SQL = `
-- ============================================================
-- 1. 品牌表 brands
-- ============================================================
CREATE TABLE IF NOT EXISTS brands (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_name  TEXT    NOT NULL UNIQUE,   -- 品牌名称（唯一）
  category    TEXT,                        -- 品类（字符串）
  feishu_record_id TEXT                    -- 飞书对应记录 id（用于更新而非重复新建）
);

-- ============================================================
-- 2. 客户表 customers
-- ============================================================
CREATE TABLE IF NOT EXISTS customers (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_name     TEXT    NOT NULL,        -- 品牌名称
  company_name   TEXT    NOT NULL,        -- 客户公司名称
  overall_status TEXT    NOT NULL DEFAULT '初期接洽'  -- 整体状态
    CHECK (overall_status IN (
      '初期接洽',
      '合作推进中',
      '合同确认中',
      '已合作',
      '暂无意向',
      '流失'
    )),
  feishu_record_id TEXT,                    -- 飞书对应记录 id
  UNIQUE (brand_name, company_name)       -- (品牌名称 + 客户公司名称) 组合唯一
);

-- ============================================================
-- 3. 合作明细表 details
-- ============================================================
CREATE TABLE IF NOT EXISTS details (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_name         TEXT    NOT NULL,    -- 品牌名称
  company_name       TEXT    NOT NULL,    -- 客户公司名称
  influencer_name    TEXT    NOT NULL,    -- 博主名称
  detail_status      TEXT    NOT NULL DEFAULT '暂无意向'  -- 明细状态
    CHECK (detail_status IN (
      '暂无意向',
      '低意向-持续触达',
      '中意向-沟通合作意向',
      '高意向-选品及询单中',
      '合同流程中',
      '已合作',
      '已终止或搁置'
    )),
  cooperation_type   TEXT                  -- 合作类型（可空）
    CHECK (cooperation_type IN (
      '单坑合作',
      '小专场合作',
      '共创款',
      '共创+小专',
      '线下佣金',
      '框架合作'
    )),
  category           TEXT,                 -- 品类（冗余存储，导出/列表直接展示）
  remark             TEXT,                 -- 跟进备注（可空，前端失焦自动保存）
  work_status        TEXT,                 -- 爱推广任务状态（待归档 / 待审核 等）
  is_manual          INTEGER NOT NULL DEFAULT 0, -- 手动改过=1（抓取不再覆盖该行，以星 Link 为准）
  payback_amount     REAL DEFAULT 0,       -- 回款金额
  is_payback_conflict INTEGER DEFAULT 0,   -- 回款金额冲突标记（1=需人工确认）
  scraped_payback_amount REAL,             -- 抓取到但未确认的回款金额
  signed_amount      REAL,                 -- 签约金额（浮点数）
  order_id           TEXT,                 -- 爱推广后台订单号（字符串，可空）
  cooperation_time   TEXT,                 -- 合作时间（日期格式 YYYY-MM-DD）
  is_new_cooperation INTEGER NOT NULL DEFAULT 0  -- 是否复投新起的一行（布尔 0/1）
    CHECK (is_new_cooperation IN (0, 1)),
  feishu_record_id TEXT,                    -- 飞书对应记录 id
  UNIQUE (brand_name, company_name, influencer_name, order_id)
    -- (品牌 + 公司 + 博主 + 订单号) 四元组唯一
);

-- ============================================================
-- 4. 设置表 settings（键值对：存放爱推广账号、飞书配置等本地配置）
-- ============================================================
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ============================================================
-- 5. 待确认匹配任务表 match_tasks
--    当抓取 / 飞书拉取到“品牌无法自动匹配”的数据时，在这里生成一条待确认任务，
--    由用户在界面上手动选择对应的本地品牌（第三阶段建表，第四阶段接入流程）。
-- ============================================================
CREATE TABLE IF NOT EXISTS match_tasks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  source        TEXT    NOT NULL,             -- 来源：scrape（抓取）/ feishu（飞书拉取）
  target_brand  TEXT    NOT NULL,             -- 待匹配的原始品牌名
  matched_brand TEXT,                          -- 用户手动选定的本地品牌名（解决后写入）
  status        TEXT    NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'resolved', 'ignored')),
  payload       TEXT,                          -- JSON：附加上下文（如整行原始数据）
  created_at    TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================
-- 6. 博主排期表 schedules（独立的手动记事本，与合作数据无关）
-- ============================================================
CREATE TABLE IF NOT EXISTS schedules (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  influencer_name TEXT NOT NULL,                     -- 博主名称
  schedule_date   TEXT NOT NULL,                     -- 排期日期 YYYY-MM-DD
  remark          TEXT,                              -- 备注（选填）
  created_at      TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================
-- 7. 博主地址表 addresses（极简通讯录：博主名 + 地址长文本）
-- ============================================================
CREATE TABLE IF NOT EXISTS addresses (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  influencer_name TEXT NOT NULL,
  address_text    TEXT NOT NULL
);

-- ============================================================
-- 8. 博主名主表 influencers（只存名字，供新增明细的下拉框预置）
-- ============================================================
CREATE TABLE IF NOT EXISTS influencers (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

-- ============================================================
-- 9. 博主刊例表 influencer_rates
-- ============================================================
CREATE TABLE IF NOT EXISTS influencer_rates (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  xhs_name    TEXT NOT NULL,   -- 博主名称
  xhs_id      TEXT,            -- 小红书ID
  xhs_link    TEXT,            -- 小红书链接
  intro       TEXT,            -- 简介
  tags        TEXT,            -- 达人标签
  base        TEXT,            -- Base地
  fans_count  TEXT,            -- 粉丝数（w），文本以兼容 40.6
  coop_mode   TEXT,            -- 合作模式
  price_mix   TEXT,            -- 混播/单坑报价
  price_small TEXT,            -- 拼专场/小专场报价
  price_big   TEXT             -- 单品牌专场/大专场报价
);

-- ============================================================
-- 10. 快捷标签表 tab_links（名称 + 网址，点击用系统默认浏览器打开）
-- ============================================================
CREATE TABLE IF NOT EXISTS tab_links (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  url        TEXT NOT NULL,
  logo       TEXT,                                     -- 自定义 logo：emoji / 文字 / 图片网址
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================
-- 索引（为后续数据分析 / 按博主、按时间聚合的查询预建）
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_details_influencer
  ON details (influencer_name);

CREATE INDEX IF NOT EXISTS idx_details_cooperation_time
  ON details (cooperation_time);

CREATE INDEX IF NOT EXISTS idx_schedules_date
  ON schedules (schedule_date);
`

/** 数据库结构版本号（后续迁移通过递增 user_version 实现） */
export const SCHEMA_VERSION = 17
