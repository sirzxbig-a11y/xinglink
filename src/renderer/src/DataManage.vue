<script setup>
import { ref, computed, reactive, onMounted, onUnmounted } from 'vue'
import { store, reloadData, pushLog, pushToast, showReinvest } from './store.js'
import { buildInfluencerOptions, cleanInfluencerName, matchesInfluencer } from './utils/influencer.js'

const DETAIL_STATUSES = ['暂无意向', '低意向-持续触达', '中意向-沟通合作意向', '高意向-选品及询单中', '合同流程中', '已合作', '已终止或搁置']
// 【数据管理】只展示正式合作（及已终止/搁置）的数据
const PAGE_STATUSES = ['已合作', '已终止或搁置']
// 「复投客户」是快捷筛选（is_new_cooperation=1），不是明细状态
const STATUS_TABS = ['全部', ...PAGE_STATUSES, '复投客户', '未回款']
const COOPERATION_TYPES = ['单坑合作', '小专场合作', '共创款', '共创+小专', '线下佣金', '框架合作']

const STATUS_STYLE = {
  已合作: 'ok',
  合同流程中: 'proc',
  '高意向-选品及询单中': 'proc',
  '中意向-沟通合作意向': 'warn',
  '低意向-持续触达': 'warn',
  暂无意向: 'muted',
  已终止或搁置: 'err',
}

const modal = ref(null) // null | 'brand' | 'customer' | 'detail'
const brandForm = ref({ name: '', category: '' })
const customerForm = ref({ brand: '', company: '' })
const detailForm = ref({ brand: '', category: '', company: '', influencer: '', status: '暂无意向', type: '', amount: '', order: '', time: '' })

// ===== 搜索过滤 =====
// 搜索条件存在全局 store 里：切页面/组件销毁后依然保留
const filters = store.dataFilters

// 达人下拉选项（从本地明细里去重得到）
// 下拉选项：先清洗去噪，再把「短名被长名包含」的收敛成主选项
const influencerOptions = computed(() =>
  buildInfluencerOptions((store.details || []).map((d) => d.influencer_name))
)

// 合作类型下拉选项
const typeOptions = computed(() => {
  // 先放全部标准类型（即使当前没数据也能筛到），再补上数据里出现的非标准值
  const set = new Set(COOPERATION_TYPES)
  for (const d of store.details) {
    const t = (d.cooperation_type || '').trim()
    if (t) set.add(t)
  }
  return Array.from(set)
})

const filtered = computed(() => {
  const f = filters
  const c = f.company.trim().toLowerCase()
  const b = f.brand.trim().toLowerCase()
  const o = f.order.trim().toLowerCase()
  const rm = f.remark.trim().toLowerCase()
  const [start, end] = f.dateRange || []
  return store.details.filter((d) => {
    // 页面隔离：只展示正式合作状态的数据
    if (!PAGE_STATUSES.includes(d.detail_status)) return false
    if (c && !(d.company_name || '').toLowerCase().includes(c)) return false
    if (b && !(d.brand_name || '').toLowerCase().includes(b)) return false
    if (o && !(d.order_id || '').toLowerCase().includes(o)) return false
    if (rm && !(d.remark || '').toLowerCase().includes(rm)) return false
    // 选中主选项时用「包含」匹配，等价于 SQL LIKE '%x%'
    if (f.influencer && !matchesInfluencer(d.influencer_name, f.influencer)) return false
    if (f.type && (d.cooperation_type || '').trim() !== f.type) return false
    if (f.status === '复投客户') {
      if (!d.is_new_cooperation) return false
    } else if (f.status === '未回款') {
      // 未回款 = 回款金额为 0 或空（不管状态，直接按金额过滤）
      if (Number(d.payback_amount) > 0) return false
    } else if (f.status !== '全部' && d.detail_status !== f.status) {
      return false
    }
    if (start && end) {
      const t = d.cooperation_time || ''
      if (!t || t < start || t > end) return false
    }
    return true
  })
  // 排序：回款冲突优先 → 合作时间倒序 → 子单号倒序（与爱推广一致）→ id 倒序
  .sort((a, b) => {
    const ca = a.is_payback_conflict ? 1 : 0
    const cb = b.is_payback_conflict ? 1 : 0
    if (ca !== cb) return cb - ca

    const ta = a.cooperation_time || ''
    const tb = b.cooperation_time || ''
    if (ta !== tb) {
      if (!ta) return 1
      if (!tb) return -1
      return tb.localeCompare(ta)
    }

    const oa = a.order_id || ''
    const ob = b.order_id || ''
    if (oa !== ob) {
      if (!oa) return 1 // 没有单号的排后面
      if (!ob) return -1
      return ob.localeCompare(oa)
    }

    return (b.id || 0) - (a.id || 0)
  })
})

const total = computed(() => filtered.value.length)

// ===== 无分页：自然滚动 + 一键回到顶部 =====
const pageEl = ref(null)
const showTop = ref(false)
const collapsed = ref(false) // 搜索区是否收缩

let manualOverride = false // 手动切换后接管（滚回顶部自动解除）
let scrollTimer = null
let lastToggleAt = 0

/**
 * 滞回区间（Hysteresis）+ 冷却：
 *   scrollTop > 200 → 折叠
 *   scrollTop < 50  → 展开
 *   50 ~ 200        → 保持当前状态（绝不切换，消除临界点抖动）
 */
function evaluateCollapse(top) {
  if (manualOverride) {
    if (top < 50) manualOverride = false
    else return
  }
  if (Date.now() - lastToggleAt < 300) return // 切换后 300ms 冷却

  if (top > 200 && !collapsed.value) {
    collapsed.value = true
    lastToggleAt = Date.now()
  } else if (top < 50 && collapsed.value) {
    collapsed.value = false
    lastToggleAt = Date.now()
  }
}

function onScroll(e) {
  const top = e.target?.scrollTop || 0
  showTop.value = top > 300

  // 100ms 防抖：等滚动停顿后再判定，滑动过程不逐帧计算
  if (scrollTimer) clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => evaluateCollapse(top), 100)
}

function toggleFilters() {
  manualOverride = true
  collapsed.value = !collapsed.value
  lastToggleAt = Date.now()
}

function backToTop() {
  pageEl.value?.scrollTo({ top: 0, behavior: 'smooth' })
}

onUnmounted(() => {
  if (scrollTimer) clearTimeout(scrollTimer)
})
// 无分页：列表直接渲染 filtered 全量

// 是否待回款：仅「已合作」且回款为 0 / 空
function isUnpaid(d) {
  return d.detail_status === '已合作' && !(Number(d.payback_amount) > 0)
}

// ===== 回款冲突：确认并覆盖 =====
async function confirmPayback(d) {
  try {
    await window.api.confirmPayback(d.id)
    pushToast('success', '回款金额已覆盖为后台数据')
    await reloadData()
  } catch (e) {
    pushToast('error', '覆盖失败：' + (e?.message || e))
  }
}

// ===== 合并 / 重命名博主 =====
const renameModal = ref(false)
const renameForm = ref({ from: '', to: '' })
const renaming = ref(false)

// 库里全部原始博主名（不清洗，方便看到脏名字）
const rawInfluencerNames = computed(() => {
  const set = new Set()
  for (const d of store.details || []) {
    const n = String(d.influencer_name || '').trim()
    if (n) set.add(n)
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'))
})

function openRename() {
  renameForm.value = { from: '', to: '' }
  renameModal.value = true
}

async function doRename() {
  const from = renameForm.value.from.trim()
  const to = renameForm.value.to.trim()
  if (!from || !to) {
    pushToast('warn', '请选择旧名字并填写标准名字')
    return
  }
  if (from === to) {
    pushToast('warn', '新旧名字相同，无需合并')
    return
  }
  renaming.value = true
  try {
    const r = await window.api.renameInfluencer(from, to)
    pushToast('success', `已把 ${r?.updated ?? 0} 条「${from}」合并为「${to}」`)
    renameModal.value = false
    await reloadData()
  } catch (e) {
    pushToast('error', '合并失败：' + (e?.message || e))
  } finally {
    renaming.value = false
  }
}

// 任务状态配色：已归档/已完成=绿，已取消=灰，其余（待归档/待审核）=橙
function workStatusClass(s) {
  const v = String(s || '')
  if (v === '已归档' || v === '已完成') return 'done'
  if (v === '已取消') return 'cancelled'
  return 'pending'
}

// ===== 一键复制品牌名 =====
async function copyBrand(d) {
  const name = String(d.brand_name || '').trim()
  if (!name) return
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(name)
    } else {
      // 兜底：非安全上下文时用临时 textarea
      const ta = document.createElement('textarea')
      ta.value = name
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    pushToast('success', `✨ 品牌名称「${name}」已复制`)
  } catch (e) {
    pushToast('error', '复制失败：' + (e?.message || e))
  }
}

// ===== 跟进备注：失焦自动保存 =====
const remarkDraft = reactive({})

function remarkValue(d) {
  return remarkDraft[d.id] !== undefined ? remarkDraft[d.id] : (d.remark || '')
}

function onRemarkInput(d, val) {
  remarkDraft[d.id] = val
}

async function saveRemark(d) {
  const draft = remarkDraft[d.id]
  if (draft === undefined) return
  const next = String(draft || '').trim()
  const prev = String(d.remark || '').trim()
  if (next === prev) return
  try {
    await window.api.updateDetail(d.id, { remark: next || null })
    d.remark = next || null
    pushToast('success', '备注已保存')
  } catch (e) {
    pushToast('error', '备注保存失败：' + (e?.message || e))
  }
}

function clearFilters() {
  filters.company = ''
  filters.brand = ''
  filters.order = ''
  filters.influencer = ''
  filters.type = ''
  filters.remark = ''
  filters.dateRange = []
  filters.status = '全部'
}

// ===== 导出 CSV =====
function toCsvCell(v) {
  const s = v == null ? '' : String(v)
  // 含逗号/引号/换行时用双引号包裹并转义内部引号
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

async function exportData() {
  const rows = filtered.value
  if (!rows.length) {
    pushToast('warn', '当前没有可导出的数据')
    return
  }
  const headers = [
    '品牌名称',
    '品类',
    '客户公司',
    '达人名称',
    '合作类型',
    '合作状态',
    '签约金额',
    '订单号',
    '合作时间',
    '是否复投'
  ]
  const lines = [headers.join(',')]
  for (const d of rows) {
    lines.push(
      [
        d.brand_name,
        d.category,
        d.company_name,
        d.influencer_name,
        d.cooperation_type,
        d.detail_status,
        d.signed_amount,
        d.order_id,
        d.cooperation_time,
        d.is_new_cooperation ? '是' : '否'
      ]
        .map(toCsvCell)
        .join(',')
    )
  }
  // 前置 \uFEFF BOM，Excel 打开才不会中文乱码
  const content = '\uFEFF' + lines.join('\r\n')
  const stamp = new Date().toISOString().slice(0, 10)
  const res = await window.api.exportSave({ defaultName: `合作明细-${stamp}.csv`, content })
  if (res?.ok) pushToast('success', `已导出 ${rows.length} 条明细`)
  else if (res?.reason !== 'canceled') pushToast('error', '导出失败：' + (res?.reason || '未知错误'))
}

// 博主下拉选项：与搜索栏使用完全相同的清洗 / 去重 / 短名收敛逻辑
const influencerNames = ref([])

async function loadInfluencers() {
  try {
    // 明细里已有的博主 + 控制台「新建博主」预置的名字，统一走同一套清洗/合并
    const [raw, master] = await Promise.all([
      window.api.listInfluencers(),
      window.api.listInfluencersMaster(),
    ])
    const names = [...(raw || []), ...(master || []).map((m) => m.name)]
    influencerNames.value = buildInfluencerOptions(names)
  } catch {
    influencerNames.value = []
  }
}

onMounted(async () => {
  await reloadData()
  await loadInfluencers()
})

function itemLabel(r) {
  const row = r.row || r
  return `${row.brand_name || ''} / ${row.company_name || ''} / ${row.influencer_name || ''} · ${row.order_id || '无订单号'} · ${row.cooperation_time || ''}`
}

function openModal(name) {
  modal.value = name
  if (name === 'brand') brandForm.value = { name: '', category: '' }
  if (name === 'customer') customerForm.value = { brand: '', company: '' }
  if (name === 'detail') detailForm.value = { brand: '', category: '', company: '', influencer: '', status: '暂无意向', type: '', amount: '', order: '', time: '' }
}

function fmtMoney(n) {
  const v = Number(n)
  if (!Number.isFinite(v)) return '—'
  return '¥' + v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

async function addBrand() {
  try {
    await window.api.createBrand({ brand_name: brandForm.value.name, category: brandForm.value.category || null })
    pushLog('success', '品牌已添加')
    modal.value = null
    await reloadData()
  } catch (e) {
    pushToast('error', '添加品牌失败：' + e)
  }
}

async function addCustomer() {
  try {
    await window.api.createCustomer({ brand_name: customerForm.value.brand, company_name: customerForm.value.company })
    pushLog('success', '客户已添加')
    modal.value = null
    await reloadData()
  } catch (e) {
    pushToast('error', '添加客户失败：' + e)
  }
}

async function addDetail() {
  const data = {
    brand_name: detailForm.value.brand,
    category: detailForm.value.category || null,
    company_name: detailForm.value.company,
    influencer_name: detailForm.value.influencer,
    detail_status: detailForm.value.status,
    cooperation_type: detailForm.value.type || null,
    // 未合作状态（高意向/中意向等）未手填金额时默认 0，避免空值
    signed_amount:
      detailForm.value.amount !== ''
        ? Number(detailForm.value.amount)
        : detailForm.value.status === '已合作'
          ? null
          : 0,
    order_id: detailForm.value.order || null,
    cooperation_time: detailForm.value.time || null,
  }
  try {
    const r = await window.api.createDetail(data)
    if (r?.needConfirm) {
      showReinvest({
        mode: 'manual',
        message: '发现同客户同博主再次合作，是否新起一行作为复投记录？',
        items: [{ label: itemLabel(data) }],
        manualData: data,
      })
      return
    }
    pushLog('success', '明细已添加')
    modal.value = null
    await reloadData()
    await loadInfluencers()
  } catch (e) {
    pushToast('error', '添加明细失败：' + e)
  }
}

async function changeDetailStatus(detail, status) {
  try {
    await window.api.updateDetail(detail.id, { detail_status: status })
    pushLog('success', `明细状态已改为「${status}」${status === '已合作' ? '，已联动客户整体状态' : ''}`)
    await reloadData()
  } catch (e) {
    pushToast('error', '更新失败：' + e)
  }
}

async function removeDetail(detail) {
  try {
    await window.api.deleteDetail(detail.id)
    pushLog('info', '已删除明细')
    await reloadData()
  } catch (e) {
    pushToast('error', '删除失败：' + e)
  }
}

// ===== 点击卡片编辑 =====
const editTarget = ref(null) // 当前正在编辑的那一条明细；null = 未打开
const editForm = ref({
  brand_name: '',
  category: '',
  company_name: '',
  influencer_name: '',
  detail_status: '暂无意向',
  cooperation_type: '',
  signed_amount: '',
  order_id: '',
  cooperation_time: '',
  payback_amount: '',
  remark: ''
})

function openEdit(d) {
  editTarget.value = d
  // 回显：把当前行的所有字段填进表单
  editForm.value = {
    brand_name: d.brand_name || '',
    category: d.category || '',
    company_name: d.company_name || '',
    influencer_name: d.influencer_name || '',
    detail_status: d.detail_status || '暂无意向',
    cooperation_type: d.cooperation_type || '',
    signed_amount: d.signed_amount == null ? '' : String(d.signed_amount),
    order_id: d.order_id || '',
    cooperation_time: d.cooperation_time || '',
    payback_amount: d.payback_amount == null ? '' : String(d.payback_amount),
    remark: d.remark || ''
  }
}

function closeEdit() {
  editTarget.value = null
}

async function saveEdit() {
  if (!editTarget.value) return
  const f = editForm.value
  // 与「新增明细」保持一致：只强制品牌 + 博主，客户公司允许为空
  if (!f.brand_name.trim() || !f.influencer_name.trim()) {
    pushToast('warn', '品牌名称、博主名称不能为空')
    return
  }
  const data = {
    brand_name: f.brand_name.trim(),
    category: f.category.trim() || null,
    company_name: f.company_name.trim(),
    influencer_name: f.influencer_name.trim(),
    detail_status: f.detail_status,
    cooperation_type: f.cooperation_type || null,
    signed_amount: f.signed_amount === '' ? null : Number(f.signed_amount),
    order_id: f.order_id.trim() || null,
    cooperation_time: f.cooperation_time || null,
    payback_amount: f.payback_amount === '' ? 0 : Number(f.payback_amount),
    remark: f.remark.trim() || null
  }
  try {
    await window.api.updateDetail(editTarget.value.id, data)
    closeEdit()
    await reloadData()
    pushToast('success', '修改成功')
  } catch (e) {
    pushToast('error', '保存失败：' + (e?.message || e))
  }
}
</script>

<template>
  <div class="page" ref="pageEl" @scroll.passive="onScroll">
    <div class="page-sticky">
    <header class="page-header glass">
      <div>
        <h1 class="page-title">数据管理</h1>
        <p class="page-sub">共 {{ total }} 条合作明细</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-ghost" @click="openModal('brand')">+ 新增品牌</button>
        <button class="btn btn-ghost" @click="openModal('customer')">+ 新增客户</button>
        <button class="btn btn-ghost" @click="openRename">合并博主名</button>
        <button class="btn btn-primary" @click="openModal('detail')">+ 新增明细</button>
      </div>
    </header>

    <!-- 综合搜索区 -->
    <section class="search-bar glass" :class="{ collapsed }">
      <!-- 第一行：始终显示 -->
      <div class="search-head">
        <div class="search-row-main">
          <div class="search-field">
            <label>商家名称</label>
            <input v-model="filters.company" type="text" placeholder="模糊匹配客户公司" />
          </div>
          <div class="search-field">
            <label>品牌名称</label>
            <input v-model="filters.brand" type="text" placeholder="模糊匹配品牌" />
          </div>
          <div class="search-field">
            <label>任务编号</label>
            <input v-model="filters.order" type="text" placeholder="匹配订单号" />
          </div>
        </div>
        <div class="search-actions">
          <button class="btn btn-search">搜索</button>
          <button class="btn btn-ghost" @click="clearFilters">清空</button>
          <button class="filter-toggle" @click="toggleFilters">
            {{ collapsed ? '展开全部筛选 ∨' : '收起筛选 ∧' }}
          </button>
        </div>
      </div>

      <!-- 可收缩：第二行筛选 + 备注/状态同一行 -->
      <div class="search-extra">
        <div class="search-row-extra">
          <div class="search-field">
            <label>达人名称</label>
            <select v-model="filters.influencer">
              <option value="">全部达人</option>
              <option v-for="n in influencerOptions" :key="n" :value="n">{{ n }}</option>
            </select>
          </div>
          <div class="search-field">
            <label>合作类型</label>
            <select v-model="filters.type">
              <option value="">全部类型</option>
              <option v-for="t in typeOptions" :key="t" :value="t">{{ t }}</option>
            </select>
          </div>
          <div class="search-field">
            <label>创建时间</label>
            <el-date-picker
              v-model="filters.dateRange"
              type="daterange"
              value-format="YYYY-MM-DD"
              range-separator="至"
              start-placeholder="开始日期"
              end-placeholder="结束日期"
              :clearable="true"
              style="width: 100%"
            />
          </div>
        </div>

        <!-- 备注搜索（左 38%）+ 状态快捷按钮（右 62%），同一行平铺 -->
        <div class="search-bottom">
          <div class="search-field search-remark">
            <label>备注搜索</label>
            <input v-model="filters.remark" type="text" placeholder="模糊匹配跟进备注" />
          </div>
          <div class="search-foot">
            <div class="status-tabs">
              <button
                v-for="s in STATUS_TABS"
                :key="s"
                class="status-tab"
                :class="{ active: filters.status === s }"
                @click="filters.status = s"
              >
                {{ s }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
    </div>

    <!-- 全宽列表 -->
    <section v-if="filtered.length" class="list-area">
      <div class="list-head">
        <span>结果 {{ total }} 条</span>
        <div class="list-head-right">
          <button class="btn btn-ghost btn-export" @click="exportData">导出数据</button>
        </div>
      </div>

      <ul class="dlist">
        <li v-for="d in filtered" :key="d.id" class="drow glass" @click="openEdit(d)">
          <div class="drow-main">
          <div class="drow-left">
            <div class="drow-brand">
              <span class="brand-name" title="点击复制" @click.stop="copyBrand(d)">{{ d.brand_name }}</span>
              <span v-if="d.work_status" class="brand-status" :class="workStatusClass(d.work_status)">
                {{ d.work_status }}
              </span>
              <span v-if="d.category" class="brand-category">{{ d.category }}</span>
            </div>
            <div class="drow-sub">
              <template v-if="d.company_name">
                <span>{{ d.company_name }}</span>
                <span class="dot">·</span>
              </template>
              <span>{{ d.order_id || '无订单号' }}</span>
              <span class="dot">·</span>
              <span>{{ d.cooperation_time || '无时间' }}</span>
            </div>

            <div class="drow-remark" @click.stop @mousedown.stop>
              <el-input
                :model-value="remarkValue(d)"
                type="textarea"
                :autosize="{ minRows: 1, maxRows: 4 }"
                placeholder="点击记录跟进情况..."
                @update:model-value="onRemarkInput(d, $event)"
                @blur="saveRemark(d)"
              />
            </div>
          </div>

          <div class="drow-mid">
            <div class="drow-influencer">{{ d.influencer_name }}</div>
            <span v-if="d.cooperation_type" class="tag tag-type">{{ d.cooperation_type }}</span>
          </div>

          <div class="drow-right">
            <div class="drow-money">
              <span class="drow-amount">{{ fmtMoney(d.signed_amount) }}</span>
              <div class="drow-payback-row">
                <span class="drow-payback" :class="{ conflict: d.is_payback_conflict }">
                  回款 {{ fmtMoney(d.payback_amount) }}<template v-if="d.is_payback_conflict"> ⚠️</template>
                </span>
                <span v-if="isUnpaid(d)" class="tag tag-unpaid">待回款</span>
              </div>
            </div>
            <button
              v-if="d.is_payback_conflict"
              class="btn btn-payback"
              @click.stop="confirmPayback(d)"
            >
              确认并覆盖
            </button>
            <span v-if="d.is_new_cooperation" class="tag tag-reinvest">复投</span>
            <span class="badge" :class="STATUS_STYLE[d.detail_status] || 'muted'">{{ d.detail_status }}</span>
            <select :value="d.detail_status" @click.stop @mousedown.stop @change="changeDetailStatus(d, $event.target.value)">
              <option v-for="s in DETAIL_STATUSES" :key="s" :value="s">{{ s }}</option>
            </select>
            <button class="btn btn-danger" @click.stop="removeDetail(d)">删除</button>
          </div>
          </div>
        </li>
      </ul>

    </section>

    <section v-else class="empty glass">
      <div class="empty-emoji">🔍</div>
      <p>没有匹配的数据</p>
      <p class="muted">试试调整搜索条件，或点击右上角「+ 新增明细」</p>
    </section>

    <!-- 合并 / 重命名博主 -->
    <div v-if="renameModal" class="modal-mask" @click.self="renameModal = false">
      <div class="modal glass-strong">
        <div class="modal-head">
          <h3>合并 / 重命名博主</h3>
          <button class="modal-close" @click="renameModal = false">×</button>
        </div>

        <label>要改掉的旧名字（脏数据）</label>
        <select v-model="renameForm.from">
          <option value="">请选择</option>
          <option v-for="n in rawInfluencerNames" :key="n" :value="n">{{ n }}</option>
        </select>

        <label>统一改成（标准名字）</label>
        <input v-model="renameForm.to" type="text" placeholder="例如：鸽鸽" />

        <p class="hint">
          将把「{{ renameForm.from || '?' }}」的全部明细改成「{{ renameForm.to || '?' }}」
        </p>

        <div class="modal-actions">
          <button class="btn btn-ghost" @click="renameModal = false">取消</button>
          <button class="btn btn-primary" :disabled="renaming" @click="doRename">
            {{ renaming ? '处理中…' : '确认合并' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 回到顶部 -->
    <transition name="backtop">
      <button v-if="showTop" class="back-top" title="回到顶部" @click="backToTop">↑</button>
    </transition>

    <!-- 弹窗 -->
    <div v-if="modal" class="modal-mask" @click.self="modal = null">
      <div class="modal glass-strong">
        <div class="modal-head">
          <h3>{{ modal === 'brand' ? '新增品牌' : modal === 'customer' ? '新增客户' : '新增明细' }}</h3>
          <button class="modal-close" @click="modal = null">×</button>
        </div>

        <template v-if="modal === 'brand'">
          <label>品牌名称</label>
          <input v-model="brandForm.name" type="text" placeholder="例如：花西子" />
          <label>品类（可选）</label>
          <input v-model="brandForm.category" type="text" placeholder="例如：美妆" />
          <div class="modal-actions">
            <button class="btn btn-ghost" @click="modal = null">取消</button>
            <button class="btn btn-primary" @click="addBrand">确认添加</button>
          </div>
        </template>

        <template v-else-if="modal === 'customer'">
          <label>品牌名称</label>
          <input v-model="customerForm.brand" type="text" placeholder="例如：花西子" />
          <label>客户公司</label>
          <input v-model="customerForm.company" type="text" placeholder="例如：某某有限公司" />
          <div class="modal-actions">
            <button class="btn btn-ghost" @click="modal = null">取消</button>
            <button class="btn btn-primary" @click="addCustomer">确认添加</button>
          </div>
        </template>

        <template v-else>
          <label>品牌</label>
          <input v-model="detailForm.brand" type="text" placeholder="品牌名称" />
          <label>品类</label>
          <input v-model="detailForm.category" type="text" placeholder="例如：服饰/外套" />
          <label>公司</label>
          <input v-model="detailForm.company" type="text" placeholder="客户公司" />
          <label>博主</label>
          <el-select
            v-model="detailForm.influencer"
            placeholder="搜索或选择博主"
            filterable
            default-first-option
            style="width: 100%"
          >
            <el-option v-for="n in influencerNames" :key="n" :label="n" :value="n" />
          </el-select>
          <div class="form-grid">
            <div>
              <label>状态</label>
              <select v-model="detailForm.status">
                <option v-for="s in DETAIL_STATUSES" :key="s" :value="s">{{ s }}</option>
              </select>
            </div>
            <div>
              <label>合作类型</label>
              <select v-model="detailForm.type">
                <option value="">未分类</option>
                <option v-for="t in COOPERATION_TYPES" :key="t" :value="t">{{ t }}</option>
              </select>
            </div>
          </div>
          <div class="form-grid">
            <div>
              <label>签约金额</label>
              <input v-model="detailForm.amount" type="number" placeholder="0" />
            </div>
            <div>
              <label>订单号</label>
              <input v-model="detailForm.order" type="text" placeholder="订单号" />
            </div>
          </div>
          <label>合作时间</label>
          <input v-model="detailForm.time" type="date" />
          <div class="modal-actions">
            <button class="btn btn-ghost" @click="modal = null">取消</button>
            <button class="btn btn-primary" @click="addDetail">确认添加</button>
          </div>
        </template>
      </div>
    </div>

    <!-- 点击卡片 → 编辑明细弹窗 -->
    <div v-if="editTarget" class="modal-mask" @click.self="closeEdit">
      <div class="modal glass-strong edit-modal">
        <div class="modal-head">
          <h3>编辑合作明细</h3>
          <button class="modal-close" @click="closeEdit">×</button>
        </div>

        <div class="form-grid">
          <div>
            <label>品牌名称</label>
            <input v-model="editForm.brand_name" type="text" placeholder="品牌名称" />
          </div>
          <div>
            <label>品类</label>
            <input v-model="editForm.category" type="text" placeholder="例如：服饰/外套" />
          </div>
          <div>
            <label>客户公司</label>
            <input v-model="editForm.company_name" type="text" placeholder="客户公司" />
          </div>
          <div>
            <label>博主名称</label>
            <input v-model="editForm.influencer_name" type="text" placeholder="博主名称" />
          </div>
          <div>
            <label>明细状态</label>
            <select v-model="editForm.detail_status">
              <option v-for="s in DETAIL_STATUSES" :key="s" :value="s">{{ s }}</option>
            </select>
          </div>
          <div>
            <label>合作类型</label>
            <select v-model="editForm.cooperation_type">
              <option value="">未分类</option>
              <option v-for="t in COOPERATION_TYPES" :key="t" :value="t">{{ t }}</option>
            </select>
          </div>
          <div>
            <label>签约金额</label>
            <input v-model="editForm.signed_amount" type="number" placeholder="0" />
          </div>
          <div>
            <label>订单号</label>
            <input v-model="editForm.order_id" type="text" placeholder="订单号" />
          </div>
          <div>
            <label>合作时间</label>
            <input v-model="editForm.cooperation_time" type="date" />
          </div>
          <div>
            <label>回款金额</label>
            <input v-model="editForm.payback_amount" type="number" placeholder="0" />
          </div>
        </div>

        <!-- 跟进备注：单独占满一整行 -->
        <label>跟进备注</label>
        <el-input
          v-model="editForm.remark"
          type="textarea"
          :rows="3"
          placeholder="记录跟进情况、客户偏好、下次沟通要点…"
          style="width: 100%"
        />

        <div class="modal-actions">
          <button class="btn btn-ghost" @click="closeEdit">取消</button>
          <button class="btn btn-primary" @click="saveEdit">保存</button>
        </div>
      </div>
    </div>

  </div>
</template>
