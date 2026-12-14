<script setup>
import { onMounted, onUnmounted } from 'vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import IntentManage from './IntentManage.vue'
import AddressBook from './AddressBook.vue'
import RateCard from './RateCard.vue'
import TabsPage from './TabsPage.vue'
import BiMonthData from './BiMonthData.vue'
import Schedule from './Schedule.vue'
import DataManage from './DataManage.vue'
import Console from './Console.vue'
import Dashboard from './Dashboard.vue'
import {
  store,
  setView,
  BROWSER_LEFT,
  pushLog,
  initStatusSubscription,
  disposeStatusSubscription,
  onReinvestConfirm,
  onReinvestCancel,
} from './store.js'

const NAVS = [
  // 1. 意向跟进（漏斗）
  { key: 'intent', label: '意向跟进', icon: 'M3 4h18l-7 8v6l-4 2v-8L3 4z' },
  // 2. 数据管理（文件夹）
  { key: 'data', label: '数据管理', icon: 'M3 5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5z' },
  // 3. 博主排期（日历）
  { key: 'schedule', label: '博主排期', icon: 'M3 5h18v16H3z M3 9h18 M8 3v4 M16 3v4' },
  // 4. 博主地址（通讯录）
  { key: 'address', label: '博主地址', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c0-3.3 3.6-6 8-6s8 2.7 8 6' },
  // 5. 博主刊例（报价单）
  { key: 'ratecard', label: '博主刊例', icon: 'M6 3h9l5 5v13H6z M15 3v5h5 M9 13h6 M9 17h6' },
  // 6. 双月数据（双列柱状）
  { key: 'bimonth', label: '双月数据', icon: 'M4 20V12 M9 20V7 M14 20V14 M19 20V4 M2 20H22' },
  // 6. 仪表盘
  { key: 'dashboard', label: '仪表盘', icon: 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2' },
  // 7. 控制台
  { key: 'console', label: '控制台', icon: 'M4 5h16v11H4z M4 5l6 5 4-3 6 5' },
  // 8. 标签页（书签）
  { key: 'tabs', label: '标签页', icon: 'M6 3h12v18l-6-4-6 4z' },
]

// ===== 全局弹窗守卫：任何弹窗打开时隐藏右侧内嵌浏览器 =====
// 所有弹窗都统一使用 .modal-mask（数据管理 / 意向跟进 / 博主地址 / 博主排期 / 控制台 / 复投确认）
let modalObserver = null
let modalOpen = false
let modalCheckScheduled = false

function syncBrowserForModal() {
  const open = !!document.querySelector('.modal-mask')
  if (open === modalOpen) return
  modalOpen = open

  if (open) {
    // 弹窗打开 → 隐藏内嵌浏览器，避免遮挡
    window.api?.setBrowser(false)
  } else if (store.view === 'console') {
    // 弹窗关闭 → 只有控制台页需要恢复浏览器
    window.api?.setBrowser(true, BROWSER_LEFT)
  } else {
    window.api?.setBrowser(false)
  }
}

function scheduleModalCheck() {
  if (modalCheckScheduled) return
  modalCheckScheduled = true
  requestAnimationFrame(() => {
    modalCheckScheduled = false
    syncBrowserForModal()
  })
}

onMounted(async () => {
  try {
    const s = await window.api.getSettings()
    store.account = s.account || ''
    store.password = s.password || ''
  } catch (e) {
    pushLog('error', '读取设置失败：' + e)
  }
  initStatusSubscription()
  setView('intent') // 默认进入意向跟进页

  // 监听 DOM 中 .modal-mask 的出现/消失
  modalObserver = new MutationObserver(scheduleModalCheck)
  modalObserver.observe(document.body, { childList: true, subtree: true })
})

onUnmounted(() => {
  disposeStatusSubscription()
  modalObserver?.disconnect()
})
</script>

<template>
  <div class="app">
    <aside class="nav">
      <div class="nav-brand">
        <span class="nav-logo">星</span>
        <div class="nav-brand-text">
          <div class="nav-brand-name">星 Link</div>
          <div class="nav-brand-sub">合作管理</div>
        </div>
      </div>

      <nav class="nav-list">
        <button
          v-for="n in NAVS"
          :key="n.key"
          class="nav-item"
          :class="{ active: store.view === n.key }"
          @click="setView(n.key)"
        >
          <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path :d="n.icon" />
          </svg>
          <span>{{ n.label }}</span>
        </button>
      </nav>

      <div class="nav-foot">
        <div class="nav-foot-dot"></div>
        <span>本地模式 · SQLite</span>
      </div>
    </aside>

    <main class="content">
      <IntentManage v-if="store.view === 'intent'" />
      <AddressBook v-else-if="store.view === 'address'" />
      <RateCard v-else-if="store.view === 'ratecard'" />
      <Schedule v-else-if="store.view === 'schedule'" />
      <DataManage v-else-if="store.view === 'data'" />
      <Console v-else-if="store.view === 'console'" />
      <TabsPage v-else-if="store.view === 'tabs'" />
      <BiMonthData v-else-if="store.view === 'bimonth'" />
      <Dashboard v-else />
    </main>
  </div>

  <ConfirmDialog
    :visible="store.reinvest.visible"
    title="复投确认"
    :message="store.reinvest.message"
    :items="store.reinvest.items"
    confirm-text="确认，新起一行"
    cancel-text="取消"
    :busy="store.busy"
    @confirm="onReinvestConfirm"
    @cancel="onReinvestCancel"
  />

  <transition name="toast">
    <div v-if="store.toast" class="toast" :class="store.toast.type">{{ store.toast.message }}</div>
  </transition>
</template>
