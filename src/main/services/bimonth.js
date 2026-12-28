/**
 * 【双月数据】页面的聚合逻辑。
 *
 * 所有时间范围都由「当前系统时间」动态计算，不受任何前端筛选器影响：
 *   - 当前双月：以奇数月为起点（1-2 / 3-4 / 5-6 / 7-8 / 9-10 / 11-12）
 *   - 上一自然周：上周一 ~ 上周日
 */
import { getDb, getSetting, setSetting } from '../db/index.js'

const TARGET_KEY = 'bimonth_target'

function pad(n) {
  return String(n).padStart(2, '0')
}

function fmtDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 当前双月起止（奇数月 1 号 ~ 次月最后一天） */
function getCurrentBiMonthRange(now = new Date()) {
  const y = now.getFullYear()
  const m = now.getMonth() + 1 // 1..12
  const startMonth = m % 2 === 0 ? m - 1 : m // 奇数月起点
  return {
    start: new Date(y, startMonth - 1, 1),
    end: new Date(y, startMonth + 1, 0), // 次月最后一天
  }
}

/** 本周 + 上周（周一 ~ 周日） */
function getWeekRanges(now = new Date()) {
  const day = now.getDay() || 7 // 周一=1 … 周日=7
  const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (day - 1))
  const thisSunday = new Date(thisMonday)
  thisSunday.setDate(thisMonday.getDate() + 6)
  const lastMonday = new Date(thisMonday)
  lastMonday.setDate(thisMonday.getDate() - 7)
  const lastSunday = new Date(lastMonday)
  lastSunday.setDate(lastMonday.getDate() + 6)
  return {
    last: { start: lastMonday, end: lastSunday },
    thisWeek: { start: thisMonday, end: thisSunday },
  }
}

/** ISO 周序号（如 2026-W45） */
function isoWeekLabel(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((t - yearStart) / 86400000 + 1) / 7)
  const p2 = (n) => String(n).padStart(2, '0')
  return {
    year: t.getUTCFullYear(),
    week,
    text: `${t.getUTCFullYear()}-W${p2(week)}`,
    range: `${p2(d.getMonth() + 1)}/${p2(d.getDate())}-${p2(
      new Date(d.getFullYear(), d.getMonth(), d.getDate() + 6).getMonth() + 1
    )}/${p2(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 6).getDate())}`,
  }
}

/** 四个固定博主（模糊匹配，兼容脏后缀） */
const FIXED_BLOGGERS = [
  { key: 'n1', name: '绒耳朵儿' },
  { key: 'n2', name: '尹建国' },
  { key: 'n3', name: '笑笑同学' },
  { key: 'n4', name: '上下名' },
]

export function getBiMonthData() {
  const now = new Date()
  const bm = getCurrentBiMonthRange(now)
  const weeks = getWeekRanges(now)
  const lw = weeks.last
  const tw = weeks.thisWeek

  const bmStart = fmtDate(bm.start)
  const bmEnd = fmtDate(bm.end)
  const lwStart = fmtDate(lw.start)
  const lwEnd = fmtDate(lw.end)
  const twStart = fmtDate(tw.start)
  const twEnd = fmtDate(tw.end)

  const db = getDb()

  // ===== 模块一：双月目标进度 =====
  const currentAmount =
    db
      .prepare(
        `SELECT COALESCE(SUM(signed_amount), 0) AS v
         FROM details
         WHERE detail_status = '已合作'
           AND cooperation_time >= ? AND cooperation_time <= ?`
      )
      .get(bmStart, bmEnd).v || 0

  const target = Number(getSetting(TARGET_KEY)) || 0

  // 双月去重商家数（战报用）
  const bimonthCompanies =
    db
      .prepare(
        `SELECT COUNT(DISTINCT company_name) AS v
         FROM details
         WHERE detail_status = '已合作'
           AND cooperation_time >= ? AND cooperation_time <= ?`
      )
      .get(bmStart, bmEnd).v || 0

  // ===== 模块二：上周 + 本周签约客户 =====
  // 按「品牌」分组，分别统计上周 / 本周的金额与单量
  const clients = db
    .prepare(
      `SELECT brand_name,
              COALESCE(SUM(CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN signed_amount ELSE 0 END), 0) AS lastAmount,
              SUM(CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN 1 ELSE 0 END) AS lastOrders,
              COALESCE(SUM(CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN signed_amount ELSE 0 END), 0) AS thisAmount,
              SUM(CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN 1 ELSE 0 END) AS thisOrders
       FROM details
       WHERE detail_status = '已合作'
         AND (
           (cooperation_time >= ? AND cooperation_time <= ?)
           OR (cooperation_time >= ? AND cooperation_time <= ?)
         )
       GROUP BY brand_name
       ORDER BY (lastAmount + thisAmount) DESC`
    )
    .all(lwStart, lwEnd, lwStart, lwEnd, twStart, twEnd, twStart, twEnd, lwStart, lwEnd, twStart, twEnd)

  const clientTotal =
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN signed_amount ELSE 0 END), 0) AS lastAmount,
           SUM(CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN 1 ELSE 0 END) AS lastOrders,
           COUNT(DISTINCT CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN company_name END) AS lastCompanies,
           COALESCE(SUM(CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN signed_amount ELSE 0 END), 0) AS thisAmount,
           SUM(CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN 1 ELSE 0 END) AS thisOrders,
           COUNT(DISTINCT CASE WHEN cooperation_time >= ? AND cooperation_time <= ? THEN company_name END) AS thisCompanies
         FROM details
         WHERE detail_status = '已合作'
           AND (
             (cooperation_time >= ? AND cooperation_time <= ?)
             OR (cooperation_time >= ? AND cooperation_time <= ?)
           )`
      )
      .get(
        lwStart, lwEnd, lwStart, lwEnd, lwStart, lwEnd,
        twStart, twEnd, twStart, twEnd, twStart, twEnd,
        lwStart, lwEnd, twStart, twEnd
      ) || {}

  const lastWeek = isoWeekLabel(lw.start)
  const thisWeekLabel = isoWeekLabel(tw.start)

  // 「复制子任务」用的原始明细（每单一行）
  const pickDetailRows = (start, end) =>
    db
      .prepare(
        `SELECT brand_name, order_id, influencer_name, signed_amount, cooperation_time
         FROM details
         WHERE detail_status = '已合作'
           AND cooperation_time >= ? AND cooperation_time <= ?
         ORDER BY cooperation_time DESC, order_id DESC, id DESC`
      )
      .all(start, end)

  const lastDetails = pickDetailRows(lwStart, lwEnd)
  const thisDetails = pickDetailRows(twStart, twEnd)

  // ===== 模块三：博主双月签约金额 =====
  const n1 = `%${FIXED_BLOGGERS[0].name}%`
  const n2 = `%${FIXED_BLOGGERS[1].name}%`
  const n3 = `%${FIXED_BLOGGERS[2].name}%`
  const n4 = `%${FIXED_BLOGGERS[3].name}%`

  const bloggerRow =
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN influencer_name LIKE ? THEN signed_amount ELSE 0 END), 0) AS n1,
           COALESCE(SUM(CASE WHEN influencer_name LIKE ? THEN signed_amount ELSE 0 END), 0) AS n2,
           COALESCE(SUM(CASE WHEN influencer_name LIKE ? THEN signed_amount ELSE 0 END), 0) AS n3,
           COALESCE(SUM(CASE WHEN influencer_name LIKE ? THEN signed_amount ELSE 0 END), 0) AS n4,
           COALESCE(SUM(CASE WHEN NOT (
             influencer_name LIKE ? OR influencer_name LIKE ? OR
             influencer_name LIKE ? OR influencer_name LIKE ?
           ) THEN signed_amount ELSE 0 END), 0) AS other
         FROM details
         WHERE detail_status = '已合作'
           AND cooperation_time >= ? AND cooperation_time <= ?`
      )
      .get(n1, n2, n3, n4, n1, n2, n3, n4, bmStart, bmEnd) || {}

  const bloggers = [
    { name: FIXED_BLOGGERS[0].name, amount: bloggerRow.n1 || 0, other: false },
    { name: FIXED_BLOGGERS[1].name, amount: bloggerRow.n2 || 0, other: false },
    { name: FIXED_BLOGGERS[2].name, amount: bloggerRow.n3 || 0, other: false },
    { name: FIXED_BLOGGERS[3].name, amount: bloggerRow.n4 || 0, other: false },
    { name: '其他博主', amount: bloggerRow.other || 0, other: true },
  ]

  // ===== 模块四：3 个特定金额 =====
  const typeRow =
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN (cooperation_type IS NULL OR cooperation_type <> '框架合作')
             THEN signed_amount ELSE 0 END), 0) AS nonFrame,
           -- 战报口径：仅增值服务费 = 单坑合作 + 小专场合作
           COALESCE(SUM(CASE WHEN cooperation_type IN ('单坑合作', '小专场合作')
             THEN signed_amount ELSE 0 END), 0) AS valueAdd,
           -- 战报口径：年框金额 = 框架合作
           COALESCE(SUM(CASE WHEN cooperation_type = '框架合作'
             THEN signed_amount ELSE 0 END), 0) AS frame,
           COALESCE(SUM(CASE WHEN cooperation_type = '线下佣金'
             THEN signed_amount ELSE 0 END), 0) AS offline,
           COALESCE(SUM(CASE WHEN (cooperation_type IS NULL OR cooperation_type NOT IN ('框架合作', '线下佣金'))
             THEN signed_amount ELSE 0 END), 0) AS nonFrameNonOffline
         FROM details
         WHERE detail_status = '已合作'
           AND cooperation_time >= ? AND cooperation_time <= ?`
      )
      .get(bmStart, bmEnd) || {}

  return {
    generatedAt: now.toISOString(),
    bimonth: {
      start: bmStart,
      end: bmEnd,
      label: `${bm.start.getFullYear()}年${bm.start.getMonth() + 1}-${bm.end.getMonth() + 1}月`,
      currentAmount,
      companies: bimonthCompanies,
      target,
      percent: target > 0 ? Math.min(100, Math.round((currentAmount / target) * 100)) : 0,
    },
    week: {
      last: {
        start: lwStart,
        end: lwEnd,
        text: lastWeek.text,
        range: lastWeek.range,
        amount: clientTotal.lastAmount || 0,
        orders: clientTotal.lastOrders || 0,
        companies: clientTotal.lastCompanies || 0,
      },
      this: {
        start: twStart,
        end: twEnd,
        text: thisWeekLabel.text,
        range: thisWeekLabel.range,
        amount: clientTotal.thisAmount || 0,
        orders: clientTotal.thisOrders || 0,
        companies: clientTotal.thisCompanies || 0,
      },
      clients: clients.map((r) => ({
        brand: r.brand_name || '(空)',
        lastAmount: r.lastAmount || 0,
        lastOrders: r.lastOrders || 0,
        thisAmount: r.thisAmount || 0,
        thisOrders: r.thisOrders || 0,
        // 「客户明细」复制用的是两周合计
        amount: (r.lastAmount || 0) + (r.thisAmount || 0),
        orders: (r.lastOrders || 0) + (r.thisOrders || 0),
      })),
      total: {
        // 兼容旧字段（战报按「上周」口径）
        amount: clientTotal.lastAmount || 0,
        orders: clientTotal.lastOrders || 0,
        companies: clientTotal.lastCompanies || 0,
        // 双周明细
        lastAmount: clientTotal.lastAmount || 0,
        lastOrders: clientTotal.lastOrders || 0,
        thisAmount: clientTotal.thisAmount || 0,
        thisOrders: clientTotal.thisOrders || 0,
        totalAmount: (clientTotal.lastAmount || 0) + (clientTotal.thisAmount || 0),
        totalOrders: (clientTotal.lastOrders || 0) + (clientTotal.thisOrders || 0),
      },
      // 「复制子任务」用的原始明细
      lastDetails,
      thisDetails,
      // 兼容旧字段
      start: lwStart,
      end: lwEnd,
      text: lastWeek.text,
      range: lastWeek.range,
    },
    bloggers,
    amounts: {
      nonFrame: typeRow.nonFrame || 0,
      offline: typeRow.offline || 0,
      nonFrameNonOffline: typeRow.nonFrameNonOffline || 0,
      // 战报专用口径
      valueAdd: typeRow.valueAdd || 0,
      frame: typeRow.frame || 0,
    },
  }
}

/** 保存双月目标 */
export function saveBiMonthTarget(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) throw new Error('目标金额必须是不小于 0 的数字')
  setSetting(TARGET_KEY, String(n))
  return { target: n }
}
