/**
 * 业务服务层：三张表的 CRUD + 状态联动 + 复投判定（纯本地版）。
 *
 * 所有「写」操作只更新本地 SQLite，不发任何网络请求。
 */
import {
  insertRow,
  updateRow,
  deleteRow,
  getRow,
  listRows,
  getBrandByName,
  getCustomerByKey,
  getDetailByKey,
  findReinvestExisting,
  findIntentDetail,
  mergeDuplicateIntoIntent,
  renameInfluencerName,
  confirmPaybackAmount,
  listDetailsSorted,
  listDistinctInfluencers,
  cascadeCustomerStatus,
  listSchedulesByMonth,
  searchSchedulesByName,
  createSchedule,
  updateSchedule,
  deleteSchedule,
  listAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
} from '../db/index.js'

// 飞书同步已剥离：以下推送函数均为空操作（保留调用点，不产生网络请求、不弹错误提示）
function pushAsync() {}
function pushDelete() {
  return Promise.resolve()
}

/**
 * 状态联动：明细为「已合作」时，联动客户整体状态并推送客户。
 * 客户记录不存在时补建一条（保证「明细已合作 → 客户已合作」这条联动一定生效）；
 * 客户公司为空则跳过（没有公司可归属）。
 */
function cascadeAndPush(brandName, companyName) {
  if (!companyName) return
  let cust = getCustomerByKey(brandName, companyName)
  if (!cust) {
    try {
      const id = insertRow('customers', {
        brand_name: brandName,
        company_name: companyName,
        overall_status: '已合作',
      })
      cust = getRow('customers', id)
    } catch {
      // 唯一约束冲突等异常：重查一次
      cust = getCustomerByKey(brandName, companyName)
    }
  }
  cascadeCustomerStatus(brandName, companyName, '已合作')
  if (cust) pushAsync('customers', cust)
}

/** 两个 'YYYY-MM-DD' 日期相差的天数（无法解析或缺失时返回 0，视为“同一次”） */
function daysBetween(a, b) {
  if (!a || !b) return 0
  const da = new Date(`${String(a).slice(0, 10)}T00:00:00`)
  const db = new Date(`${String(b).slice(0, 10)}T00:00:00`)
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return 0
  return Math.abs(Math.round((db.getTime() - da.getTime()) / 86400000))
}

// ===================== 品牌 =====================
export async function createBrand(data) {
  const brandName = (data.brand_name || '').trim()
  if (!brandName) throw new Error('品牌名称不能为空')
  if (getBrandByName(brandName)) throw new Error(`品牌已存在：${brandName}`)
  const id = insertRow('brands', { brand_name: brandName, category: data.category ?? null })
  const row = getRow('brands', id)
  pushAsync('brands', row)
  return row
}

export async function updateBrand(id, data) {
  const patch = {}
  if (data.category !== undefined) patch.category = data.category ?? null
  if (data.brand_name !== undefined) {
    const bn = (data.brand_name || '').trim()
    if (!bn) throw new Error('品牌名称不能为空')
    patch.brand_name = bn
  }
  updateRow('brands', id, patch)
  const row = getRow('brands', id)
  pushAsync('brands', row)
  return row
}

export async function deleteBrand(id) {
  deleteRow('brands', id)
  return { ok: true }
}

// ===================== 客户 =====================
export async function createCustomer(data) {
  const brand = (data.brand_name || '').trim()
  const company = (data.company_name || '').trim()
  if (!brand || !company) throw new Error('品牌和公司名称不能为空')
  if (getCustomerByKey(brand, company)) throw new Error('客户已存在')
  const id = insertRow('customers', {
    brand_name: brand,
    company_name: company,
    overall_status: data.overall_status ?? '初期接洽',
  })
  const row = getRow('customers', id)
  pushAsync('customers', row)
  return row
}

export async function updateCustomer(id, data) {
  const patch = {}
  if (data.overall_status !== undefined) patch.overall_status = data.overall_status
  if (data.company_name !== undefined) patch.company_name = (data.company_name || '').trim()
  if (data.brand_name !== undefined) patch.brand_name = (data.brand_name || '').trim()
  updateRow('customers', id, patch)
  const row = getRow('customers', id)
  pushAsync('customers', row)
  return row
}

export async function deleteCustomer(id) {
  deleteRow('customers', id)
  return { ok: true }
}

// ===================== 明细（复投判定 + 状态联动） =====================

/**
 * 手动新增一条明细。
 * @param {object} data
 * @param {{confirmedReinvest?:boolean}} [opts]
 * @returns {Promise<{needConfirm?:boolean, existing?:object, data?:object} | {ok:boolean, id:number, reinvest:boolean, row:object}>}
 */
export async function createDetail(data, { confirmedReinvest = false } = {}) {
  const brand = (data.brand_name || '').trim()
  const company = (data.company_name || '').trim()
  const influencer = (data.influencer_name || '').trim()
  if (!brand || !influencer) throw new Error('品牌 / 博主不能为空')

  // 完全重复（同四元组）直接拒绝
  if (getDetailByKey(brand, company, influencer, data.order_id ?? null)) {
    throw new Error('该明细已存在（品牌+公司+博主+订单号相同）')
  }

  // 复投判定：同品牌+公司+博主，但订单号或时间不同
  if (!confirmedReinvest) {
    const existing = findReinvestExisting(brand, company, influencer)
    if (existing) {
      const diffOrder = (existing.order_id ?? null) !== (data.order_id ?? null)
      const diffTime = (existing.cooperation_time ?? null) !== (data.cooperation_time ?? null)
      if (diffOrder || diffTime) {
        return { needConfirm: true, existing, data }
      }
    }
  }

  const row = {
    brand_name: brand,
    company_name: company,
    influencer_name: influencer,
    detail_status: data.detail_status ?? '暂无意向',
    category: data.category ?? null,
    remark: data.remark ?? null,
    cooperation_type: data.cooperation_type ?? null,
    signed_amount: data.signed_amount ?? null,
    payback_amount: data.payback_amount ?? 0,
    order_id: data.order_id ?? null,
    cooperation_time: data.cooperation_time ?? null,
    is_new_cooperation: confirmedReinvest ? 1 : 0,
  }
  const id = insertRow('details', row)
  const saved = getRow('details', id)

  if (saved.detail_status === '已合作') cascadeAndPush(brand, company)
  pushAsync('details', saved)

  return { ok: true, id, reinvest: confirmedReinvest, row: saved }
}

/** 手动修改明细（含状态联动） */
export async function updateDetail(id, data) {
  const before = getRow('details', id)
  if (!before) throw new Error('明细不存在')

  const fields = [
    'brand_name',
    'company_name',
    'influencer_name',
    'detail_status',
    'category',
    'remark',
    'cooperation_type',
    'signed_amount',
    'order_id',
    'cooperation_time',
    'payback_amount',
    'work_status',
    'is_new_cooperation',
  ]
  const patch = {}
  for (const k of fields) if (data[k] !== undefined) patch[k] = data[k]

  // 手动改了「抓取字段」→ 标记 is_manual=1：后续抓取不再覆盖这一行（以星 Link 为准）
  // 只改备注(remark)不算，避免写跟进备注就把整行保护起来
  const SCRAPED_FIELDS = [
    'brand_name', 'company_name', 'influencer_name', 'detail_status',
    'category', 'cooperation_type', 'signed_amount', 'order_id',
    'cooperation_time', 'payback_amount', 'work_status',
  ]
  const changedByHand = SCRAPED_FIELDS.some((k) => {
    if (!(k in patch)) return false
    const a = patch[k] == null ? '' : String(patch[k])
    const b = before[k] == null ? '' : String(before[k])
    return a !== b
  })
  if (changedByHand) patch.is_manual = 1

  updateRow('details', id, patch)

  const after = getRow('details', id)

  // 状态联动：手动把状态改为「已合作」→ 联动客户整体状态
  if (patch.detail_status === '已合作' && before.detail_status !== '已合作') {
    cascadeAndPush(after.brand_name, after.company_name)
  }

  pushAsync('details', after)
  return after
}

export async function deleteDetail(id) {
  deleteRow('details', id)
  return { ok: true }
}

// ===================== 抓取批量入库（复用复投判定） =====================

/**
 * 抓取批量入库：自动去重、非复投直接入库并推送、复投返回给前端确认。
 * @param {Array} rows 已归一化的明细行
 * @returns {Promise<{inserted:number, skipped:number, reinvests:Array}>}
 */
/** 去掉以 _ 开头的临时标记（如 _frameworkPayment）——它们不是 details 表的字段 */
function stripMeta(row) {
  const out = {}
  for (const k of Object.keys(row || {})) {
    if (!k.startsWith('_')) out[k] = row[k]
  }
  return out
}

export async function insertScrapedDetails(rows) {
  const reinvests = []
  let inserted = 0
  let filled = 0
  let skipped = 0

  // 取新值，空值才回退到旧值（0 元也算有效金额）
  const pick = (next, prev) => (next == null || next === '' ? prev : next)

  /**
   * 回款金额覆盖规则：
   *  - 抓取 <= 0          → 不覆盖本地（保护手动填写）
   *  - 本地 <= 0          → 直接用抓取值覆盖
   *  - 两边都有值但不同   → 不动金额，只标记冲突并暂存抓取值
   *  - 两边一致           → 清掉历史冲突标记
   */
  const buildPaybackPatch = (scraped, local, conflict) => {
    const sv = Number(scraped) || 0
    const lv = Number(local) || 0
    if (sv <= 0) return {}
    if (lv <= 0) return { payback_amount: sv, is_payback_conflict: 0, scraped_payback_amount: null }
    if (Math.abs(sv - lv) <= 0.001) {
      return conflict ? { is_payback_conflict: 0, scraped_payback_amount: null } : {}
    }
    return { is_payback_conflict: 1, scraped_payback_amount: sv }
  }

  // 把抓取到的数据补进意向记录：客户公司为空则用抓取到的公司补全
  const buildBackfillPatch = (r, intent) => ({
    company_name: (intent.company_name || '').trim() || r.company_name,
    category: (intent.category || '').trim() || r.category || null,
    signed_amount: pick(r.signed_amount, intent.signed_amount),
    order_id: pick(r.order_id, intent.order_id),
    cooperation_time: pick(r.cooperation_time, intent.cooperation_time),
    cooperation_type: pick(r.cooperation_type, intent.cooperation_type),
    detail_status: '已合作',
    // 任务状态以最新抓取为准（待审核 → 待归档 会变化）
    ...(r.work_status ? { work_status: r.work_status } : {}),
    ...buildPaybackPatch(r.payback_amount, intent.payback_amount, intent.is_payback_conflict),
  })

  for (const r of rows) {
    const dup = getDetailByKey(r.brand_name, r.company_name, r.influencer_name, r.order_id)
    const intent = findIntentDetail(r.brand_name, r.influencer_name)

    // ★ 手动改过的记录：以星 Link 为准，抓取不覆盖（不改任何字段）
    if (dup && dup.is_manual) {
      skipped++
      continue
    }

    // 1) 已有完全重复行 + 存在意向记录 → 合并：把重复行并进意向记录，再删掉重复行
    if (dup && intent && dup.id !== intent.id) {
      mergeDuplicateIntoIntent(dup.id, intent.id, buildBackfillPatch(r, intent))
      const saved = getRow('details', intent.id)
      cascadeAndPush(r.brand_name, r.company_name)
      pushAsync('details', saved)
      filled++
      continue
    }

    // 2) 完全重复（同品牌+公司+博主+订单号）：若库里这些字段还是空的，顺手补全
    //    （历史脏数据合作类型为 null 时，重抓一次就能自动修好）
    if (dup) {
      const patch = {}
      if (!dup.category && r.category) patch.category = r.category
      if (!dup.cooperation_type && r.cooperation_type) patch.cooperation_type = r.cooperation_type
      if (dup.signed_amount == null && r.signed_amount != null) patch.signed_amount = r.signed_amount
      if (!dup.cooperation_time && r.cooperation_time) patch.cooperation_time = r.cooperation_time
      // 🔑 任务状态每次都按最新抓取覆盖（待审核 → 待归档 是流程状态，会变）
      if (r.work_status && r.work_status !== dup.work_status) patch.work_status = r.work_status
      if (r._frameworkPayment) {
        // 年框：按「打款付清子任务」重算 → 金额 / 回款 / 合作时间 都按打款值覆盖
        if (r.cooperation_time) patch.cooperation_time = r.cooperation_time
        if (r.signed_amount != null) patch.signed_amount = r.signed_amount
        if (r.payback_amount != null) {
          patch.payback_amount = Number(r.payback_amount) || 0
          patch.is_payback_conflict = 0
          patch.scraped_payback_amount = null
        }
      } else {
        Object.assign(patch, buildPaybackPatch(r.payback_amount, dup.payback_amount, dup.is_payback_conflict))
      }
      if (Object.keys(patch).length) {
        updateRow('details', dup.id, patch)
        pushAsync('details', getRow('details', dup.id))
        filled++
      } else {
        skipped++
      }
      continue
    }

    // 3) ★ 意向记录自动回填：品牌 + 博主相同、订单号为空、状态不是已合作（公司不参与匹配）
    if (intent) {
      updateRow('details', intent.id, buildBackfillPatch(r, intent))
      const saved = getRow('details', intent.id)
      cascadeAndPush(r.brand_name, r.company_name)
      pushAsync('details', saved)
      filled++
      continue
    }

    // 3) 复投判定：同品牌 + 同客户 + 同博主，且 子订单号不同 且 时间跨度 > 30 天，才算复投。
    //    （同一弹窗里拆出的不同博主 = 不同达人 / 同一时间，绝不会互相判为复投）
    const existing = findReinvestExisting(r.brand_name, r.company_name, r.influencer_name)
    if (
      !r._frameworkPayment && // 年框按打款录的行 = 同一框架合约的分期，不走「复投确认」，直接入库
      existing &&
      (existing.order_id ?? null) !== (r.order_id ?? null) &&
      daysBetween(existing.cooperation_time, r.cooperation_time) > 30
    ) {
      reinvests.push({ row: r, existing })
      continue
    }

    // 4) 正常新增一条已合作记录
    // 新增：抓到的回款无条件落库（不做覆盖判断）
    const { _frameworkPayment: _flag, ...cleanRow } = r
    const id = insertRow('details', {
      ...cleanRow,
      payback_amount: Number(r.payback_amount) || 0,
      is_payback_conflict: 0,
      detail_status: '已合作',
      is_new_cooperation: 0,
    })
    const saved = getRow('details', id)
    if (saved.detail_status === '已合作') cascadeAndPush(r.brand_name, r.company_name)
    pushAsync('details', saved)
    inserted++
  }

  return { inserted, filled, skipped, reinvests }
}

/** 用户确认复投后，把这批复投行按 is_new_cooperation=1 入库 */
export async function confirmReinvestRows(reinvestRows) {
  let inserted = 0
  for (const item of reinvestRows) {
    const r = item.row || item
    if (!r.brand_name || !r.company_name || !r.influencer_name) continue
    if (getDetailByKey(r.brand_name, r.company_name, r.influencer_name, r.order_id)) continue
    const id = insertRow('details', { ...stripMeta(r), detail_status: '已合作', is_new_cooperation: 1 })
    const saved = getRow('details', id)
    if (saved.detail_status === '已合作') cascadeAndPush(r.brand_name, r.company_name)
    pushAsync('details', saved)
    inserted++
  }
  return { inserted }
}

// ===================== 查询 =====================
export const listBrands = () => listRows('brands')
export const listCustomers = () => listRows('customers')
/** 合并 / 重命名博主：把 from 批量改成 to */
export async function renameInfluencer(fromName, toName) {
  const from = String(fromName || '').trim()
  const to = String(toName || '').trim()
  if (!from || !to) throw new Error('原名字和目标名字都不能为空')
  if (from === to) return { updated: 0 }
  const updated = renameInfluencerName(from, to)
  return { updated }
}

/** 确认把抓取到的回款金额覆盖到本地，并清掉冲突标记 */
export async function confirmPayback(id) {
  const row = getRow('details', id)
  if (!row) throw new Error('明细不存在')
  const next = row.scraped_payback_amount == null ? 0 : row.scraped_payback_amount
  confirmPaybackAmount(id)
  return { payback_amount: next }
}

export const listDetails = () => listDetailsSorted()

/* ===== 博主排期（独立记事本，与合作数据无关） ===== */

/** 取某月排期，month 形如 '2026-11' */
export const listSchedules = (month) => listSchedulesByMonth(month)

export async function addSchedule(data) {
  if (!String(data?.influencer_name || '').trim()) throw new Error('博主名称不能为空')
  if (!String(data?.schedule_date || '').trim()) throw new Error('排期日期不能为空')
  return createSchedule(data)
}

export async function editSchedule(id, data) {
  if (!String(data?.influencer_name || '').trim()) throw new Error('博主名称不能为空')
  if (!String(data?.schedule_date || '').trim()) throw new Error('排期日期不能为空')
  return updateSchedule(id, data)
}

export const removeSchedule = (id) => deleteSchedule(id)

/** 跨月份搜索排期 */
export function searchSchedules(keyword) {
  const kw = String(keyword || '').trim()
  if (!kw) return []
  return searchSchedulesByName(kw)
}

/* ===== 博主地址（极简通讯录） ===== */

export const listAddressBook = () => listAddresses()

export async function addAddress(data) {
  if (!String(data?.influencer_name || '').trim()) throw new Error('博主名称不能为空')
  if (!String(data?.address_text || '').trim()) throw new Error('地址详情不能为空')
  return createAddress(data)
}

export async function editAddress(id, data) {
  if (!String(data?.influencer_name || '').trim()) throw new Error('博主名称不能为空')
  if (!String(data?.address_text || '').trim()) throw new Error('地址详情不能为空')
  return updateAddress(id, data)
}

export const removeAddress = (id) => deleteAddress(id)
export const listInfluencers = () => listDistinctInfluencers()
