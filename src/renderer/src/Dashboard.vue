<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import VChart from './components/VChart.vue'
import { pushToast } from './store.js'

/** 根据当前系统时间算出所在双月（如 11 月 → '11-12'，1 月 → '01-02'） */
function currentBiMonthValue(now = new Date()) {
  const m = now.getMonth() + 1
  const start = m % 2 === 0 ? m - 1 : m // 奇数月为起点
  return `${String(start).padStart(2, '0')}-${String(start + 1).padStart(2, '0')}`
}

// 默认进入仪表盘就展示「当前双月」的数据
const timeType = ref('bi_month')
const timeValue = ref(currentBiMonthValue())
const data = ref(null)
const loading = ref(false)
const drawer = ref({ visible: false, title: '', rows: [], loading: false })
const reinvestDrawer = ref({ visible: false, rows: [], loading: false })
const activeTab = ref('blogger') // 'blogger' | 'company'

// 第一级：时间维度
const TIME_TYPE_OPTIONS = [
  { label: '周', value: 'week' },
  { label: '月', value: 'month' },
  { label: '双月', value: 'bi_month' },
  { label: '半年', value: 'half' },
  { label: '年', value: 'year' }
]

// 第二级：每个维度下的具体时间段
const TIME_VALUE_OPTIONS = {
  week: [
    { label: '本周', value: 'this' },
    { label: '上周', value: 'last' },
    { label: '上上周', value: 'before_last' },
    { label: '近 4 周', value: 'last_4w' }
  ],
  month: [
    { label: '本月', value: 'this' },
    { label: '上月', value: 'last' },
    ...Array.from({ length: 12 }, (_, i) => ({ label: `${i + 1} 月`, value: i + 1 }))
  ],
  bi_month: [
    { label: '1-2 月', value: '01-02' },
    { label: '3-4 月', value: '03-04' },
    { label: '5-6 月', value: '05-06' },
    { label: '7-8 月', value: '07-08' },
    { label: '9-10 月', value: '09-10' },
    { label: '11-12 月', value: '11-12' }
  ],
  half: [
    { label: '1-6 月（上半年）', value: 'H1' },
    { label: '7-12 月（下半年）', value: 'H2' }
  ],
  year: [
    { label: '本年度至今', value: 'this' },
    { label: '去年全年', value: 'last' }
  ]
}

const timeValueOptions = computed(() => TIME_VALUE_OPTIONS[timeType.value] || [])

const PALETTE = ['#2563eb', '#16a34a', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#84cc16']

function fmt(n) {
  const v = Number(n || 0)
  return '¥' + v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

async function load() {
  loading.value = true
  try {
    data.value = await window.api.getDashboard(timeType.value, timeValue.value)
  } catch (e) {
    data.value = null
  } finally {
    loading.value = false
  }
}
onMounted(load)

// 切换「周/月/双月/半年/年」时，重置时间段并重新加载
// 切到「双月」时自动选中当前所在的双月区间
watch(timeType, (t) => {
  timeValue.value =
    t === 'bi_month' ? currentBiMonthValue() : TIME_VALUE_OPTIONS[t]?.[0]?.value
  load()
})

const pieOption = computed(() => ({
  tooltip: { trigger: 'item', formatter: '{b}：{c} 单（{d}%）' },
  legend: { bottom: 0, type: 'scroll' },
  color: PALETTE,
  series: [
    {
      type: 'pie',
      radius: ['40%', '66%'],
      center: ['50%', '45%'],
      label: { formatter: '{b}\n{d}%', fontSize: 12, color: '#374151' },
      labelLine: { length: 10, length2: 8 },
      data: (data.value?.cooperationType || []).map((d) => ({ name: d.type, value: d.count }))
    }
  ]
}))

const barOption = computed(() => ({
  tooltip: {
    trigger: 'axis',
    formatter: (p) => {
      const it = p[0]
      const c = data.value?.category?.find((x) => x.category === it.name)
      return `${it.name}<br/>金额：${fmt(it.value)}<br/>单量：${c?.count ?? 0}`
    }
  },
  grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
  xAxis: {
    type: 'category',
    data: (data.value?.category || []).map((d) => d.category),
    axisLabel: { interval: 0, rotate: 28, fontSize: 11, color: '#6b7280' }
  },
  yAxis: { type: 'value', axisLabel: { formatter: (v) => (v >= 10000 ? v / 10000 + '万' : v), fontSize: 11 } },
  series: [
    {
      type: 'bar',
      barMaxWidth: 44,
      data: (data.value?.category || []).map((d) => d.amount),
      itemStyle: { color: '#2563eb', borderRadius: [6, 6, 0, 0] }
    }
  ]
}))

function openDetails(dimension, value, title) {
  drawer.value = { visible: true, title, rows: [], loading: true }
  window.api
    .getDashboardDetails(timeType.value, timeValue.value, dimension, value)
    .then((rows) => (drawer.value.rows = rows || []))
    .catch(() => (drawer.value.rows = []))
    .finally(() => (drawer.value.loading = false))
}
function onPieClick(p) {
  openDetails('cooperation_type', p.name, `合作类型：${p.name}`)
}
function onBarClick(p) {
  openDetails('category', p.name, `品类：${p.name}`)
}
function onBloggerClick(row) {
  openDetails('influencer', row.name, `博主：${row.name}`)
}
function onCompanyClick(row) {
  openDetails('company', row.name, `商家：${row.name}`)
}
function onBrandClick(row) {
  openDetails('brand', row.name, `品牌：${row.name}`)
}

// ===== 导出当前 Tab 的聚合明细（CSV，Excel 可直接打开） =====
function toCsvCell(v) {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const EXPORT_DEFS = {
  blogger: {
    label: '博主排行',
    headers: ['博主', '合作家数', '复投客户数', '总签约金额', '主要签约品类'],
    pick: (r) => [r.name, r.brandCount, r.reinvestCount, r.totalAmount, r.topCategory]
  },
  company: {
    label: '商家明细',
    headers: ['商家名称', '合作品牌数', '合作单量', '合作达人数', '总签约金额'],
    pick: (r) => [r.name, r.brandCount, r.orderCount, r.influencerCount, r.totalAmount]
  },
  brand: {
    label: '品牌明细',
    headers: ['品牌名称', '合作商家数', '合作单量', '合作达人数', '总签约金额'],
    pick: (r) => [r.name, r.companyCount, r.orderCount, r.influencerCount, r.totalAmount]
  }
}

async function exportTab() {
  const def = EXPORT_DEFS[activeTab.value]
  if (!def) return
  const rows =
    (activeTab.value === 'blogger'
      ? data.value?.bloggers
      : activeTab.value === 'company'
        ? data.value?.companies
        : data.value?.brands) || []

  if (!rows.length) {
    pushToast('warn', '当前表格没有可导出的数据')
    return
  }

  const lines = [def.headers.join(',')]
  for (const r of rows) lines.push(def.pick(r).map(toCsvCell).join(','))
  // 前置 BOM，Excel 打开不乱码
  const content = '\uFEFF' + lines.join('\r\n')

  const range = data.value?.range ? `${data.value.range.start}_${data.value.range.end}` : '全部'
  const res = await window.api.exportSave({
    defaultName: `${def.label}-${range}.csv`,
    content
  })
  if (res?.ok) pushToast('success', `已导出 ${rows.length} 条${def.label}`)
  else if (res?.reason !== 'canceled') pushToast('error', '导出失败：' + (res?.reason || '未知错误'))
}

// ===== 复投客户明细（点击「复投客户数」卡片打开） =====
async function openReinvest() {
  reinvestDrawer.value = { visible: true, rows: [], loading: true }
  try {
    reinvestDrawer.value.rows = (await window.api.getReinvestCustomers(timeType.value, timeValue.value)) || []
  } catch (e) {
    reinvestDrawer.value.rows = []
  } finally {
    reinvestDrawer.value.loading = false
  }
}

async function exportReinvest() {
  if (!(reinvestDrawer.value.rows || []).length) {
    pushToast('warn', '没有可导出的复投客户明细')
    return
  }
  // 下载按「博主」拆开：一个博主一行（不再把多个博主合并进一格）
  let rows = []
  try {
    rows = (await window.api.getReinvestCustomersByInfluencer(timeType.value, timeValue.value)) || []
  } catch (e) {
    rows = []
  }
  if (!rows.length) {
    pushToast('warn', '没有可导出的复投客户明细')
    return
  }
  const headers = [
    '品牌名称', '客户公司', '博主', '首次合作时间', '上次合作时间',
    '本期开始', '本期结束', '本期单量', '本期签约金额'
  ]
  const lines = [headers.join(',')]
  for (const r of rows) {
    lines.push(
      [r.brand, r.companies, r.influencer, r.firstTime, r.priorTime, r.rangeFirst, r.rangeLast, r.orderCount, r.totalAmount]
        .map(toCsvCell)
        .join(',')
    )
  }
  const content = '\uFEFF' + lines.join('\r\n')
  const range = data.value?.range ? `${data.value.range.start}_${data.value.range.end}` : '全部'
  const res = await window.api.exportSave({ defaultName: `复投客户明细-${range}.csv`, content })
  if (res?.ok) pushToast('success', `已导出 ${rows.length} 条复投客户明细（按博主）`)
  else if (res?.reason !== 'canceled') pushToast('error', '导出失败：' + (res?.reason || '未知错误'))
}

// ===== 抽屉汇总（去重 / 不去重） =====
const drawerSummary = computed(() => {
  const rows = drawer.value.rows || []
  const uniq = (fn) => new Set(rows.map(fn).filter((x) => x && String(x).trim())).size
  return {
    count: rows.length,
    amount: rows.reduce((s, r) => s + (Number(r.signed_amount) || 0), 0),
    brands: uniq((r) => r.brand_name),
    companies: uniq((r) => r.company_name),
    influencers: uniq((r) => r.influencer_name),
    orders: uniq((r) => r.order_id)
  }
})

const reinvestSummary = computed(() => {
  const rows = reinvestDrawer.value.rows || []
  const splitUniq = (field) => {
    const set = new Set()
    for (const r of rows) {
      String(r[field] || '')
        .split(' / ')
        .map((x) => x.trim())
        .filter(Boolean)
        .forEach((x) => set.add(x))
    }
    return set.size
  }
  return {
    brands: rows.length,
    companies: splitUniq('companies'),
    influencers: splitUniq('influencers'),
    orders: rows.reduce((s, r) => s + (Number(r.orderCount) || 0), 0),
    amount: rows.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0)
  }
})

// ===== 导出当前下钻明细（CSV） =====
async function exportDrawer() {
  const rows = drawer.value.rows || []
  if (!rows.length) {
    pushToast('warn', '当前明细没有可导出的数据')
    return
  }
  const headers = ['品牌', '客户公司', '博主', '合作类型', '签约金额', '订单号', '合作时间', '品类', '复投']
  const lines = [headers.join(',')]
  for (const r of rows) {
    lines.push(
      [
        r.brand_name, r.company_name, r.influencer_name, r.cooperation_type, r.signed_amount,
        r.order_id, r.cooperation_time, r.category, r.is_new_cooperation ? '复投' : ''
      ]
        .map(toCsvCell)
        .join(',')
    )
  }
  const content = '\uFEFF' + lines.join('\r\n')
  const safe = String(drawer.value.title || '合作明细').replace(/[\\/:*?"<>|]/g, '_')
  const res = await window.api.exportSave({ defaultName: `${safe}.csv`, content })
  if (res?.ok) pushToast('success', `已导出 ${rows.length} 条明细`)
  else if (res?.reason !== 'canceled') pushToast('error', '导出失败：' + (res?.reason || '未知错误'))
}
</script>

<template>
  <div class="dashboard" v-loading="loading">
    <header class="dash-header">
      <div class="dash-title">数据分析仪表盘</div>
      <el-select v-model="timeType" size="small" style="width: 110px">
        <el-option v-for="t in TIME_TYPE_OPTIONS" :key="t.value" :label="t.label" :value="t.value" />
      </el-select>
      <el-select v-model="timeValue" size="small" style="width: 180px" @change="load">
        <el-option v-for="v in timeValueOptions" :key="v.value" :label="v.label" :value="v.value" />
      </el-select>
      <span v-if="data?.range" class="range-hint">{{ data.range.start }} ~ {{ data.range.end }}</span>
    </header>

    <!-- 核心指标卡 -->
    <div class="metrics">
      <div class="metric-card">
        <div class="metric-label">合作品牌数（去重）</div>
        <div class="metric-value">{{ data?.metrics?.brandCount ?? 0 }}</div>
        <div class="metric-sub">家</div>
      </div>
      <div class="metric-card accent clickable" title="点击查看复投客户明细" @click="openReinvest">
        <div class="metric-label">复投客户数</div>
        <div class="metric-value">{{ data?.metrics?.reinvestCount ?? 0 }}</div>
        <div class="metric-sub">家</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">总签约金额</div>
        <div class="metric-value money">{{ fmt(data?.metrics?.totalAmount) }}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">合作单量</div>
        <div class="metric-value">{{ data?.metrics?.orderCount ?? 0 }}</div>
        <div class="metric-sub">单</div>
      </div>
    </div>

    <!-- 图表 -->
    <div class="charts">
      <el-card shadow="never" class="chart-card">
        <template #header><span class="card-title">合作类型占比（单量）</span></template>
        <VChart :option="pieOption" height="320px" @click="onPieClick" />
      </el-card>
      <el-card shadow="never" class="chart-card">
        <template #header><span class="card-title">品类签约金额</span></template>
        <VChart :option="barOption" height="320px" @click="onBarClick" />
      </el-card>
    </div>

    <!-- 博主排行 / 商家明细（分段切换） -->
    <el-card shadow="never" class="table-card">
      <template #header>
        <div class="card-head">
          <span class="card-title">{{ activeTab === 'blogger' ? '博主排行' : activeTab === 'company' ? '商家明细' : '品牌明细' }}（点击行查看明细）</span>
          <div class="head-right">
            <button class="btn-export" @click="exportTab">导出明细</button>
            <div class="seg">
            <button
              class="seg-btn"
              :class="{ active: activeTab === 'blogger' }"
              @click="activeTab = 'blogger'"
            >
              博主排行
            </button>
            <button
              class="seg-btn"
              :class="{ active: activeTab === 'company' }"
              @click="activeTab = 'company'"
            >
              商家明细
            </button>
            <button
              class="seg-btn"
              :class="{ active: activeTab === 'brand' }"
              @click="activeTab = 'brand'"
            >
              品牌明细
            </button>
            </div>
          </div>
        </div>
      </template>

      <!-- 博主排行 -->
      <template v-if="activeTab === 'blogger'">
        <el-table
          :data="data?.bloggers || []"
          style="width: 100%"
          @row-click="onBloggerClick"
          row-class-name="clickable-row"
        >
          <el-table-column prop="name" label="博主" min-width="120" fixed />
          <el-table-column prop="brandCount" label="合作家数" width="90" align="right" />
          <el-table-column prop="reinvestCount" label="复投客户数" width="100" align="right" />
          <el-table-column label="总签约金额" width="140" align="right">
            <template #default="{ row }">{{ fmt(row.totalAmount) }}</template>
          </el-table-column>
          <el-table-column prop="topCategory" label="主要签约品类" width="120" />
          <el-table-column label="合作类型及对应金额" min-width="260">
            <template #default="{ row }">
              <el-tag v-for="t in row.typeBreakdown" :key="t.type" size="small" type="info" class="type-tag">
                {{ t.type }} {{ fmt(t.amount) }}
              </el-tag>
            </template>
          </el-table-column>
        </el-table>
        <el-empty v-if="!data?.bloggers?.length" description="该时间范围内暂无合作数据" />
      </template>

      <!-- 商家明细 -->
      <template v-else-if="activeTab === 'company'">
        <el-table
          :data="data?.companies || []"
          style="width: 100%"
          @row-click="onCompanyClick"
          row-class-name="clickable-row"
        >
          <el-table-column prop="name" label="商家名称" min-width="220" fixed show-overflow-tooltip />
          <el-table-column prop="brandCount" label="合作品牌数" width="110" align="right" />
          <el-table-column prop="orderCount" label="合作单量" width="100" align="right" />
          <el-table-column prop="influencerCount" label="合作达人数" width="110" align="right" />
          <el-table-column label="总签约金额" width="150" align="right">
            <template #default="{ row }">{{ fmt(row.totalAmount) }}</template>
          </el-table-column>
        </el-table>
        <el-empty v-if="!data?.companies?.length" description="该时间范围内暂无商家数据" />
      </template>

      <!-- 品牌明细 -->
      <template v-else>
        <el-table
          :data="data?.brands || []"
          style="width: 100%"
          @row-click="onBrandClick"
          row-class-name="clickable-row"
        >
          <el-table-column prop="name" label="品牌名称" min-width="220" fixed show-overflow-tooltip />
          <el-table-column prop="companyCount" label="合作商家数" width="110" align="right" />
          <el-table-column prop="orderCount" label="合作单量" width="100" align="right" />
          <el-table-column prop="influencerCount" label="合作达人数" width="110" align="right" />
          <el-table-column label="总签约金额" width="150" align="right">
            <template #default="{ row }">{{ fmt(row.totalAmount) }}</template>
          </el-table-column>
        </el-table>
        <el-empty v-if="!data?.brands?.length" description="该时间范围内暂无品牌数据" />
      </template>
    </el-card>

    <!-- 下钻抽屉 -->
    <el-drawer v-model="drawer.visible" :title="drawer.title" size="72%">
      <div class="drawer-bar">
        <div class="drawer-summary">
          <span class="sum-group"><b>去重：</b>品牌 {{ drawerSummary.brands }} 家 · 客户公司 {{ drawerSummary.companies }} 家 · 博主 {{ drawerSummary.influencers }} 位 · 订单 {{ drawerSummary.orders }} 个</span>
          <span class="sum-group"><b>不去重：</b>明细 {{ drawerSummary.count }} 条 · 签约金额 {{ fmt(drawerSummary.amount) }}</span>
        </div>
        <button class="btn-export" @click="exportDrawer">下载明细</button>
      </div>
      <el-table :data="drawer.rows" v-loading="drawer.loading" border size="small" style="width: 100%">
        <el-table-column prop="brand_name" label="品牌" min-width="110" />
        <el-table-column prop="company_name" label="客户公司" min-width="130" />
        <el-table-column prop="influencer_name" label="博主" min-width="100" />
        <el-table-column prop="cooperation_type" label="合作类型" min-width="100" />
        <el-table-column label="签约金额" width="120" align="right">
          <template #default="{ row }">{{ fmt(row.signed_amount) }}</template>
        </el-table-column>
        <el-table-column prop="order_id" label="订单号" min-width="120" />
        <el-table-column prop="cooperation_time" label="合作时间" width="110" />
        <el-table-column prop="category" label="品类" width="100" />
        <el-table-column label="复投" width="70" align="center">
          <template #default="{ row }">
            <el-tag v-if="row.is_new_cooperation" size="small" type="warning">复投</el-tag>
            <span v-else>-</span>
          </template>
        </el-table-column>
      </el-table>
    </el-drawer>

    <!-- 复投客户明细 -->
    <el-drawer v-model="reinvestDrawer.visible" title="复投客户明细" size="72%">
      <div class="reinvest-bar">
        <span class="reinvest-tip">复投：之前某个双月合作过、本双月又合作（同一双月内多次不算）</span>
        <button class="btn-export" @click="exportReinvest">下载明细</button>
      </div>
      <div class="drawer-summary reinvest-summary">
        <span class="sum-group"><b>去重：</b>复投客户 {{ reinvestSummary.brands }} 家 · 客户公司 {{ reinvestSummary.companies }} 家 · 博主 {{ reinvestSummary.influencers }} 位</span>
        <span class="sum-group"><b>不去重：</b>本期单量 {{ reinvestSummary.orders }} 单 · 本期签约金额 {{ fmt(reinvestSummary.amount) }}</span>
      </div>
      <el-table :data="reinvestDrawer.rows" v-loading="reinvestDrawer.loading" border size="small" style="width: 100%">
        <el-table-column prop="brand" label="品牌名称" min-width="140" />
        <el-table-column prop="companies" label="客户公司" min-width="200" show-overflow-tooltip />
        <el-table-column prop="influencers" label="合作博主" min-width="130" show-overflow-tooltip />
        <el-table-column prop="firstTime" label="首次合作" width="105" />
        <el-table-column prop="priorTime" label="上次合作" width="105" />
        <el-table-column label="本期合作" min-width="190">
          <template #default="{ row }">{{ row.rangeFirst }} ~ {{ row.rangeLast }}</template>
        </el-table-column>
        <el-table-column prop="orderCount" label="本期单量" width="90" align="right" />
        <el-table-column label="本期签约金额" width="130" align="right">
          <template #default="{ row }">{{ fmt(row.totalAmount) }}</template>
        </el-table-column>
      </el-table>
    </el-drawer>
  </div>
</template>

<style scoped>
.dashboard {
  height: 100vh;
  overflow-y: auto;
  padding: 16px 20px 32px;
  background: linear-gradient(180deg, #eef2ff 0%, #f5f6f8 180px);
}

.dash-header {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 18px;
  flex-wrap: wrap;
}
.dash-title {
  font-size: 20px;
  font-weight: 700;
  color: #1f2329;
  margin-right: auto;
}
.range-hint {
  font-size: 12px;
  color: #6b7280;
  background: #fff;
  border: 1px solid #eef0f3;
  border-radius: 6px;
  padding: 5px 10px;
}

.metrics {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
  margin-bottom: 18px;
}
.metric-card {
  background: #fff;
  border: 1px solid #eef0f3;
  border-radius: 14px;
  padding: 18px 20px;
  box-shadow: 0 1px 3px rgba(16, 24, 40, 0.04);
  position: relative;
}
.metric-card.clickable {
  cursor: pointer;
  transition: box-shadow 0.15s;
}
.metric-card.clickable:hover {
  box-shadow: 0 4px 14px rgba(51, 112, 255, 0.18);
}
.drawer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.drawer-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  font-size: 12.5px;
  color: #374151;
  background: #f6f8fc;
  border: 1px solid #e6ecf7;
  border-radius: 8px;
  padding: 8px 12px;
  flex: 1;
  min-width: 280px;
}
.reinvest-summary {
  margin-bottom: 10px;
}
.sum-group b {
  color: #3370ff;
  font-weight: 600;
}
.reinvest-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.reinvest-tip {
  font-size: 12px;
  color: #6b7280;
}
.metric-card.accent {
  /* 浅色飞书蓝强调：不再用大面积蓝紫渐变 */
  background: #f0f5ff;
  border: 1px solid #adc6ff;
  color: #3370ff;
}
.metric-label {
  font-size: 13px;
  color: #6b7280;
  margin-bottom: 8px;
}
.metric-card.accent .metric-label {
  color: #3370ff;
}
.metric-card.accent .metric-value {
  color: #3370ff;
}
.metric-value {
  font-size: 30px;
  font-weight: 700;
  line-height: 1.1;
}
.metric-value.money {
  font-size: 22px;
}
.metric-sub {
  font-size: 12px;
  color: #9ca3af;
  margin-top: 2px;
}
.metric-card.accent .metric-sub {
  color: rgba(51, 112, 255, 0.7);
}

.charts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin-bottom: 18px;
}
.card-title {
  font-weight: 600;
  color: #1f2329;
}

.table-card {
  margin-bottom: 18px;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.head-right {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.btn-export {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  font-size: 13px;
  font-weight: 500;
  color: #2563eb;
  background: #eff4ff;
  border: 1px solid #d6e2ff;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}
.btn-export:hover {
  background: #e3ecff;
  border-color: #b9cdfc;
}
/* 苹果风分段控件 */
.seg {
  display: inline-flex;
  background: #f2f3f5;
  border-radius: 9px;
  padding: 3px;
  gap: 2px;
}
.seg-btn {
  border: none;
  background: transparent;
  padding: 6px 14px;
  font-size: 13px;
  border-radius: 7px;
  cursor: pointer;
  color: #4e5969;
  transition: background 0.15s, color 0.15s, box-shadow 0.15s;
}
.seg-btn:hover {
  color: #1f2329;
}
.seg-btn.active {
  background: #fff;
  color: #1f2329;
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(16, 24, 40, 0.12);
}
.type-tag {
  margin: 2px 4px 2px 0;
}
:deep(.clickable-row) {
  cursor: pointer;
}

@media (max-width: 900px) {
  .metrics {
    grid-template-columns: repeat(2, 1fr);
  }
  .charts {
    grid-template-columns: 1fr;
  }
}
</style>
