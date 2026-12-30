/**
 * 数据分析仪表盘：SQLite 聚合查询（尽量用 SQL 完成计算）。
 *
 * 时间维度（timeType）与选项（timeValue）：
 *   - week     周：this=本周 / last=上周 / before_last=上上周 / last_4w=近4周
 *   - month    月：this=本月 / last=上月 / 1..12=当年具体月份
 *   - bi_month 双月：'01-02' '03-04' '05-06' '07-08' '09-10' '11-12'
 *   - half     半年度：H1=上半年(1-6月) / H2=下半年(7-12月)
 *   - year     年：this=本年度至今 / last=去年全年
 *
 * 所有统计口径统一为：detail_status = '已合作'，且 cooperation_time 落在 [start, end] 内。
 */
import { getDb } from '../db/index.js'

const pad = (n) => String(n).padStart(2, '0')
const toDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** 某天的周一 */
function mondayOf(d) {
  const x = new Date(d)
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}

/** 某年某月（1-12）的最后一天 */
function lastDayOfMonth(year, month) {
  return new Date(year, month, 0).getDate()
}

/**
 * 通用时间计算：根据 timeType + timeValue 返回精确的 { start, end }（YYYY-MM-DD）。
 * 例如：
 *   getTimeRange('month', 3)          → 本年 03-01 ～ 03-31
 *   getTimeRange('week', 'last')      → 上周一 ～ 上周日
 *   getTimeRange('bi_month', '09-10') → 09-01 ～ 10-31
 */
export function getTimeRange(timeType, timeValue) {
  const now = new Date()
  const year = now.getFullYear()
  let start
  let end

  switch (timeType) {
    case 'week': {
      const mon = mondayOf(now)
      const sun = new Date(mon)
      sun.setDate(sun.getDate() + 6)
      if (timeValue === 'last') {
        start = new Date(mon); start.setDate(start.getDate() - 7)
        end = new Date(sun); end.setDate(end.getDate() - 7)
      } else if (timeValue === 'before_last') {
        start = new Date(mon); start.setDate(start.getDate() - 14)
        end = new Date(sun); end.setDate(end.getDate() - 14)
      } else if (timeValue === 'last_4w') {
        start = new Date(mon); start.setDate(start.getDate() - 21)
        end = now
      } else {
        start = mon
        end = sun
      }
      break
    }

    case 'month': {
      const v = String(timeValue)
      if (v === 'this') {
        start = new Date(year, now.getMonth(), 1)
        end = now
      } else if (v === 'last') {
        start = new Date(year, now.getMonth() - 1, 1)
        end = new Date(year, now.getMonth(), 0)
      } else {
        const m = parseInt(v, 10)
        start = new Date(year, m - 1, 1)
        end = new Date(year, m - 1, lastDayOfMonth(year, m))
      }
      break
    }

    case 'bi_month': {
      const [m1, m2] = String(timeValue).split('-').map(Number)
      start = new Date(year, m1 - 1, 1)
      end = new Date(year, m2 - 1, lastDayOfMonth(year, m2))
      break
    }

    case 'half': {
      if (timeValue === 'H2') {
        start = new Date(year, 6, 1)
        end = new Date(year, 11, 31)
      } else {
        start = new Date(year, 0, 1)
        end = new Date(year, 5, 30)
      }
      break
    }

    case 'year':
    default: {
      if (timeValue === 'last') {
        start = new Date(year - 1, 0, 1)
        end = new Date(year - 1, 11, 31)
      } else {
        start = new Date(year, 0, 1)
        end = now
      }
    }
  }

  return { start: toDateStr(start), end: toDateStr(end), timeType, timeValue }
}

const RANGE_WHERE = `d.detail_status = '已合作' AND d.cooperation_time >= ? AND d.cooperation_time <= ?`

// 双月编号：年*6 + (月-1)/2（1-2 月 → 0，3-4 月 → 1 …）。
// 「复投」按双月判定：同一双月内合作多次不算复投；某个更早的双月合作过、之后的双月又合作才算。
const BIMONTH_EXPR = (alias) =>
  `((CAST(substr(${alias}.cooperation_time, 1, 4) AS INTEGER) * 6) + ((CAST(substr(${alias}.cooperation_time, 6, 2) AS INTEGER) - 1) / 2))`

// 品类取值优先级：明细表冗余的 category → 品牌表 category → 未分类
// （details.category 是抓取时直接存下来的，brands 表可能没有对应行，所以必须优先用明细的）
const CATEGORY_EXPR = `COALESCE(NULLIF(TRIM(d.category), ''), NULLIF(TRIM(b.category), ''), '未分类')`

/** 仪表盘总览数据 */
export function getDashboard(timeType, timeValue) {
  const db = getDb()
  const { start, end } = getTimeRange(timeType, timeValue)

  // 1. 核心指标：合作品牌数（去重）、总签约金额、总单量
  const metrics = db
    .prepare(
      `SELECT COUNT(DISTINCT d.brand_name) AS brandCount,
              COALESCE(SUM(d.signed_amount), 0) AS totalAmount,
              COUNT(*) AS orderCount
       FROM details d WHERE ${RANGE_WHERE}`
    )
    .get(start, end)

  // 2. 复投客户数（按双月）：范围内有合作，且存在某条合作所在的双月晚于该品牌最早合作的双月
  //    同一双月内合作多次不算；隔一个双月再合作才算
  const reinvest = db
    .prepare(
      `SELECT COUNT(DISTINCT d.brand_name) AS reinvestCount
       FROM details d
       WHERE ${RANGE_WHERE}
         AND EXISTS (
           SELECT 1 FROM details p
           WHERE p.brand_name = d.brand_name AND p.detail_status = '已合作'
             AND ${BIMONTH_EXPR('p')} < ${BIMONTH_EXPR('d')}
         )`
    )
    .get(start, end)

  // 3. 合作类型饼图（单量占比）
  const cooperationType = db
    .prepare(
      `SELECT COALESCE(d.cooperation_type, '未分类') AS type, COUNT(*) AS count
       FROM details d WHERE ${RANGE_WHERE}
       GROUP BY COALESCE(d.cooperation_type, '未分类') ORDER BY count DESC`
    )
    .all(start, end)

  // 4. 品类柱状图（签约金额 + 单量）
  const category = db
    .prepare(
      `SELECT ${CATEGORY_EXPR} AS category,
              COALESCE(SUM(d.signed_amount), 0) AS amount,
              COUNT(*) AS count
       FROM details d LEFT JOIN brands b ON b.brand_name = d.brand_name
       WHERE ${RANGE_WHERE}
       GROUP BY ${CATEGORY_EXPR} ORDER BY amount DESC`
    )
    .all(start, end)

  // 5. 博主排行主表：名字、合作家数（去重品牌）、总金额、单量
  const bloggers = db
    .prepare(
      `SELECT d.influencer_name AS name,
              COUNT(DISTINCT d.brand_name) AS brandCount,
              COALESCE(SUM(d.signed_amount), 0) AS totalAmount,
              COUNT(*) AS orderCount
       FROM details d WHERE ${RANGE_WHERE}
       GROUP BY d.influencer_name`
    )
    .all(start, end)

  // 6. 博主复投客户数（该博主 × 该品牌，存在更早双月的合作；同双月内不算）
  const bloggerReinvest = db
    .prepare(
      `SELECT d.influencer_name AS name, COUNT(DISTINCT d.brand_name) AS reinvestCount
       FROM details d
       WHERE ${RANGE_WHERE}
         AND EXISTS (
           SELECT 1 FROM details p
           WHERE p.brand_name = d.brand_name AND p.influencer_name = d.influencer_name
             AND p.detail_status = '已合作'
             AND ${BIMONTH_EXPR('p')} < ${BIMONTH_EXPR('d')}
         )
       GROUP BY d.influencer_name`
    )
    .all(start, end)

  // 7. 博主 × 品类金额（用于判定“主要签约品类”）
  const bloggerCategory = db
    .prepare(
      `SELECT d.influencer_name AS name, ${CATEGORY_EXPR} AS category,
              COALESCE(SUM(d.signed_amount), 0) AS amount
       FROM details d LEFT JOIN brands b ON b.brand_name = d.brand_name
       WHERE ${RANGE_WHERE}
       GROUP BY d.influencer_name, ${CATEGORY_EXPR}`
    )
    .all(start, end)

  // 8. 博主 × 合作类型金额（用于“合作类型及对应金额”）
  const bloggerType = db
    .prepare(
      `SELECT d.influencer_name AS name, COALESCE(d.cooperation_type, '未分类') AS type,
              COALESCE(SUM(d.signed_amount), 0) AS amount, COUNT(*) AS count
       FROM details d WHERE ${RANGE_WHERE}
       GROUP BY d.influencer_name, COALESCE(d.cooperation_type, '未分类')`
    )
    .all(start, end)

  // —— 合并博主维度 ——
  const reinvestMap = new Map(bloggerReinvest.map((r) => [r.name, r.reinvestCount]))
  const topCatMap = new Map()
  for (const r of bloggerCategory) {
    const cur = topCatMap.get(r.name)
    if (!cur || r.amount > cur.amount) topCatMap.set(r.name, r)
  }
  const typeMap = new Map()
  for (const r of bloggerType) {
    if (!typeMap.has(r.name)) typeMap.set(r.name, [])
    typeMap.get(r.name).push(r)
  }

  const bloggersMerged = bloggers
    .map((b) => ({
      ...b,
      reinvestCount: reinvestMap.get(b.name) || 0,
      topCategory: topCatMap.get(b.name)?.category || '未分类',
      typeBreakdown: (typeMap.get(b.name) || []).sort((x, y) => y.amount - x.amount),
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount)

  // 9. 商家明细：按客户公司聚合（去重品牌数 / 单量 / 去重达人数 / 总金额）
  const companies = db
    .prepare(
      `SELECT d.company_name AS name,
              COUNT(DISTINCT d.brand_name) AS brandCount,
              COUNT(*) AS orderCount,
              COUNT(DISTINCT d.influencer_name) AS influencerCount,
              COALESCE(SUM(d.signed_amount), 0) AS totalAmount
       FROM details d
       WHERE ${RANGE_WHERE}
         AND d.company_name IS NOT NULL AND TRIM(d.company_name) <> ''
       GROUP BY d.company_name
       ORDER BY totalAmount DESC`
    )
    .all(start, end)

  // 10. 品牌明细：按品牌聚合（去重商家数 / 单量 / 去重达人数 / 总金额）
  const brands = db
    .prepare(
      `SELECT d.brand_name AS name,
              COUNT(DISTINCT d.company_name) AS companyCount,
              COUNT(*) AS orderCount,
              COUNT(DISTINCT d.influencer_name) AS influencerCount,
              COALESCE(SUM(d.signed_amount), 0) AS totalAmount
       FROM details d
       WHERE ${RANGE_WHERE}
         AND d.brand_name IS NOT NULL AND TRIM(d.brand_name) <> ''
       GROUP BY d.brand_name
       ORDER BY totalAmount DESC`
    )
    .all(start, end)

  return {
    range: { start, end, timeType, timeValue },
    metrics: { ...metrics, reinvestCount: reinvest.reinvestCount },
    cooperationType,
    category,
    bloggers: bloggersMerged,
    companies,
    brands,
  }
}

/**
 * 下钻明细：按某个切片维度返回具体合作明细。
 * @param {string} timeType
 * @param {string|number} timeValue
 * @param {{dimension:'cooperation_type'|'category'|'influencer', value:string}} filter
 */
export function getDashboardDetails(timeType, timeValue, { dimension, value }) {
  const db = getDb()
  const { start, end } = getTimeRange(timeType, timeValue)

  let sql = `SELECT d.id, d.brand_name, d.company_name, d.influencer_name, d.detail_status,
                    d.cooperation_type, d.signed_amount, d.order_id, d.cooperation_time,
                    d.is_new_cooperation, ${CATEGORY_EXPR} AS category
             FROM details d LEFT JOIN brands b ON b.brand_name = d.brand_name
             WHERE ${RANGE_WHERE}`
  const params = [start, end]

  if (dimension === 'cooperation_type') {
    sql += ` AND COALESCE(d.cooperation_type, '未分类') = ?`
    params.push(value)
  } else if (dimension === 'category') {
    sql += ` AND ${CATEGORY_EXPR} = ?`
    params.push(value)
  } else if (dimension === 'influencer') {
    sql += ` AND d.influencer_name = ?`
    params.push(value)
  } else if (dimension === 'company') {
    sql += ` AND d.company_name = ?`
    params.push(value)
  } else if (dimension === 'brand') {
    sql += ` AND d.brand_name = ?`
    params.push(value)
  }

  sql += ` ORDER BY d.cooperation_time DESC, d.id DESC`
  return db.prepare(sql).all(...params)
}

/**
 * 复投客户明细（与仪表盘「复投客户数」同口径，按双月判定）：
 *   - 所选范围内有「已合作」记录；
 *   - 且存在某条范围内记录所在的双月，晚于该品牌「最早合作」所在的双月
 *     （= 更早的双月合作过、之后的双月又合作了；同一双月内多次不算）。
 * 返回按品牌聚合的一行：品牌 / 客户公司 / 合作博主 / 首次合作 / 上次合作 / 本期区间 / 本期单量 / 本期签约金额。
 */
export function getReinvestCustomers(timeType, timeValue) {
  const db = getDb()
  const { start, end } = getTimeRange(timeType, timeValue)

  const inRange = db
    .prepare(
      `SELECT d.brand_name, d.company_name, d.influencer_name, d.signed_amount, d.cooperation_time
       FROM details d
       WHERE ${RANGE_WHERE}
       ORDER BY d.cooperation_time, d.id`
    )
    .all(start, end)

  const brands = [...new Set(inRange.map((r) => r.brand_name))].filter((b) => b && String(b).trim())
  if (!brands.length) return []

  const marks = brands.map(() => '?').join(',')
  const history = db
    .prepare(
      `SELECT brand_name, company_name, influencer_name, signed_amount, cooperation_time
       FROM details
       WHERE detail_status = '已合作' AND brand_name IN (${marks})
       ORDER BY cooperation_time, id`
    )
    .all(...brands)

  const bm = (t) => {
    const s = String(t || '')
    return Number(s.slice(0, 4)) * 6 + Math.floor((Number(s.slice(5, 7)) - 1) / 2)
  }
  const histByBrand = new Map()
  for (const r of history) {
    if (!histByBrand.has(r.brand_name)) histByBrand.set(r.brand_name, [])
    histByBrand.get(r.brand_name).push(r)
  }
  const rangeByBrand = new Map()
  for (const r of inRange) {
    if (!rangeByBrand.has(r.brand_name)) rangeByBrand.set(r.brand_name, [])
    rangeByBrand.get(r.brand_name).push(r)
  }
  const uniq = (arr) => [...new Set(arr.filter((x) => x && String(x).trim()))].join(' / ')

  const out = []
  for (const brand of brands) {
    const hist = histByBrand.get(brand) || []
    const cur = rangeByBrand.get(brand) || []
    if (!hist.length || !cur.length) continue
    const firstBm = Math.min(...hist.map((r) => bm(r.cooperation_time)))
    const reinvestRows = cur.filter((r) => bm(r.cooperation_time) > firstBm)
    if (!reinvestRows.length) continue

    const firstReinvestTime = reinvestRows[0].cooperation_time
    const priorRows = hist.filter((r) => r.cooperation_time < firstReinvestTime)
    out.push({
      brand,
      companies: uniq(hist.map((r) => r.company_name)),
      influencers: uniq(cur.map((r) => r.influencer_name)),
      firstTime: hist[0].cooperation_time || '',
      priorTime: priorRows.length ? priorRows[priorRows.length - 1].cooperation_time : '',
      rangeFirst: cur[0].cooperation_time || '',
      rangeLast: cur[cur.length - 1].cooperation_time || '',
      orderCount: cur.length,
      totalAmount: cur.reduce((sum, r) => sum + (Number(r.signed_amount) || 0), 0),
    })
  }

  out.sort((a, b) => (b.totalAmount || 0) - (a.totalAmount || 0) || String(a.brand).localeCompare(String(b.brand)))
  return out
}

/**
 * 复投客户明细 —— 按「博主」拆开（供下载用）：
 *   与 getReinvestCustomers 同一个「复投品牌」口径，把每个复投品牌的本期合作按博主分组，
 *   一行一个（品牌 × 博主），不再把多个博主合并在一格里。
 */
export function getReinvestCustomersByInfluencer(timeType, timeValue) {
  const db = getDb()
  const { start, end } = getTimeRange(timeType, timeValue)
  const brandRows = getReinvestCustomers(timeType, timeValue)
  if (!brandRows.length) return []
  const brands = brandRows.map((r) => r.brand)

  const marks = brands.map(() => '?').join(',')
  const history = db
    .prepare(
      `SELECT brand_name, company_name, influencer_name, signed_amount, cooperation_time
       FROM details
       WHERE detail_status = '已合作' AND brand_name IN (${marks})
       ORDER BY cooperation_time, id`
    )
    .all(...brands)

  const bm = (t) => {
    const s = String(t || '')
    return Number(s.slice(0, 4)) * 6 + Math.floor((Number(s.slice(5, 7)) - 1) / 2)
  }
  const uniq = (arr) => [...new Set(arr.filter((x) => x && String(x).trim()))].join(' / ')

  // 按 (品牌 → 博主) 分组
  const map = new Map()
  for (const r of history) {
    if (!r.cooperation_time) continue
    const key = `${r.brand_name}\u0000${r.influencer_name}`
    let g = map.get(key)
    if (!g) {
      g = { brand: r.brand_name, influencer: r.influencer_name, hist: [], cur: [] }
      map.set(key, g)
    }
    g.hist.push(r)
    if (r.cooperation_time >= start && r.cooperation_time <= end) g.cur.push(r)
  }

  const out = []
  for (const g of map.values()) {
    if (!g.cur.length) continue
    const hist = g.hist
    const cur = g.cur
    const firstBm = Math.min(...hist.map((r) => bm(r.cooperation_time)))
    const reinvestRows = cur.filter((r) => bm(r.cooperation_time) > firstBm)
    const firstReinvestTime = (reinvestRows[0] || cur[0]).cooperation_time
    const prior = hist.filter((r) => r.cooperation_time < firstReinvestTime)
    out.push({
      brand: g.brand,
      companies: uniq(cur.map((r) => r.company_name)),
      influencer: g.influencer,
      firstTime: hist[0].cooperation_time || '',
      priorTime: prior.length ? prior[prior.length - 1].cooperation_time : '',
      rangeFirst: cur[0].cooperation_time || '',
      rangeLast: cur[cur.length - 1].cooperation_time || '',
      orderCount: cur.length,
      totalAmount: cur.reduce((sum, r) => sum + (Number(r.signed_amount) || 0), 0),
    })
  }
  out.sort(
    (a, b) =>
      (b.totalAmount || 0) - (a.totalAmount || 0) ||
      String(a.brand).localeCompare(String(b.brand)) ||
      String(a.influencer).localeCompare(String(b.influencer))
  )
  return out
}
