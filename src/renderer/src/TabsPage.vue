<script setup>
import { ref, computed, onMounted } from 'vue'
import { pushToast } from './store.js'

const tabs = ref([])
const loading = ref(false)
const modal = ref(false)
const editing = ref(null)
const form = ref({ name: '', url: '', logo: '' })
const search = ref('')

// 卡片 logo：优先用自定义，其次按域名自动识别品牌，最后用通用链接图标
const BRAND_RULES = [
  { test: /feishu\.cn|larksuite\.com/i, text: '飞', bg: '#3370ff', tip: '飞书' },
  { test: /xiaohongshu\.com|xhslink\.com/i, text: '红', bg: '#ff2442', tip: '小红书' },
  { test: /kol18\.com/i, text: '爱', bg: '#00b578', tip: '爱推广' },
  { test: /douyin\.com/i, text: '抖', bg: '#161823', tip: '抖音' },
  { test: /weixin\.qq\.com|wechat\.com/i, text: '微', bg: '#07c160', tip: '微信' },
  { test: /bilibili\.com/i, text: 'B', bg: '#fb7299', tip: 'B站' },
  { test: /taobao\.com|tmall\.com/i, text: '淘', bg: '#ff5000', tip: '淘宝' },
  { test: /jd\.com/i, text: '京', bg: '#e1251b', tip: '京东' }
]

function logoScheme(t) {
  const custom = String(t?.logo || '').trim()
  if (custom) {
    if (/^https?:\/\//i.test(custom)) {
      return { img: custom, text: '', bg: 'rgba(31, 35, 41, 0.06)' }
    }
    return { img: '', text: custom.slice(0, 2), bg: 'rgba(31, 35, 41, 0.06)' }
  }
  const url = String(t?.url || '')
  for (const r of BRAND_RULES) {
    if (r.test.test(url)) return { img: '', text: r.text, bg: r.bg }
  }
  return { img: '', text: '🔗', bg: 'rgba(31, 35, 41, 0.06)' }
}

// 模糊搜索：名称或网址包含关键词（不区分大小写）
const filteredTabs = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return tabs.value
  return tabs.value.filter(
    (t) => (t.name || '').toLowerCase().includes(q) || (t.url || '').toLowerCase().includes(q)
  )
})

async function load() {
  loading.value = true
  try {
    tabs.value = (await window.api.listTabLinks()) || []
  } catch (e) {
    pushToast('error', '加载失败：' + (e?.message || e))
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editing.value = null
  form.value = { name: '', url: '', logo: '' }
  modal.value = true
}

function openEdit(t) {
  editing.value = t
  form.value = { name: t.name || '', url: t.url || '', logo: t.logo || '' }
  modal.value = true
}

function closeModal() {
  modal.value = false
  editing.value = null
}

/** 没写协议时自动补 https:// */
function normalizeUrl(raw) {
  let u = String(raw || '').trim()
  if (!u) return ''
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u
  return u
}

async function save() {
  const name = String(form.value.name || '').trim()
  const url = normalizeUrl(form.value.url)
  const editId = editing.value ? editing.value.id : null

  if (!name) {
    pushToast('warn', '名称不能为空')
    return
  }
  if (!url) {
    pushToast('warn', '网址不能为空')
    return
  }
  try {
    new URL(url)
  } catch (e) {
    pushToast('warn', '网址格式不正确')
    return
  }

  const payload = { name, url, logo: String(form.value.logo || '').trim() }
  try {
    if (editId) {
      await window.api.updateTabLink(editId, payload)
      pushToast('success', '标签已更新')
    } else {
      await window.api.createTabLink(payload)
      pushToast('success', '标签已添加')
    }
    closeModal()
    await load()
  } catch (e) {
    pushToast('error', '保存失败：' + (e?.message || e))
  }
}

async function remove(t) {
  if (!t) return
  if (!window.confirm(`确定删除「${t.name}」吗？`)) return
  try {
    await window.api.deleteTabLink(t.id)
    pushToast('success', '已删除')
    await load()
  } catch (e) {
    pushToast('error', '删除失败：' + (e?.message || e))
  }
}

async function openTab(t) {
  if (!t) return
  try {
    const r = await window.api.openTabLink(t.url)
    if (r && r.ok === false) {
      pushToast('error', '打开失败：' + (r.error || '未知错误'))
    }
  } catch (e) {
    pushToast('error', '打开失败：' + (e?.message || e))
  }
}

onMounted(load)
</script>

<template>
  <div class="page">
    <div class="page-sticky">
      <header class="page-header glass">
        <div class="tabs-head-left">
          <div>
            <h2 class="page-title">标签页</h2>
            <p class="page-sub">
              共 {{ tabs.length }} 个快捷入口<span v-if="search.trim()">，匹配 {{ filteredTabs.length }} 个</span>
            </p>
          </div>
          <div class="tabs-search-wrap">
            <svg class="tabs-search-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2" />
              <line
                x1="16.5"
                y1="16.5"
                x2="21"
                y2="21"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
              />
            </svg>
            <input v-model="search" type="text" class="tabs-search" placeholder="搜索名称或网址" />
          </div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" @click="openCreate">+ 新增标签</button>
        </div>
      </header>
    </div>

    <div v-if="filteredTabs.length" class="tab-grid">
      <div v-for="t in filteredTabs" :key="t.id" class="tab-card glass" :title="t.url" @click="openTab(t)">
        <div class="tab-card-head">
          <span class="tab-card-logo" :style="{ background: logoScheme(t).bg }">
            <img
              v-if="logoScheme(t).img"
              class="tab-card-logo-img"
              :src="logoScheme(t).img"
              alt=""
            />
            <template v-else>{{ logoScheme(t).text }}</template>
          </span>
          <span class="tab-card-name">{{ t.name }}</span>
        </div>
        <div class="tab-card-url">{{ t.url }}</div>
        <div class="tab-card-ops">
          <button class="tab-op" title="编辑" @click.stop="openEdit(t)">✎</button>
          <button class="tab-op danger" title="删除" @click.stop="remove(t)">🗑</button>
        </div>
      </div>
    </div>

    <section v-else class="empty glass">
      <div class="empty-emoji">🔖</div>
      <template v-if="tabs.length">
        <p>没有匹配的标签</p>
        <p class="muted">换个关键词试试，或清空搜索框</p>
      </template>
      <template v-else>
        <p>还没有快捷标签</p>
        <p class="muted">点右上角「+ 新增标签」添加第一个网址</p>
      </template>
    </section>

    <!-- 新增 / 编辑弹窗 -->
    <div v-if="modal" class="modal-mask" @click.self="closeModal">
      <div class="modal glass-strong">
        <div class="modal-head">
          <h3>{{ editing ? '编辑标签' : '新增标签' }}</h3>
          <button class="modal-close" @click="closeModal">×</button>
        </div>

        <label>名称 *</label>
        <input v-model="form.name" type="text" placeholder="如：飞书多维表格" @keyup.enter="save" />

        <label>网址 *</label>
        <input v-model="form.url" type="text" placeholder="https://..." @keyup.enter="save" />

        <label>Logo（选填）</label>
        <input
          v-model="form.logo"
          type="text"
          placeholder="留空自动识别；也可填 emoji（如 📊）或图片网址"
          @keyup.enter="save"
        />

        <p class="hint">
          网址没写 http/https 会自动补 https://；飞书 / 小红书 / 爱推广等常见站点会自动显示品牌标识
        </p>

        <div class="modal-actions">
          <button class="btn btn-ghost" @click="closeModal">取消</button>
          <button class="btn btn-primary" @click="save">{{ editing ? '保存修改' : '保存' }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
