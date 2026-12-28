<script setup>
import { ref, computed, onMounted } from 'vue'
import { pushToast } from './store.js'

const data = ref(null)
const loading = ref(false)
const editingTarget = ref(false)
const targetDraft = ref('')

const bimonth = computed(
  () =>
    data.value?.bimonth || {
      start: '',
      end: '',
      label: '',
      currentAmount: 0,
      target: 0,
      percent: 0,
    }
)
const week = computed(
  () =>
    data.value?.week || {
      last: { text: '', range: '' },
      this: { text: '', range: '' },
      clients: [],
      total: {
        lastAmount: 0,
        lastOrders: 0,
        thisAmount: 0,
        thisOrders: 0,
        totalAmount: 0,
      },
    }
)
const bloggers = computed(() => data.value?.bloggers || [])
const amounts = computed(
  () =>
    data.value?.amounts || {
      nonFrame: 0,
      offline: 0,
      nonFrameNonOffline: 0,
      valueAdd: 0,
      frame: 0,
    }
)

function fmtMoney(v) {
  const n = Number(v) || 0
  return '¥' + n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })
}

async function load() {
  loading.value = true
  try {
    data.value = await window.api.getBiMonthData()
  } catch (e) {
    pushToast('error', '加载失败：' + (e?.message || e))
  } finally {
    loading.value = false
  }
}

function startEditTarget() {
  targetDraft.value = String(bimonth.value.target || 0)
  editingTarget.value = true
}

async function saveTarget() {
  const n = Number(targetDraft.value)
  if (!Number.isFinite(n) || n < 0) {
    pushToast('warn', '目标金额必须是不小于 0 的数字')
    return
  }
  try {
    await window.api.setBiMonthTarget(n)
    editingTarget.value = false
    pushToast('success', '双月目标已保存')
    await load()
  } catch (e) {
    pushToast('error', '保存失败：' + (e?.message || e))
  }
}

// 金额 → 万元，保留两位小数
function wan(v) {
  const n = Number(v) || 0
  return `${(n / 10000).toFixed(2)}W`
}

/** 按模板拼战报文案 */
function buildReport() {
  const bm = bimonth.value
  const wk = week.value
  const am = amounts.value

  const [, sm] = (bm.start || '').split('-')
  const [, em] = (bm.end || '').split('-')
  const monthText = sm && em ? `${Number(sm)}-${Number(em)}月` : ''

  const at = (i) => wan(bloggers.value[i]?.amount ?? 0)

  // 战报口径：上下名不再单列，并入「其他红人」
  // bloggers 顺序：[绒耳朵儿, 尹建国, 笑笑同学, 上下名, 其他博主]
  const otherAmount =
    (bloggers.value[4]?.amount ?? 0) + (bloggers.value[3]?.amount ?? 0)

  return [
    `${monthText}直播签约目标：${wan(bm.target)}`,
    `商家数：${bm.companies ?? 0}家`,
    `上周签约金额：${wan(wk.total?.amount ?? 0)}`,
    `上周签约商家数：${wk.total?.companies ?? 0}家`,
    `签约目标完成度：${bm.percent ?? 0}%`,
    `截至目前签约金额：${wan(bm.currentAmount)}`,
    `仅增值服务费：${wan(am.valueAdd)}`,
    `年框金额：${wan(am.frame)}`,
    `线下佣金：${wan(am.offline)}`,
    `【绒耳朵】已签约金额：${at(0)}`,
    `【尹建国】已签约金额：${at(1)}`,
    `【笑笑同学】已签约金额：${at(2)}`,
    `其他红人：${wan(otherAmount)}`,
  ].join('\n')
}

async function copyReport() {
  if (!data.value) {
    pushToast('warn', '数据还没加载完')
    return
  }
  const text = buildReport()
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    pushToast('success', '✅ 战报文案已复制')
  } catch (e) {
    pushToast('error', '复制失败：' + (e?.message || e))
  }
}

// 复制客户明细：scope='last' 只复制上周，scope='this' 只复制本周
/** 排序跟上方表格一致：先按品牌在表里的行序，再按子单号倒序 */
function sortByBrandOrder(rows) {
  const brandOrder = new Map()
  ;(week.value.clients || []).forEach((c, i) => brandOrder.set(c.brand, i))
  return rows.slice().sort((a, b) => {
    const ka = String(a.brand_name || '(空)')
    const kb = String(b.brand_name || '(空)')
    const ia = brandOrder.has(ka) ? brandOrder.get(ka) : 9999
    const ib = brandOrder.has(kb) ? brandOrder.get(kb) : 9999
    if (ia !== ib) return ia - ib
    return String(b.order_id || '').localeCompare(String(a.order_id || ''))
  })
}

async function copyClients(scope = 'last') {
  const label = scope === 'this' ? '本周' : '上周'
  // 按「每条子单」输出：同品牌有多条子单时，金额会拆成多行（表格仍按品牌合并展示）
  const rows = (scope === 'this' ? week.value.thisDetails : week.value.lastDetails) || []
  if (!rows.length) {
    pushToast('warn', `${label}暂无客户数据`)
    return
  }

  const sorted = sortByBrandOrder(rows)
  const num = (v) => {
    const n = Number(v) || 0
    return Number.isInteger(n) ? String(n) : n.toFixed(2)
  }
  // 表格行格式：平台 | 品牌 | 合作形式(留空) | 金额 | 25% | 子单号
  const text = sorted
    .map((r) =>
      [
        '小红书',
        String(r.brand_name || '').trim(),
        '',
        num(r.signed_amount),
        '25%',
        String(r.order_id || '').trim(),
      ].join('\t')
    )
    .join('\n')

  try {
    await writeClipboard(text)
    pushToast('success', `✅ ${label}客户明细已复制（${sorted.length} 条）`)
  } catch (e) {
    pushToast('error', '复制失败：' + (e?.message || e))
  }
}

// 复制子任务明细：每行「品牌名 + 子单号」
async function copySubtasks(scope = 'last') {
  const label = scope === 'this' ? '本周' : '上周'
  const rows = (scope === 'this' ? week.value.thisDetails : week.value.lastDetails) || []

  // 跳过没有子单号的记录
  const valid = rows.filter((r) => String(r.order_id || '').trim())

  if (!valid.length) {
    pushToast('warn', `${label}暂无子任务明细`)
    return
  }

  const sorted = sortByBrandOrder(valid)

  const text = sorted
    .map((r) => `${String(r.brand_name || '').trim()}\t${String(r.order_id).trim()}`)
    .join('\n')

  try {
    await writeClipboard(text)
    pushToast('success', `✅ ${label}子任务已复制（${valid.length} 条）`)
  } catch (e) {
    pushToast('error', '复制失败：' + (e?.message || e))
  }
}

/** 统一的剪贴板写入（带 execCommand 兜底） */
async function writeClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  document.execCommand('copy')
  document.body.removeChild(ta)
}

onMounted(load)
</script>

<template>
  <div class="page bimonth-page">
    <div class="page-sticky">
      <header class="page-header glass">
        <div>
          <h2 class="page-title">双月数据</h2>
          <p class="page-sub">
            当前双月 {{ bimonth.start }} ~ {{ bimonth.end }} · 上周 {{ week.text }}（{{ week.range }}）
          </p>
        </div>
        <div class="page-actions">
          <button class="btn btn-ghost" :disabled="loading" @click="load">
            {{ loading ? '刷新中…' : '刷新' }}
          </button>
          <button class="btn btn-primary btn-copy-report" title="按模板拼接并复制战报文案" @click="copyReport">
            <span class="copy-icon">⧉</span>
            一键复制战报
          </button>
        </div>
      </header>
    </div>

    <!-- 第一排：目标进度（左 350px） + 上周签约客户（右 flex:1） -->
    <div class="bim-row">
      <!-- 模块一：双月目标进度 -->
      <section class="bim-card glass bim-left">
      <h3 class="bim-title">双月目标进度</h3>
      <div class="ring-wrap">
        <div class="ring" :style="{ '--pct': bimonth.percent }">
          <div class="ring-inner">
            <span class="ring-pct">{{ bimonth.percent }}%</span>
          </div>
        </div>
      </div>
      <div class="ring-meta">
        <span class="ring-current">{{ fmtMoney(bimonth.currentAmount) }}</span>
        <span class="ring-sep">|</span>
        <span class="ring-target">
          目标 {{ fmtMoney(bimonth.target) }}
          <button class="icon-btn" title="修改目标金额" @click="startEditTarget">✎</button>
        </span>
      </div>
      <div v-if="editingTarget" class="target-edit">
        <input
          v-model="targetDraft"
          type="number"
          min="0"
          placeholder="目标金额"
          @keyup.enter="saveTarget"
        />
        <button class="btn btn-primary" @click="saveTarget">保存</button>
        <button class="btn btn-ghost" @click="editingTarget = false">取消</button>
      </div>
    </section>

      <!-- 模块二：上周签约客户 -->
      <section class="bim-card glass bim-right">
      <div class="bim-head">
        <h3 class="bim-title">上周 / 本周签约客户</h3>
        <span class="bim-sub">
          上周 {{ week.last.text }} {{ week.last.range }} · 本周 {{ week.this.text }} {{ week.this.range }}
        </span>
        <div class="bim-head-actions">
          <button class="btn-link" title="只复制上周的品牌与金额" @click="copyClients('last')">
            复制上周
          </button>
          <button class="btn-link" title="只复制本周的品牌与金额" @click="copyClients('this')">
            复制本周
          </button>
          <button class="btn-link" title="复制上周每条子单（品牌 + 子单号）" @click="copySubtasks('last')">
            复制上周子任务
          </button>
          <button class="btn-link" title="复制本周每条子单（品牌 + 子单号）" @click="copySubtasks('this')">
            复制本周子任务
          </button>
        </div>
      </div>
      <div class="table-wrap">
        <table class="bim-table">
          <thead>
            <tr>
              <th>品牌名称</th>
              <th class="num">上周金额<br /><span class="th-sub">{{ week.last.text }}</span></th>
              <th class="num">上周单量</th>
              <th class="num">本周金额<br /><span class="th-sub">{{ week.this.text }}</span></th>
              <th class="num">本周单量</th>
              <th class="num">总计</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in week.clients" :key="c.brand">
              <td>{{ c.brand }}</td>
              <td class="num">{{ c.lastOrders ? fmtMoney(c.lastAmount) : '—' }}</td>
              <td class="num">{{ c.lastOrders || '—' }}</td>
              <td class="num">{{ c.thisOrders ? fmtMoney(c.thisAmount) : '—' }}</td>
              <td class="num">{{ c.thisOrders || '—' }}</td>
              <td class="num">{{ fmtMoney(c.amount) }}</td>
            </tr>
            <tr v-if="!week.clients.length">
              <td colspan="6" class="empty-cell">近两周暂无已合作数据</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td>总计</td>
              <td class="num">{{ fmtMoney(week.total.lastAmount) }}</td>
              <td class="num">{{ week.total.lastOrders }}</td>
              <td class="num">{{ fmtMoney(week.total.thisAmount) }}</td>
              <td class="num">{{ week.total.thisOrders }}</td>
              <td class="num">{{ fmtMoney(week.total.totalAmount) }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    </div>

    <!-- 模块三：博主双月签约金额 -->
    <section class="bim-card glass">
      <h3 class="bim-title">博主双月签约金额</h3>
      <div class="metric-grid">
        <div v-for="b in bloggers" :key="b.name" class="metric" :class="{ other: b.other }">
          <span class="metric-name">{{ b.name }}</span>
          <span class="metric-value">{{ fmtMoney(b.amount) }}</span>
        </div>
      </div>
    </section>

    <!-- 模块四：3 个特定金额 -->
    <section class="bim-card glass">
      <h3 class="bim-title">特定金额</h3>
      <div class="metric-grid three">
        <div class="metric">
          <span class="metric-name">仅增值服务费</span>
          <span class="metric-value">{{ fmtMoney(amounts.valueAdd) }}</span>
        </div>
        <div class="metric">
          <span class="metric-name">年框金额</span>
          <span class="metric-value">{{ fmtMoney(amounts.frame) }}</span>
        </div>
        <div class="metric">
          <span class="metric-name">线下佣金</span>
          <span class="metric-value">{{ fmtMoney(amounts.offline) }}</span>
        </div>
      </div>
    </section>
  </div>
</template>
