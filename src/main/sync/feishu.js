/**
 * 飞书多维表格：单向拉取（只读，不推送）。
 *
 * 只服务于「博主排期」：把飞书表里的排期记录同步到本地 schedules 表。
 * 本地 -> 飞书 的推送能力已彻底移除，本模块不会写飞书。
 */
import { getSetting, setSetting, replaceAllSchedules } from '../db/index.js'

const KEYS = {
  appId: 'feishu_app_id',
  appSecret: 'feishu_app_secret',
  appToken: 'feishu_app_token',
  tableId: 'feishu_schedule_table_id',
}

/** 读取飞书配置 */
export function getFeishuConfig() {
  return {
    appId: getSetting(KEYS.appId) ?? '',
    appSecret: getSetting(KEYS.appSecret) ?? '',
    appToken: getSetting(KEYS.appToken) ?? '',
    tableId: getSetting(KEYS.tableId) ?? '',
  }
}

/** 保存飞书配置 */
export function saveFeishuConfig(cfg = {}) {
  setSetting(KEYS.appId, String(cfg.appId ?? '').trim())
  setSetting(KEYS.appSecret, String(cfg.appSecret ?? '').trim())
  setSetting(KEYS.appToken, String(cfg.appToken ?? '').trim())
  setSetting(KEYS.tableId, String(cfg.tableId ?? '').trim())
  return { ok: true }
}

/** 飞书字段 -> 纯文本 */
function toText(v) {
  if (v == null) return ''
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) return v.map(toText).filter(Boolean).join('')
  if (typeof v === 'object') {
    if (typeof v.text === 'string') return v.text.trim()
    if (typeof v.name === 'string') return v.name.trim()
  }
  return ''
}

function msToDate(ms) {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 毫秒时间戳 / 日期字符串 -> YYYY-MM-DD */
export function toDateStr(v) {
  if (v == null || v === '') return ''
  if (typeof v === 'string') {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (m) return `${m[1]}-${m[2]}-${m[3]}`
    const n = Number(v)
    if (Number.isFinite(n) && n > 1e11) return msToDate(n)
    return ''
  }
  if (typeof v === 'number') return msToDate(v)
  return ''
}

/** 获取 tenant_access_token */
async function fetchTenantToken(appId, appSecret) {
  const res = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  })
  const json = await res.json().catch(() => ({}))
  if (json.code !== 0 || !json.tenant_access_token) {
    throw new Error(`获取 tenant_access_token 失败：${json.msg || `HTTP ${res.status}`}`)
  }
  return json.tenant_access_token
}

/** 分页读取全部记录 */
async function listAllRecords(appToken, tableId, token) {
  const items = []
  let pageToken = ''
  for (let i = 0; i < 50; i++) {
    const url = new URL(
      `https://open.feishu.cn/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records`
    )
    url.searchParams.set('page_size', '500')
    if (pageToken) url.searchParams.set('page_token', pageToken)

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    })
    const json = await res.json().catch(() => ({}))
    if (json.code !== 0) {
      throw new Error(`读取多维表格记录失败：${json.msg || `HTTP ${res.status}`}`)
    }
    const data = json.data || {}
    if (Array.isArray(data.items)) items.push(...data.items)
    if (!data.has_more || !data.page_token) break
    pageToken = data.page_token
  }
  return items
}

/**
 * 同步飞书排期到本地。
 * 去重键：influencer_name + schedule_date
 *   - 已存在 → 更新备注
 *   - 不存在 → 新增
 */
export async function syncScheduleFromFeishu() {
  const cfg = getFeishuConfig()
  if (!cfg.appId || !cfg.appSecret) throw new Error('请先填写 App ID / App Secret')
  if (!cfg.appToken || !cfg.tableId) throw new Error('请先填写 App Token / Table ID')

  const token = await fetchTenantToken(cfg.appId, cfg.appSecret)
  const records = await listAllRecords(cfg.appToken, cfg.tableId, token)

  // 全量覆盖策略：先用飞书数据组装出完整列表，再一次性「清空 + 批量写入」
  // （本地手动新增的排期也会被清掉，这是预期行为）
  const rows = []
  let skipped = 0
  const details = []

  for (const rec of records) {
    const f = rec.fields || {}
    const name = toText(f['博主名称'])
    const date = toDateStr(f['直播时间'])
    const remark = toText(f['备注'])

    if (!name || !date) {
      skipped++
      details.push({
        ok: false,
        reason: !name ? '博主名称为空' : '直播时间无效',
        raw: { name, date },
      })
      continue
    }

    rows.push({ influencer_name: name, schedule_date: date, remark })
  }

  const { count } = replaceAllSchedules(rows)

  return { inserted: count, updated: 0, skipped, total: records.length, details }
}
