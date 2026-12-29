import Database from 'better-sqlite3'
import { SCHEMA_SQL, SCHEMA_VERSION } from './schema.js'

let db = null

/**
 * 打开（并在必要时初始化）SQLite 数据库。
 *
 * @param {string} dbPath 数据库文件绝对路径（由主进程传入 userData 目录下的路径）
 * @returns {import('better-sqlite3').Database} 已初始化的数据库实例
 */
export function initDatabase(dbPath) {
  if (db) return db

  db = new Database(dbPath)

  // 性能与健壮性配置
  db.pragma('journal_mode = WAL') // 写前日志：并发读写性能更好、崩溃恢复更稳
  db.pragma('foreign_keys = ON') // 为后续外键约束预留
  db.pragma('busy_timeout = 5000') // 锁等待 5s，避免多进程/多连接写冲突

  // 读取当前结构版本号，用于决定需要执行哪些增量迁移
  const prevVersion = db.pragma('user_version', { simple: true })

  // 执行建表（幂等：CREATE TABLE IF NOT EXISTS），可反复调用而不报错
  db.exec(SCHEMA_SQL)

  // 迁移：老库补齐第四阶段新增的 feishu_record_id 列（新库已由 SCHEMA_SQL 建好）
  ensureColumn('brands', 'feishu_record_id', 'TEXT')
  ensureColumn('customers', 'feishu_record_id', 'TEXT')
  ensureColumn('details', 'feishu_record_id', 'TEXT')
  ensureColumn('details', 'category', 'TEXT') // 品类冗余到明细表
  ensureColumn('details', 'remark', 'TEXT') // 跟进备注
  ensureColumn('details', 'payback_amount', 'REAL DEFAULT 0')
  ensureColumn('details', 'is_payback_conflict', 'INTEGER DEFAULT 0')
  ensureColumn('details', 'scraped_payback_amount', 'REAL')
  ensureColumn('tab_links', 'logo', 'TEXT') // 快捷标签支持自定义 logo
  ensureColumn('details', 'work_status', 'TEXT') // 爱推广任务状态（待归档 / 待审核）
  ensureColumn('details', 'is_manual', 'INTEGER NOT NULL DEFAULT 0') // 手动改过 → 抓取不覆盖

  // 版本 5 迁移：修复历史抓取数据的状态。
  //   此前抓取明细因缺省值误存为「暂无意向」，实为「已合作」；一并联动客户整体状态。
  if (prevVersion < 5) {
    db.exec(`UPDATE details SET detail_status = '已合作' WHERE detail_status = '暂无意向'`)
    db.exec(`
      UPDATE customers SET overall_status = '已合作'
      WHERE EXISTS (
        SELECT 1 FROM details d
        WHERE d.brand_name = customers.brand_name
          AND d.company_name = customers.company_name
          AND d.detail_status = '已合作'
      )
    `)
  }

  // 版本 6 迁移：重建 details 表（统一 CHECK 约束写法）。
  //   SQLite 不能直接改 CHECK 约束，只能重建 details 表并把数据原样搬过去。
  if (prevVersion < 6) {
    db.exec(`
      BEGIN;
      CREATE TABLE IF NOT EXISTS details_v6 (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        brand_name         TEXT    NOT NULL,
        company_name       TEXT    NOT NULL,
        influencer_name    TEXT    NOT NULL,
        detail_status      TEXT    NOT NULL DEFAULT '暂无意向'
          CHECK (detail_status IN (
            '暂无意向','低意向-持续触达','中意向-沟通合作意向','高意向-选品及询单中','合同流程中','已合作','已终止或搁置'
          )),
        cooperation_type   TEXT
          CHECK (cooperation_type IN (
            '单坑合作','小专场合作','共创款','共创+小专','线下佣金','框架合作'
          )),
        signed_amount      REAL,
        order_id           TEXT,
        cooperation_time   TEXT,
        is_new_cooperation INTEGER NOT NULL DEFAULT 0 CHECK (is_new_cooperation IN (0, 1)),
        feishu_record_id   TEXT,
        UNIQUE (brand_name, company_name, influencer_name, order_id)
      );
      INSERT INTO details_v6 (id, brand_name, company_name, influencer_name, detail_status, cooperation_type, signed_amount, order_id, cooperation_time, is_new_cooperation, feishu_record_id)
        SELECT id, brand_name, company_name, influencer_name, detail_status, cooperation_type, signed_amount, order_id, cooperation_time, is_new_cooperation, feishu_record_id FROM details;
      DROP TABLE details;
      ALTER TABLE details_v6 RENAME TO details;
      CREATE INDEX IF NOT EXISTS idx_details_influencer ON details (influencer_name);
      CREATE INDEX IF NOT EXISTS idx_details_cooperation_time ON details (cooperation_time);
      COMMIT;
    `)
  }

  // 版本 7 迁移：清理历史数据里品牌名携带的「品牌：」前缀
  //   （抓取时品牌选择器把「品牌：」标签一起抓了进来，统一剥掉）
  if (prevVersion < 7) {
    db.exec(`
      UPDATE details   SET brand_name = TRIM(SUBSTR(brand_name, 4)) WHERE brand_name LIKE '品牌：%';
      UPDATE details   SET brand_name = TRIM(SUBSTR(brand_name, 4)) WHERE brand_name LIKE '品牌:%';
      UPDATE brands    SET brand_name = TRIM(SUBSTR(brand_name, 4)) WHERE brand_name LIKE '品牌：%';
      UPDATE brands    SET brand_name = TRIM(SUBSTR(brand_name, 4)) WHERE brand_name LIKE '品牌:%';
      UPDATE customers SET brand_name = TRIM(SUBSTR(brand_name, 4)) WHERE brand_name LIKE '品牌：%';
      UPDATE customers SET brand_name = TRIM(SUBSTR(brand_name, 4)) WHERE brand_name LIKE '品牌:%';
    `)
  }

  // 版本 8 迁移：全局统一合作类型——「线下补佣」并入「线下佣金」。
  //   1) 历史数据批量改值；
  //   2) 重建 details 表，把 CHECK 约束里的「线下补佣」彻底删掉。
  if (prevVersion < 8) {
    db.exec(`
      BEGIN;
      UPDATE details SET cooperation_type = '线下佣金' WHERE cooperation_type = '线下补佣';

      CREATE TABLE IF NOT EXISTS details_v8 (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        brand_name         TEXT    NOT NULL,
        company_name       TEXT    NOT NULL,
        influencer_name    TEXT    NOT NULL,
        detail_status      TEXT    NOT NULL DEFAULT '暂无意向'
          CHECK (detail_status IN (
            '暂无意向','低意向-持续触达','中意向-沟通合作意向','高意向-选品及询单中','合同流程中','已合作','已终止或搁置'
          )),
        cooperation_type   TEXT
          CHECK (cooperation_type IN (
            '单坑合作','小专场合作','共创款','共创+小专','线下佣金','框架合作'
          )),
        signed_amount      REAL,
        order_id           TEXT,
        cooperation_time   TEXT,
        is_new_cooperation INTEGER NOT NULL DEFAULT 0 CHECK (is_new_cooperation IN (0, 1)),
        feishu_record_id   TEXT,
        UNIQUE (brand_name, company_name, influencer_name, order_id)
      );
      INSERT INTO details_v8 (id, brand_name, company_name, influencer_name, detail_status, cooperation_type, signed_amount, order_id, cooperation_time, is_new_cooperation, feishu_record_id)
        SELECT id, brand_name, company_name, influencer_name, detail_status, cooperation_type, signed_amount, order_id, cooperation_time, is_new_cooperation, feishu_record_id FROM details;
      DROP TABLE details;
      ALTER TABLE details_v8 RENAME TO details;
      CREATE INDEX IF NOT EXISTS idx_details_influencer ON details (influencer_name);
      CREATE INDEX IF NOT EXISTS idx_details_cooperation_time ON details (cooperation_time);
      COMMIT;
    `)
  }

  // 版本 9 迁移：合作类型历史脏数据归一
  //   「线下补佣」→ 线下佣金；「年框服务费…」→ 框架合作
  if (prevVersion < 9) {
    db.exec(`
      UPDATE details SET cooperation_type = '线下佣金' WHERE cooperation_type = '线下补佣';
      UPDATE details SET cooperation_type = '框架合作' WHERE cooperation_type LIKE '%年框服务费%';
    `)
  }

  // 版本 17 迁移：明细表补 is_manual 列（由上面的 ensureColumn 完成）
  if (prevVersion < 17) {
    // no-op
  }

  // 版本 16 迁移：明细表补 work_status 列（由上面的 ensureColumn 完成）
  if (prevVersion < 16) {
    // no-op
  }

  // 版本 15 迁移：快捷标签表补 logo 列（由上面的 ensureColumn 完成）
  if (prevVersion < 15) {
    // no-op
  }

  // 版本 14 迁移：新增快捷标签表（SCHEMA_SQL 已幂等建表，这里无需额外操作）
  if (prevVersion < 14) {
    // no-op
  }

  // 版本 13 迁移：新增博主刊例表（SCHEMA_SQL 已幂等建表，这里无需额外操作）
  if (prevVersion < 13) {
    // no-op
  }

  // 版本 12 迁移：新增博主名主表（SCHEMA_SQL 已幂等建表，这里无需额外操作）
  if (prevVersion < 12) {
    // no-op
  }

  // 版本 11 迁移：新增博主地址表（SCHEMA_SQL 已幂等建表，这里无需额外操作）
  if (prevVersion < 11) {
    // no-op
  }

  // 版本 10 迁移：新增博主排期表（SCHEMA_SQL 已幂等建表，这里无需额外操作）
  if (prevVersion < 10) {
    // no-op：schedules 表由 CREATE TABLE IF NOT EXISTS 自动创建
  }

  // 记录结构版本号，供后续阶段做增量迁移
  db.pragma(`user_version = ${SCHEMA_VERSION}`)

  return db
}

/** 获取已初始化的数据库实例（未初始化时抛错，便于尽早暴露调用顺序问题） */
export function getDb() {
  if (!db) {
    throw new Error('数据库尚未初始化，请先调用 initDatabase(dbPath)')
  }
  return db
}

/** 关闭数据库连接 */
export function closeDatabase() {
  if (db) {
    db.close()
    db = null
  }
}

/** 列出当前库中全部业务表名（用于初始化状态校验 / 调试） */
export function listTables() {
  const rows = getDb()
    .prepare(
      `SELECT name FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
        ORDER BY name`
    )
    .all()
  return rows.map((r) => r.name)
}

/** 统计指定表行数（用于初始化状态校验 / 调试） */
export function countRows(table) {
  const whitelist = ['brands', 'customers', 'details']
  if (!whitelist.includes(table)) {
    throw new Error(`非法表名：${table}`)
  }
  return getDb().prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c
}

// ============================================================
// 第二阶段新增：设置项（键值对）与明细批量写入
// ============================================================

/** 读取一项设置（不存在时返回 null） */
export function getSetting(key) {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key)
  return row ? row.value : null
}

/** 写入 / 更新一项设置 */
export function setSetting(key, value) {
  getDb()
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(key, value)
}

/**
 * 批量写入合作明细（抓取结果落库）。
 *
 * 依据 details 表的 (brand_name, company_name, influencer_name, order_id) 唯一约束去重：
 * 已存在的记录被跳过，返回新增/跳过数量。抓取来源的数据统一标记 detail_status = '已合作'。
 *
 * @param {Array<{brand_name:string, company_name:string, influencer_name:string,
 *                cooperation_type:string|null, signed_amount:number|null,
 *                order_id:string|null, cooperation_time:string|null}>} rows
 * @returns {{total:number, inserted:number, skipped:number}}
 */
export function insertDetailsBatch(rows) {
  const db = getDb()
  const stmt = db.prepare(`
    INSERT INTO details
      (brand_name, company_name, influencer_name, detail_status, cooperation_type,
       signed_amount, order_id, cooperation_time, is_new_cooperation)
    VALUES
      (@brand_name, @company_name, @influencer_name, '已合作', @cooperation_type,
       @signed_amount, @order_id, @cooperation_time, 0)
    ON CONFLICT (brand_name, company_name, influencer_name, order_id) DO NOTHING
  `)

  const insert = db.transaction((items) => {
    let inserted = 0
    for (const r of items) {
      inserted += stmt.run(r).changes
    }
    return inserted
  })

  const inserted = rows.length ? insert(rows) : 0
  return { total: rows.length, inserted, skipped: rows.length - inserted }
}

// ============================================================
// 第三阶段新增：待确认匹配任务（品牌无法自动匹配时的人工确认）
// ============================================================

/**
 * 新增一条待确认匹配任务。
 * @param {{source:string, targetBrand:string, payload?:any}} task
 * @returns {number} 新任务 id
 */
export function addMatchTask({ source, targetBrand, payload }) {
  const info = getDb()
    .prepare(
      `INSERT INTO match_tasks (source, target_brand, payload) VALUES (?, ?, ?)`
    )
    .run(source, targetBrand, payload != null ? JSON.stringify(payload) : null)
  return Number(info.lastInsertRowid)
}

/** 列出所有未处理的待确认任务（按创建时间倒序） */
export function listPendingMatchTasks() {
  return getDb()
    .prepare(`SELECT * FROM match_tasks WHERE status = 'pending' ORDER BY id DESC`)
    .all()
}

/** 按 id 查询一条待确认任务 */
export function getMatchTaskById(id) {
  return getDb().prepare(`SELECT * FROM match_tasks WHERE id = ?`).get(id)
}

/** 解决一条任务：记录用户选定的本地品牌 */
export function resolveMatchTask(id, matchedBrand) {
  getDb()
    .prepare(`UPDATE match_tasks SET status = 'resolved', matched_brand = ? WHERE id = ?`)
    .run(matchedBrand, id)
}

/** 忽略一条任务 */
export function ignoreMatchTask(id) {
  getDb().prepare(`UPDATE match_tasks SET status = 'ignored' WHERE id = ?`).run(id)
}

// ============================================================
// 第四阶段：feishu_record_id 迁移 + 通用 CRUD + 业务辅助
// ============================================================

const TABLES = ['brands', 'customers', 'details', 'schedules', 'addresses', 'influencers', 'influencer_rates', 'tab_links']

function assertTable(table) {
  if (!TABLES.includes(table)) throw new Error(`非法表名：${table}`)
}

/** 迁移：为已有库补加列（新库由 schema 直接建好） */
export function ensureColumn(table, column, type) {
  const cols = getDb().prepare(`PRAGMA table_info(${table})`).all()
  if (!cols.some((c) => c.name === column)) {
    getDb().exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }
}

/** 通用插入，返回新行 id */
export function insertRow(table, data) {
  assertTable(table)
  const cols = Object.keys(data)
  const info = getDb()
    .prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => data[c]))
  return Number(info.lastInsertRowid)
}

/** 通用按 id 更新 */
export function updateRow(table, id, data) {
  assertTable(table)
  const cols = Object.keys(data)
  if (!cols.length) return
  const set = cols.map((c) => `${c} = ?`).join(', ')
  getDb().prepare(`UPDATE ${table} SET ${set} WHERE id = ?`).run(...cols.map((c) => data[c]), id)
}

/** 通用按 id 删除 */
export function deleteRow(table, id) {
  assertTable(table)
  getDb().prepare(`DELETE FROM ${table} WHERE id = ?`).run(id)
}

/** ===== 快捷标签 tab_links ===== */

export function listTabLinks() {
  return getDb().prepare('SELECT * FROM tab_links ORDER BY id ASC').all()
}

function pickTabFields(data = {}) {
  const name = String(data.name ?? '').trim()
  const url = String(data.url ?? '').trim()
  if (!name) throw new Error('名称不能为空')
  if (!url) throw new Error('网址不能为空')
  const logo = String(data.logo ?? '').trim()
  return { name, url, logo: logo || null }
}

export function createTabLink(data) {
  const id = insertRow('tab_links', pickTabFields(data))
  return getRow('tab_links', id)
}

export function updateTabLink(id, data) {
  updateRow('tab_links', id, pickTabFields(data))
  return getRow('tab_links', id)
}

export function deleteTabLink(id) {
  deleteRow('tab_links', id)
  return { ok: true }
}

/** ===== 博主刊例 influencer_rates ===== */

const RATE_FIELDS = [
  'xhs_name',
  'xhs_id',
  'xhs_link',
  'intro',
  'tags',
  'base',
  'fans_count',
  'coop_mode',
  'price_mix',
  'price_small',
  'price_big',
]

function pickRateFields(data = {}) {
  const out = {}
  for (const k of RATE_FIELDS) {
    if (k === 'xhs_name') {
      out[k] = String(data[k] ?? '').trim()
    } else {
      const v = data[k]
      out[k] = v == null || String(v).trim() === '' ? null : String(v).trim()
    }
  }
  return out
}

export function listInfluencerRates() {
  return getDb().prepare('SELECT * FROM influencer_rates ORDER BY id ASC').all()
}

export function createInfluencerRate(data) {
  const row = pickRateFields(data)
  const id = insertRow('influencer_rates', row)
  return getRow('influencer_rates', id)
}

export function updateInfluencerRate(id, data) {
  updateRow('influencer_rates', id, pickRateFields(data))
  return getRow('influencer_rates', id)
}

export function deleteInfluencerRate(id) {
  deleteRow('influencer_rates', id)
  return { ok: true }
}

/** ===== 博主名主表 influencers ===== */

export function listInfluencersMaster() {
  return getDb().prepare('SELECT * FROM influencers ORDER BY id ASC').all()
}

export function createInfluencerMaster(name) {
  const n = String(name || '').trim()
  if (!n) throw new Error('博主名称不能为空')
  getDb().prepare('INSERT OR IGNORE INTO influencers (name) VALUES (?)').run(n)
  return getDb().prepare('SELECT * FROM influencers WHERE name = ?').get(n)
}

export function deleteInfluencerMaster(id) {
  deleteRow('influencers', id)
  return { ok: true }
}

/** ===== 博主地址 addresses ===== */

export function listAddresses() {
  // 按自增 id 正序：最新新增的博主排在最后
  return getDb().prepare('SELECT * FROM addresses ORDER BY id ASC').all()
}

export function createAddress(data) {
  const id = insertRow('addresses', {
    influencer_name: String(data.influencer_name || '').trim(),
    address_text: String(data.address_text || '').trim(),
  })
  return getRow('addresses', id)
}

export function updateAddress(id, data) {
  updateRow('addresses', id, {
    influencer_name: String(data.influencer_name || '').trim(),
    address_text: String(data.address_text || '').trim(),
  })
  return getRow('addresses', id)
}

export function deleteAddress(id) {
  deleteRow('addresses', id)
  return { ok: true }
}

/** ===== 博主排期 schedules ===== */

/** 取某个月份的所有排期（month 形如 '2026-11'） */
export function listSchedulesByMonth(month) {
  return getDb()
    .prepare('SELECT * FROM schedules WHERE schedule_date LIKE ? ORDER BY schedule_date, id')
    .all(`${month}%`)
}

/** 全量替换排期：先清空本地，再批量写入（事务，原子操作） */
export function replaceAllSchedules(rows) {
  const database = getDb()
  const insert = database.prepare(
    'INSERT INTO schedules (influencer_name, schedule_date, remark) VALUES (?, ?, ?)'
  )
  const run = database.transaction((list) => {
    database.prepare('DELETE FROM schedules').run()
    for (const r of list) {
      insert.run(r.influencer_name, r.schedule_date, r.remark ?? null)
    }
  })
  const list = rows || []
  run(list)
  return { count: list.length }
}

/** 跨月份模糊搜索排期（按博主名 LIKE） */
export function searchSchedulesByName(keyword) {
  const kw = `%${String(keyword || '').trim()}%`
  return getDb()
    .prepare(
      `SELECT id, influencer_name, schedule_date, remark
       FROM schedules
       WHERE influencer_name LIKE ?
       ORDER BY schedule_date, id
       LIMIT 50`
    )
    .all(kw)
}

/** 按「博主名 + 日期」查排期（飞书同步去重用） */
export function findScheduleByNameDate(name, date) {
  return getDb()
    .prepare('SELECT * FROM schedules WHERE influencer_name = ? AND schedule_date = ? LIMIT 1')
    .get(name, date)
}

/** 按 id 取单条排期 */
export const getSchedule = (id) => getRow('schedules', id)

/** 新增排期 */
export function createSchedule(data) {
  const id = insertRow('schedules', {
    influencer_name: String(data.influencer_name || '').trim(),
    schedule_date: String(data.schedule_date || '').trim(),
    remark: data.remark ? String(data.remark).trim() : null,
  })
  return getRow('schedules', id)
}

/** 修改排期 */
export function updateSchedule(id, data) {
  updateRow('schedules', id, {
    influencer_name: String(data.influencer_name || '').trim(),
    schedule_date: String(data.schedule_date || '').trim(),
    remark: data.remark ? String(data.remark).trim() : null,
  })
  return getRow('schedules', id)
}

/** 删除排期 */
export function deleteSchedule(id) {
  deleteRow('schedules', id)
  return { ok: true }
}

/** 通用按 id 查询单行 */
export function getRow(table, id) {
  assertTable(table)
  return getDb().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id)
}

/** 通用列全表（按 id 倒序） */
export function listRows(table) {
  assertTable(table)
  return getDb().prepare(`SELECT * FROM ${table} ORDER BY id DESC`).all()
}

/** 明细列表：按合作时间倒序（空时间垫底），时间相同按 id 倒序 */
export function listDetailsSorted() {
  return getDb()
    .prepare(
      // 与爱推广列表顺序一致：合作时间倒序 → 子单号倒序（单号随任务创建递增）→ id 倒序
      'SELECT * FROM details ORDER BY cooperation_time DESC, order_id DESC, id DESC'
    )
    .all()
}

/** 列出尚未同步到飞书的行（feishu_record_id 为空） */
export function listRowsWithoutFeishuId(table) {
  assertTable(table)
  return getDb()
    .prepare(`SELECT * FROM ${table} WHERE feishu_record_id IS NULL OR feishu_record_id = '' ORDER BY id`)
    .all()
}

/** 通用按飞书 record_id 查询单行 */
export function getByFeishuRecordId(table, recordId) {
  assertTable(table)
  if (!recordId) return null
  return getDb().prepare(`SELECT * FROM ${table} WHERE feishu_record_id = ?`).get(recordId)
}

/** 记录推送成功后写回飞书 record_id */
export function setFeishuRecordId(table, id, recordId) {
  updateRow(table, id, { feishu_record_id: recordId })
}

// —— 业务辅助查询 ——

export function getBrandByName(brandName) {
  return getDb().prepare(`SELECT * FROM brands WHERE brand_name = ?`).get(brandName)
}

export function getCustomerByKey(brandName, companyName) {
  return getDb()
    .prepare(`SELECT * FROM customers WHERE brand_name = ? AND company_name = ?`)
    .get(brandName, companyName)
}

export function getDetailByKey(brandName, companyName, influencerName, orderId) {
  if (orderId != null && orderId !== '') {
    return getDb()
      .prepare(`SELECT * FROM details WHERE brand_name = ? AND company_name = ? AND influencer_name = ? AND order_id = ?`)
      .get(brandName, companyName, influencerName, orderId)
  }
  return getDb()
    .prepare(`SELECT * FROM details WHERE brand_name = ? AND company_name = ? AND influencer_name = ? AND order_id IS NULL ORDER BY id LIMIT 1`)
    .get(brandName, companyName, influencerName)
}

/**
 * 复投判定：是否存在「同品牌 + 同公司 + 同博主」的既有明细。
 * 返回第一条匹配记录；由调用方进一步比较订单号/时间是否不同来决定是否算复投。
 */
export function findReinvestExisting(brandName, companyName, influencerName) {
  return getDb()
    .prepare(`SELECT * FROM details WHERE brand_name = ? AND company_name = ? AND influencer_name = ? ORDER BY id LIMIT 1`)
    .get(brandName, companyName, influencerName)
}

/**
 * 查找可回填的「意向记录」：
 *   同品牌 + 同公司 + 同博主，且「订单号为空」或「状态还不是已合作」。
 * 优先返回订单号为空的（真正的纯意向记录），其次按 id 从旧到新。
 */
export function findIntentDetail(brandName, influencerName) {
  return getDb()
    .prepare(
      `SELECT * FROM details
       WHERE brand_name = ? AND influencer_name = ?
         -- 订单号为空 + 状态不是已合作 = 意向记录
         AND (order_id IS NULL OR order_id = '')
         AND detail_status <> '已合作'
       -- 优先纯意向（公司也为空），其次按 id 从旧到新；公司完全不参与匹配
       ORDER BY (CASE WHEN company_name IS NULL OR company_name = '' THEN 0 ELSE 1 END), id
       LIMIT 1`
    )
    .get(brandName, influencerName)
}

/**
 * 把「完全重复行」合并进「意向记录」。
 * 必须先删重复行、再更新意向记录：意向记录要写入抓取到的 order_id，
 * 而重复行此刻还占着同一个唯一键 (brand+company+influencer+order_id)，
 * 顺序反了会触发 UNIQUE 约束。整个过程放在事务里，失败自动回滚。
 */
export function mergeDuplicateIntoIntent(dupId, intentId, patch) {
  const db = getDb()
  const run = db.transaction(() => {
    db.prepare('DELETE FROM details WHERE id = ?').run(dupId)
    const cols = Object.keys(patch)
    if (!cols.length) return
    const set = cols.map((c) => `${c} = ?`).join(', ')
    db.prepare(`UPDATE details SET ${set} WHERE id = ?`).run(...cols.map((c) => patch[c]), intentId)
  })
  run()
}

/** 把某个博主名批量改名为另一个名字，返回受影响行数 */
export function renameInfluencerName(fromName, toName) {
  return getDb()
    .prepare('UPDATE details SET influencer_name = ? WHERE influencer_name = ?')
    .run(toName, fromName).changes
}

/** 确认回款覆盖：把抓取到待确认的金额写进本地，并清掉冲突标记 */
export function confirmPaybackAmount(id) {
  const row = getDb().prepare('SELECT * FROM details WHERE id = ?').get(id)
  if (!row) return 0
  const next = row.scraped_payback_amount == null ? 0 : row.scraped_payback_amount
  const info = getDb()
    .prepare(
      'UPDATE details SET payback_amount = ?, is_payback_conflict = 0, scraped_payback_amount = NULL WHERE id = ?'
    )
    .run(next, id)
  return info.changes
}

/** 明细表里出现过的博主名（去重、排除空与「未知」），供新增明细的博主下拉使用 */
export function listDistinctInfluencers() {
  return getDb()
    .prepare(
      `SELECT DISTINCT influencer_name AS name FROM details
       WHERE influencer_name IS NOT NULL AND TRIM(influencer_name) <> '' AND TRIM(influencer_name) <> '未知'
       ORDER BY influencer_name`
    )
    .all()
    .map((r) => r.name)
}

/** 状态联动：明细状态变为「已合作」时，联动更新客户整体状态 */
export function cascadeCustomerStatus(brandName, companyName, status) {
  return getDb()
    .prepare(`UPDATE customers SET overall_status = ? WHERE brand_name = ? AND company_name = ?`)
    .run(status, brandName, companyName)
}
