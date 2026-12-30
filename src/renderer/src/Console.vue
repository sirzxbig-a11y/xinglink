<script setup>
import { ref, computed, onMounted } from 'vue'
import { store, pushLog, pushToast, reloadData } from './store.js'

const syncing = ref(false)
const syncLogs = ref([])
const logFilter = ref('')

// 运行日志筛选（按关键词过滤 message / time）
const filteredLogs = computed(() => {
  const q = logFilter.value.trim().toLowerCase()
  if (!q) return store.statusLog
  return store.statusLog.filter(
    (l) => String(l.message || '').toLowerCase().includes(q) || String(l.time || '').includes(q)
  )
})

async function copyLogs() {
  const lines = filteredLogs.value.map((l) => `${l.time} ${l.message}`).join('\n')
  if (!lines) {
    pushToast('warn', '没有可复制的日志')
    return
  }
  try {
    await navigator.clipboard.writeText(lines)
    pushToast('success', `已复制 ${filteredLogs.value.length} 条日志`)
  } catch (e) {
    pushToast('error', '复制失败：' + (e?.message || e))
  }
}

async function loadFeishuConfig() {
  try {
    const cfg = await window.api.getFeishuConfig()
    Object.assign(store.feishu, cfg || {})
  } catch (e) {
    /* 忽略：配置还没存过 */
  }
}

async function saveFeishu() {
  try {
    await window.api.saveFeishuConfig({ ...store.feishu })
    pushLog('success', '飞书排期配置已保存')
    pushToast('success', '飞书排期配置已保存')
  } catch (e) {
    pushLog('error', '保存失败：' + (e?.message || e))
  }
}

async function syncFeishu() {
  syncing.value = true
  syncLogs.value = []
  const addLog = (msg) => {
    syncLogs.value.unshift(`[${new Date().toLocaleTimeString()}] ${msg}`)
    if (syncLogs.value.length > 6) syncLogs.value.pop()
  }
  addLog('开始同步飞书排期...')
  try {
    const r = await window.api.syncFeishuSchedule()
    const msg = `已完全覆盖本地排期，共 ${r.inserted} 条${r.skipped ? `（跳过 ${r.skipped} 条无效数据）` : ''}`
    addLog(msg)
    pushLog('success', '飞书排期同步成功：' + msg)
    pushToast('success', `✅ 同步成功：已完全覆盖本地排期，共 ${r.inserted} 条。`)
    // 通知 Schedule.vue 刷新日历
    store.scheduleVersion++
  } catch (e) {
    addLog('同步失败：' + (e?.message || e))
    pushLog('error', '飞书排期同步失败：' + (e?.message || e))
  } finally {
    syncing.value = false
  }
}

// ===== 博主名主表（供新增明细下拉框预置） =====
const influencerMaster = ref([])
const influencerModal = ref(false)
const influencerDraft = ref('')

async function loadInfluencerMaster() {
  try {
    influencerMaster.value = (await window.api.listInfluencersMaster()) || []
  } catch (e) {
    influencerMaster.value = []
  }
}

function openInfluencerModal() {
  influencerDraft.value = ''
  influencerModal.value = true
}

async function saveInfluencer() {
  const name = influencerDraft.value.trim()
  if (!name) {
    pushToast('warn', '博主名称不能为空')
    return
  }
  try {
    await window.api.createInfluencerMaster(name)
    influencerModal.value = false
    pushToast('success', `博主「${name}」已创建`)
    pushLog('success', `新建博主：${name}`)
    await loadInfluencerMaster()
  } catch (e) {
    pushToast('error', '创建失败：' + (e?.message || e))
  }
}

async function removeInfluencer(item) {
  if (!window.confirm(`确定删除博主「${item.name}」吗？`)) return
  try {
    await window.api.deleteInfluencerMaster(item.id)
    pushToast('success', '已删除')
    await loadInfluencerMaster()
  } catch (e) {
    pushToast('error', '删除失败：' + (e?.message || e))
  }
}

onMounted(() => {
  loadFeishuConfig()
  loadInfluencerMaster()
})

async function save() {
  try {
    await window.api.saveSettings({ account: store.account, password: store.password })
    pushLog('success', '账号密码已保存')
  } catch (e) {
    pushLog('error', '保存失败：' + e)
  }
}

async function autoLogin() {
  if (!store.account || !store.password) {
    pushLog('error', '请先填写账号和密码')
    return
  }
  store.busy = true
  try {
    await window.api.autoLogin(store.account, store.password)
  } finally {
    store.busy = false
  }
}

async function reloadBrowser() {
  try {
    await window.api.reloadBrowser()
    pushLog('info', '已刷新右侧网页')
  } catch (e) {
    pushLog('error', '刷新失败：' + e)
  }
}

async function continueAfterCaptcha() {
  store.busy = true
  try {
    const r = await window.api.continueAfterCaptcha()
    if (r) store.lastResult = r
  } finally {
    store.busy = false
  }
}

/** 抓取模式的中文名 */
function modeText(m) {
  if (m === 'latest') return '最新 5 条'
  if (m === 'incremental') return '增量（7 天）'
  return '全量'
}

async function runScrape(mode) {
  store.busy = true
  try {
    const r = await window.api.runScrape(mode)
    if (r) store.lastResult = r
    await reloadData()
  } finally {
    store.busy = false
  }
}
</script>

<template>
  <div class="console">
    <section class="panel glass">
      <h2 class="panel-title">登录设置</h2>
      <label>账号</label>
      <input v-model="store.account" type="text" placeholder="爱推广后台账号" autocomplete="off" />
      <label>密码</label>
      <input v-model="store.password" type="password" placeholder="爱推广后台密码" autocomplete="off" />
      <div class="row">
        <button class="btn btn-ghost" @click="save">保存账号</button>
        <button class="btn btn-primary" :disabled="store.busy" @click="autoLogin">自动登录</button>
      </div>
      <p class="hint">密码用系统钥匙串（safeStorage）加密后存本地。</p>
    </section>

    <section class="panel glass">
      <h2 class="panel-title">飞书排期配置</h2>
      <label>App ID</label>
      <input v-model="store.feishu.appId" type="text" placeholder="cli_xxxxxxxx" autocomplete="off" />
      <label>App Secret</label>
      <input v-model="store.feishu.appSecret" type="password" placeholder="飞书应用密钥" autocomplete="off" />
      <label>App Token</label>
      <input v-model="store.feishu.appToken" type="text" placeholder="多维表格 App Token（bascn...）" autocomplete="off" />
      <label>排期表 Table ID</label>
      <input v-model="store.feishu.tableId" type="text" placeholder="tblxxxxxxxx" autocomplete="off" />
      <div class="row">
        <button class="btn btn-ghost" @click="saveFeishu">保存配置</button>
      </div>

      <button class="btn btn-primary btn-block feishu-sync" :disabled="syncing" @click="syncFeishu">
        {{ syncing ? '同步中…' : '同步飞书排期' }}
      </button>

      <div class="feishu-log">
        <div v-for="(l, i) in syncLogs" :key="i" class="feishu-log-line">{{ l }}</div>
        <div v-if="!syncLogs.length" class="feishu-log-line muted">
          点上方按钮，从飞书多维表格拉取排期（单向，不写回飞书）
        </div>
      </div>
      <p class="hint">字段映射：博主名称 → 博主名，直播时间（毫秒时间戳）→ 日期，备注 → 备注。</p>
    </section>

    <section class="panel glass">
      <h2 class="panel-title">博主管理</h2>
      <button class="btn btn-primary btn-block" @click="openInfluencerModal">+ 新建博主</button>
      <div class="infl-list">
        <span v-for="i in influencerMaster" :key="i.id" class="infl-chip">
          {{ i.name }}
          <button class="chip-x" title="删除" @click="removeInfluencer(i)">×</button>
        </span>
        <span v-if="!influencerMaster.length" class="muted">还没有自定义博主</span>
      </div>
      <p class="hint">这里新建的博主会出现在【新增明细】的博主下拉框里。</p>
    </section>

    <section class="panel glass">
      <h2 class="panel-title">抓取</h2>
      <button class="btn btn-primary btn-block" :disabled="store.busy" @click="continueAfterCaptcha">我已登录，继续抓取</button>
      <div class="row">
        <button class="btn btn-ghost" :disabled="store.busy" @click="runScrape('incremental')">最近 7 天</button>
        <button class="btn btn-ghost" :disabled="store.busy" @click="runScrape('latest')">最新 5 条</button>
        <button class="btn btn-ghost" :disabled="store.busy" @click="runScrape('full')">全量抓取</button>
      </div>
      <button class="btn btn-ghost btn-block" :disabled="store.busy" @click="reloadBrowser">刷新右侧网页</button>
      <p class="hint">
        首次全量、后续增量；想快速核对最新几条就点「最新 5 条」（只抓列表最前面 5 张，不翻页）。验证码 / 滑块在右侧浏览器手动完成后，点「我已登录，继续抓取」。
      </p>
    </section>

    <section v-if="store.lastResult" class="panel glass">
      <h2 class="panel-title">上次抓取</h2>
      <p class="result">
        {{ modeText(store.lastResult.mode) }}：新增 {{ store.lastResult.inserted }}，跳过重复
        {{ store.lastResult.skipped }}<template v-if="store.lastResult.reinvestCount">，待复投确认 {{ store.lastResult.reinvestCount }}</template>
      </p>
    </section>

    <div v-if="influencerModal" class="modal-mask" @click.self="influencerModal = false">
      <div class="modal glass-strong">
        <div class="modal-head">
          <h3>新建博主</h3>
          <button class="modal-close" @click="influencerModal = false">×</button>
        </div>
        <label>博主名称 *</label>
        <input
          v-model="influencerDraft"
          type="text"
          placeholder="请输入博主名称"
          @keyup.enter="saveInfluencer"
        />
        <div class="modal-actions">
          <button class="btn btn-ghost" @click="influencerModal = false">取消</button>
          <button class="btn btn-primary" @click="saveInfluencer">保存</button>
        </div>
      </div>
    </div>

    <section class="panel glass grow">
      <h2 class="panel-title">运行日志</h2>
      <div class="log-filter">
        <input v-model="logFilter" type="text" placeholder="筛选日志（如：年框）" />
        <span class="log-count">{{ filteredLogs.length }} / {{ store.statusLog.length }} 条</span>
        <button class="btn btn-ghost" @click="copyLogs">复制日志</button>
      </div>
      <ul class="log">
        <li v-for="(l, i) in filteredLogs" :key="i" :class="l.type">
          <span class="t">{{ l.time }}</span>{{ l.message }}
        </li>
        <li v-if="!filteredLogs.length" class="empty">{{ store.statusLog.length ? '没有匹配的日志' : '暂无日志' }}</li>
      </ul>
    </section>
  </div>
</template>
