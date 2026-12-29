<script setup>
import { ref, computed, onMounted, watch, nextTick } from 'vue'
import { store, pushToast } from './store.js'

const calendarValue = ref(new Date()) // el-calendar 当前展示的月份
const calendarKey = ref(0) // 换 key 强制 el-calendar 重新挂载
const schedules = ref([]) // 当前月份的所有排期
const modal = ref(false)
const syncing = ref(false)
const searchText = ref('')
const highlightDate = ref('')
let lastNoResultQuery = ''
let lastNoResultAt = 0
let searchSeq = 0
const editing = ref(null) // 正在编辑的排期（null = 新增）
const form = ref({ influencer_name: '', schedule_date: '', remark: '' })

/** 'YYYY-MM' */
const monthKey = computed(() => {
  const d = calendarValue.value
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
})

const monthLabel = computed(() => {
  const d = calendarValue.value
  return `${d.getFullYear()}年${d.getMonth() + 1}月`
})

const totalCount = computed(() => schedules.value.length)

/** 统一转成 'YYYY-MM-DD' 字符串（兼容 Date / 字符串 / 空值） */
function toDateStr(v) {
  if (!v) return ''
  if (typeof v === 'string') {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/)
    return m ? `${m[1]}-${m[2]}-${m[3]}` : ''
  }
  const d = v instanceof Date ? v : new Date(v)
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 今天的日期字符串（YYYY-MM-DD），用于隐藏历史排期 */
const todayStr = computed(() => {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
})

function itemsOfDay(day) {
  return schedules.value.filter((s) => s.schedule_date === day)
}

async function load() {
  try {
    schedules.value = await window.api.listSchedules(monthKey.value)
  } catch (e) {
    pushToast('error', '加载排期失败：' + (e?.message || e))
  }
}

// 跨月份搜索：输入博主名 → 后端 LIKE 模糊查询
async function querySearch(query, cb) {
  const q = String(query || '').trim()
  if (!q) {
    cb([])
    return
  }
  const seq = ++searchSeq
  try {
    const rows = (await window.api.searchSchedules(q)) || []
    if (seq !== searchSeq) return // 丢弃过期结果，避免竞态

    // 搜索结果也只保留「今天及以后」，与日历保持一致
    const visible = rows.filter((r) => String(r.schedule_date || '') >= todayStr.value)

    if (!visible.length) {
      const now = Date.now()
      if (q !== lastNoResultQuery || now - lastNoResultAt > 2000) {
        lastNoResultQuery = q
        lastNoResultAt = now
        pushToast('warn', '该博主暂无排期记录')
      }
      cb([])
      return
    }
    cb(visible.map((r) => ({ ...r, value: `[${r.schedule_date}] ${r.influencer_name}` })))
  } catch (e) {
    cb([])
  }
}

// 点搜索结果 → 跳到对应月份并高亮当天
async function onSelectResult(item) {
  if (!item || !item.schedule_date) return
  const [y, m] = String(item.schedule_date).split('-').map(Number)
  if (!y || !m) return

  const prevMonth = monthKey.value
  calendarValue.value = new Date(y, m - 1, 1)
  searchText.value = ''

  // 同月时 watch 不会触发，手动补一次加载
  if (monthKey.value === prevMonth) await load()

  highlightDate.value = item.schedule_date
  pushToast('success', `已跳转到 ${y}年${m}月 · ${item.influencer_name}`)
  setTimeout(() => {
    if (highlightDate.value === item.schedule_date) highlightDate.value = ''
  }, 2500)
}

function formatDate(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 回到今天：日历切到当前月份并高亮今天 */
async function goToday() {
  const now = new Date()
  const today = formatDate(now)

  // 1) 把 v-model 明确重置为「现在」
  calendarValue.value = now
  // 2) 换 key 强制 el-calendar 重新挂载（避免组件内部缓存导致不刷新）
  calendarKey.value += 1
  await nextTick()

  // 3) 无论月份是否变化都重新拉一次数据
  await load()

  highlightDate.value = today
  pushToast('success', `已回到今天（${today}）`)
  setTimeout(() => {
    if (highlightDate.value === today) highlightDate.value = ''
  }, 2500)
}

function changeMonth(delta) {
  const d = new Date(calendarValue.value)
  d.setMonth(d.getMonth() + delta)
  calendarValue.value = d
}

/** 点日历格子空白处 → 新增（日期回显为当天） */
function onCellClick(data) {
  if (!data || !data.day) return
  openCreate(data.day)
}

// 飞书排期表单（新增排期统一去飞书填）
const FEISHU_FORM_URL =
  'https://n01829mgv57.feishu.cn/share/base/form/shrcn6Ol6k9isGthfddrHDJ7Kbe'

async function openFeishuForm() {
  try {
    const r = await window.api.openExternal(FEISHU_FORM_URL)
    if (r && r.ok === false) {
      pushToast('error', '打开飞书表单失败：' + (r.error || '未知错误'))
    }
  } catch (e) {
    pushToast('error', '打开飞书表单失败：' + (e?.message || e))
  }
}

// 同步飞书排期（与【控制台】里的逻辑一致：拉取 → 全量覆盖本地）
// silent = true：进入排期页时的自动同步，不弹成功/失败提示，只在控制台记录
async function syncFeishu(silent = false) {
  if (syncing.value) return

  // 先检查配置，没配就友好提示
  let cfg = null
  try {
    cfg = await window.api.getFeishuConfig()
  } catch (e) {
    /* ignore */
  }
  if (!cfg || !cfg.appId || !cfg.appSecret || !cfg.appToken || !cfg.tableId) {
    if (!silent) pushToast('warn', '请先前往【控制台】配置飞书参数')
    return
  }

  syncing.value = true
  try {
    await window.api.syncFeishuSchedule()
    // 自动同步成功也给个轻提示（4 秒后自动消失）
    if (silent) pushToast('info', '此日历为最新版日历')
    else pushToast('success', '✅ 同步成功，已覆盖本地排期')
    await load()
  } catch (e) {
    const msg = String(e?.message || e)
    console.warn('[schedule] 同步飞书排期失败：', msg)
    if (msg.includes('请先填写')) {
      pushToast('warn', '请先前往【控制台】配置飞书参数')
    } else {
      // 自动同步失败同样弹提示（4 秒后自动消失）
      pushToast('error', (silent ? '日历同步失败：' : '同步失败：') + msg)
    }
  } finally {
    syncing.value = false
  }
}

// 飞书多维表格（排期总表）
const FEISHU_TABLE_URL =
  'https://n01829mgv57.feishu.cn/base/DFY4blK5UaNzGksteAhcfYPvnNe?table=tblduZ3M7SuyYEZw&view=vewNzxsSUR'

async function openFeishuTable() {
  try {
    const r = await window.api.openExternal(FEISHU_TABLE_URL)
    if (r && r.ok === false) {
      pushToast('error', '打开飞书表格失败：' + (r.error || '未知错误'))
    }
  } catch (e) {
    pushToast('error', '打开飞书表格失败：' + (e?.message || e))
  }
}

function openCreate(day) {
  editing.value = null
  form.value = { influencer_name: '', schedule_date: day, remark: '' }
  modal.value = true
}

function openEdit(s) {
  editing.value = s
  form.value = {
    influencer_name: s.influencer_name || '',
    schedule_date: s.schedule_date || '',
    remark: s.remark || '',
  }
  modal.value = true
}

function closeModal() {
  modal.value = false
  editing.value = null
}

async function save() {
  const name = String(form.value.influencer_name || '').trim()
  const date = toDateStr(form.value.schedule_date)
  const remark = String(form.value.remark || '').trim()
  const editId = editing.value ? editing.value.id : null

  if (!name) {
    pushToast('warn', '博主名称不能为空')
    return
  }
  if (!date) {
    pushToast('warn', '排期日期不能为空')
    return
  }

  // 关键：必须转成纯对象再走 IPC。
  // Vue 的 reactive Proxy / Date 对象都无法被结构化克隆，会报
  // "An object could not be cloned."
  const payload = { influencer_name: name, schedule_date: date, remark }

  try {
    if (editId) {
      await window.api.updateSchedule(editId, payload)
      pushToast('success', '排期已更新')
    } else {
      await window.api.createSchedule(payload)
      pushToast('success', '排期已添加')
    }
    closeModal()
    await load()
  } catch (e) {
    pushToast('error', '保存失败：' + (e?.message || e))
  }
}

async function remove() {
  if (!editing.value) return
  const id = editing.value.id
  try {
    await window.api.deleteSchedule(id)
    pushToast('success', '排期已删除')
    closeModal()
    await load()
  } catch (e) {
    pushToast('error', '删除失败：' + (e?.message || e))
  }
}

watch(monthKey, load)
// 飞书同步完成后（store.scheduleVersion 自增）刷新当前月份
watch(
  () => store.scheduleVersion,
  () => load()
)
onMounted(async () => {
  await load()
  // 方案 A：每次进入排期页自动拉一次飞书（静默同步，失败不打扰）
  syncFeishu(true)
})
</script>

<template>
  <div class="page sched-page">
    <div class="page-sticky">
      <header class="page-header glass sched-header">
        <div class="sched-head-left">
          <div class="sched-title-block">
            <h2 class="page-title">博主排期</h2>
            <p class="page-sub">本月共 {{ totalCount }} 条排期</p>
          </div>
          <el-autocomplete
            v-model="searchText"
            class="sched-search"
            :fetch-suggestions="querySearch"
            :debounce="300"
            :trigger-on-focus="false"
            value-key="value"
            clearable
            placeholder="搜索博主排期（跨月份），如：小轩轩儿"
            @select="onSelectResult"
          />
        </div>
        <div class="sched-actions">
          <button class="btn btn-today" title="回到今天所在的月份" @click="goToday">今天</button>
          <button class="btn btn-ghost" @click="changeMonth(-1)">← 上一月</button>
          <span class="month-label">{{ monthLabel }}</span>
          <button class="btn btn-ghost" @click="changeMonth(1)">下一月 →</button>
          <button class="btn btn-ghost btn-sync-sched" :disabled="syncing" @click="syncFeishu()">
            <span v-if="syncing" class="spinner"></span>
            <span v-else class="refresh-icon">⟳</span>
            {{ syncing ? '同步中…' : '同步飞书排期' }}
          </button>
          <button class="btn btn-ghost btn-open-table" title="在浏览器中打开飞书多维表格" @click="openFeishuTable">
            <span class="link-icon">↗</span>
            打开飞书表格
          </button>
          <button class="btn btn-primary" title="在系统浏览器中打开飞书表单" @click="openFeishuForm">
            + 新增排期
          </button>
        </div>
      </header>
    </div>

    <section class="schedule-card glass">
      <el-calendar :key="calendarKey" v-model="calendarValue">
        <template #date-cell="{ data }">
          <div class="cell" :class="{ 'cell-highlight': highlightDate === data.day }" @click="onCellClick(data)">
            <div class="cell-day">{{ Number(data.day.split('-')[2]) }}</div>
            <div class="cell-tags">
              <span
                v-for="s in itemsOfDay(data.day)"
                :key="s.id"
                class="sched-tag"
                :title="s.remark || s.influencer_name"
                @click.stop="openEdit(s)"
              >
                {{ s.influencer_name }}
              </span>
            </div>
          </div>
        </template>
      </el-calendar>
    </section>

    <!-- 新增 / 编辑弹窗 -->
    <div v-if="modal" class="modal-mask" @click.self="closeModal">
      <div class="modal glass-strong">
        <div class="modal-head">
          <h3>{{ editing ? '编辑排期' : '新增排期' }}</h3>
          <button class="modal-close" @click="closeModal">×</button>
        </div>

        <label>博主名称 *</label>
        <input v-model="form.influencer_name" type="text" placeholder="请输入博主名称" />

        <label>排期日期 *</label>
        <el-date-picker
          v-model="form.schedule_date"
          type="date"
          value-format="YYYY-MM-DD"
          placeholder="选择日期"
          style="width: 100%"
        />

        <label>备注</label>
        <el-input
          v-model="form.remark"
          type="textarea"
          :rows="3"
          placeholder="选填，例如：寄样时间、直播时间等"
          style="width: 100%"
        />

        <div class="modal-actions sched-modal-actions">
          <button v-if="editing" class="btn btn-danger" @click="remove">删除</button>
          <span class="spacer"></span>
          <button class="btn btn-ghost" @click="closeModal">取消</button>
          <button class="btn btn-primary" @click="save">
            {{ editing ? '保存修改' : '保存' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
