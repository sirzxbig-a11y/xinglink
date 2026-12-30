/**
 * 全局共享状态与动作（跨页面：数据管理 / 控制台 / 仪表盘）。
 * 用模块级 reactive 对象做轻量 store，避免组件间 prop 层层传递。
 */
import { reactive, watch } from 'vue'

// 控制台页左侧留白宽度（px），须与 main/index.js 的 DEFAULT_BROWSER_LEFT 一致
export const BROWSER_LEFT = 620

// 搜索条件默认值
const DATA_FILTER_DEFAULTS = {
  company: '',
  brand: '',
  order: '',
  influencer: '',
  type: '',
  remark: '',
  dateRange: [],
  status: '全部',
}
const INTENT_FILTER_DEFAULTS = { ...DATA_FILTER_DEFAULTS, status: '高意向-选品及询单中' }

/** 从 localStorage 恢复搜索条件（App 重启 / 页面刷新后仍保留） */
function loadFilters(key, defaults) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return { ...defaults, dateRange: [] }
    const saved = JSON.parse(raw)
    return {
      ...defaults,
      ...saved,
      dateRange: Array.isArray(saved?.dateRange) ? saved.dateRange : [],
    }
  } catch {
    return { ...defaults, dateRange: [] }
  }
}

export const store = reactive({
  view: 'intent', // 默认首页：意向跟进 | 'data' | 'console' | 'dashboard'
  busy: false,
  toast: null,
  statusLog: [],
  lastResult: null,
  brands: [],
  customers: [],
  details: [],
  account: '',
  password: '',
  // 飞书排期配置（单向拉取）
  feishu: { appId: '', appSecret: '', appToken: '', tableId: '' },
  // 排期数据版本号：飞书同步完成后 +1，Schedule.vue 监听它刷新日历
  scheduleVersion: 0,
  // 搜索条件持久化：切页面不丢，落盘到 localStorage（只有点「清空」才重置）
  dataFilters: loadFilters('bi_dataFilters', DATA_FILTER_DEFAULTS),
  intentFilters: loadFilters('bi_intentFilters', INTENT_FILTER_DEFAULTS),
  reinvest: {
    visible: false,
    mode: 'manual', // 'manual' | 'scrape'
    message: '',
    items: [],
    manualData: null,
    reinvestRows: [],
  },
})

// 搜索条件一变就落盘（deep 监听对象内部字段）
watch(
  () => store.dataFilters,
  (v) => {
    try {
      localStorage.setItem('bi_dataFilters', JSON.stringify(v))
    } catch (e) {
      /* ignore */
    }
  },
  { deep: true }
)
watch(
  () => store.intentFilters,
  (v) => {
    try {
      localStorage.setItem('bi_intentFilters', JSON.stringify(v))
    } catch (e) {
      /* ignore */
    }
  },
  { deep: true }
)

let toastTimer = null
let offStatus = null

export function pushLog(type, message) {
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  store.statusLog.unshift({ type, message, time })
  if (store.statusLog.length > 300) store.statusLog.pop()
}

export function pushToast(type, message) {
  store.toast = { type, message }
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (store.toast = null), 4000)
}

function itemLabel(r) {
  const row = r.row || r
  const type = row.cooperation_type ? `【${row.cooperation_type}】` : ''
  return `${row.brand_name || ''} / ${row.company_name || ''} / ${row.influencer_name || ''} ${type}· ${row.order_id || '无订单号'} · ${row.cooperation_time || ''}`
}

/** 复投弹窗出现时隐藏浏览器；隐藏后按当前视图恢复浏览器可见性 */
export function showReinvest(obj) {
  window.api.setBrowser(false)
  store.reinvest = { visible: true, mode: 'manual', message: '', items: [], manualData: null, reinvestRows: [], ...obj }
}

function applyBrowserForView() {
  if (store.view === 'console') window.api.setBrowser(true, BROWSER_LEFT)
  else window.api.setBrowser(false)
}

export function hideReinvest() {
  store.reinvest.visible = false
  applyBrowserForView()
}

export function setView(v) {
  store.view = v
  applyBrowserForView()
  if (v === 'intent' || v === 'data' || v === 'console') reloadData()
}

export async function reloadData() {
  try {
    const [b, c, d] = await Promise.all([
      window.api.listBrands(),
      window.api.listCustomers(),
      window.api.listDetails(),
    ])
    store.brands = b
    store.customers = c
    store.details = d
  } catch (e) {
    /* ignore */
  }
}

export async function onReinvestConfirm() {
  try {
    // JSON 深拷贝成纯对象，避免把 Vue 响应式 Proxy 传给 IPC 导致“An object could not be cloned”
    if (store.reinvest.mode === 'manual') {
      const payload = JSON.parse(JSON.stringify(store.reinvest.manualData))
      await window.api.createDetail(payload, { confirmedReinvest: true })
    } else {
      const rows = JSON.parse(JSON.stringify(store.reinvest.reinvestRows))
      const res = await window.api.confirmReinvest(rows)
      if (res && res.ok === false) throw new Error(res.message || '复投入库失败')
    }
    pushLog('success', '复投记录已入库（is_new_cooperation = 1）')
  } catch (e) {
    pushToast('error', '操作失败：' + e)
  }
  hideReinvest()
  await reloadData()
}

export function onReinvestCancel() {
  const mode = store.reinvest.mode
  hideReinvest()
  if (mode === 'scrape') pushLog('warn', '已取消复投确认，相关记录未入库')
}

/** 订阅主进程推送（抓取状态 / 复投检测 / 错误） */
export function initStatusSubscription() {
  offStatus = window.api.onStatus((data) => {
    if (data?.message) pushLog(data.type || 'info', data.message)
    if (data?.type === 'error') pushToast('error', data.message)
    if (data?.type === 'reinvest') {
      const rows = data.result?.reinvests || []
      showReinvest({
        mode: 'scrape',
        message: data.message,
        items: rows.map((r) => ({ label: itemLabel(r) })),
        reinvestRows: rows,
      })
    }
    if (data?.result && data?.type !== 'reinvest') store.lastResult = data.result
  })
}

export function disposeStatusSubscription() {
  offStatus?.()
  clearTimeout(toastTimer)
}
