/**
 * 抓取结果的「归一化」：把页面里读到的原始文本，
 * 转成能直接写入 details 表的干净字段，并做增量日期过滤。
 */

const pad = (n) => String(n).padStart(2, '0')

/** 把各种日期写法统一成 'YYYY-MM-DD'；解析不出返回 null */
export function normalizeDate(value) {
  if (value == null) return null
  const s = String(value).trim()
  if (!s) return null

  // 2026-11-05 / 2026/11/05 / 2026.11.05 / 2026年11月5日
  let m = s.match(/(\d{4})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})/)
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`

  // 26/10/28 / 26-10-28（两位年份，补 20）
  m = s.match(/(\d{2})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})/)
  if (m) return `20${m[1]}-${pad(m[2])}-${pad(m[3])}`

  // 11-05 / 11月5日（缺少年份时补当年）
  m = s.match(/(\d{1,2})\s*[-/月]\s*(\d{1,2})/)
  if (m) return `${new Date().getFullYear()}-${pad(m[1])}-${pad(m[2])}`

  return null
}

/** 把金额文本转成浮点数；解析不出返回 null */
export function normalizeAmount(value) {
  if (value == null) return null
  let s = String(value).trim()
  if (!s) return null

  // 处理“万”单位：3.5万 -> 35000
  // TODO: 如果后台金额不带“万”单位，可删除这段
  const wan = s.match(/([\d.]+)\s*万/)
  if (wan) s = String(parseFloat(wan[1]) * 10000)

  // 去掉货币符号/逗号/空格，保留数字、小数点、负号
  s = s.replace(/[^\d.\-]/g, '')
  const n = parseFloat(s)
  return Number.isFinite(n) ? n : null
}

// —— 合作类型映射：把页面抓到的文字强制转成 details 表允许的枚举 ——
const COOPERATION_TYPE_ALIAS = [
  ['直播坑位', '单坑合作'],
  ['直播专场', '小专场合作'],
  // 后端「线下补佣」属于线下佣金，抓取时统一归到线下佣金
  ['线下补佣', '线下佣金'],
  // 后台的长名称「年框服务费（大服饰直播」等 → 框架合作
  ['年框服务费（大服饰直播', '框架合作'],
  ['年框服务费(大服饰直播', '框架合作'],
  ['年框服务费', '框架合作'],
]
const COOPERATION_TYPES = [
  '单坑合作',
  '小专场合作',
  '共创款',
  '共创+小专',
  '线下佣金',
  '框架合作'
]

/**
 * 归一化合作类型：
 *   含「直播坑位」→ 单坑合作；含「直播专场」→ 小专场合作；
 *   已是合法枚举 → 原样保留；其他（短视频/图文等）→ null。
 */
export function normalizeCooperationType(value) {
  if (value == null) return null
  const s = String(value).trim()
  if (!s) return null
  for (const [alias, target] of COOPERATION_TYPE_ALIAS) {
    if (s.includes(alias)) return target
  }
  if (COOPERATION_TYPES.includes(s)) return s
  return null
}

/** 单行归一化（返回与 details 表列名一一对应的对象） */
export function normalizeRow(raw) {
  return {
    brand_name: (raw.brandName || '').trim() || null,
    // 公司/达人缺失时用「未知」占位，避免触发 NOT NULL 或入库失败
    company_name: (raw.companyName || '').trim() || '未知',
    influencer_name: (raw.influencerName || '').trim() || '未知',
    // 抓取到即代表爱推广后台已有订单 → 绝对是「已合作」，不能默认成「暂无意向」
    detail_status: '已合作',
    category: (raw.category || '').trim() || null,
    cooperation_type: normalizeCooperationType(raw.cooperationType),
    signed_amount: normalizeAmount(raw.amount),
    order_id: (raw.orderId || '').trim() || null,
    cooperation_time: normalizeDate(raw.cooperationTime),
    work_status: (raw.workStatus || '').trim() || null,
    payback_amount: normalizeAmount(raw.payback) || 0,
    // 年框按打款录入的行：带上标记，入库时按打款值覆盖已有行
    ...(raw._frameworkPayment ? { _frameworkPayment: true } : {}),
  }
}

/**
 * 批量归一化：品牌名和单号都没有 → 纯垃圾数据丢弃；
 * 只要「单号」或「品牌」存在其一就保留（品牌缺失用「未知」占位，方便后续手动改）。
 * 注意：订单号不再伪造 FAKE——取不到子单号就保持 null（由上游用主单号兜底）。
 * @returns {{rows:Array, dropped:number, droppedDetails:Array<{reason:string, raw:object}>}}
 */
export function normalizeRows(rawRows) {
  const rows = []
  const droppedDetails = []
  for (const raw of rawRows) {
    const r = normalizeRow(raw)
    const hasBrand = !!r.brand_name
    const hasOrder = !!r.order_id
    // 品牌和单号都没有 → 纯垃圾数据，直接丢弃
    if (!hasBrand && !hasOrder) {
      droppedDetails.push({ reason: '品牌和单号', raw })
      continue
    }
    // 品牌为空但有单号 → 用「未知」占位，先存下来，方便后续手动修改
    if (!hasBrand) r.brand_name = '未知'
    rows.push(r)
  }
  return { rows, dropped: droppedDetails.length, droppedDetails }
}

/** 计算 N 天前的日期字符串（YYYY-MM-DD） */
export function daysAgoStr(days) {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * 判断某条明细是否在最近 days 天内。
 * 因为 cooperation_time 统一为 'YYYY-MM-DD'，可直接字符串比较。
 */
export function isWithinDays(row, days) {
  if (!row.cooperation_time) return true // 无时间：无法判断年龄，保留（不静默丢弃）
  return row.cooperation_time >= daysAgoStr(days)
}
