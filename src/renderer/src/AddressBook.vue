<script setup>
import { ref, computed, onMounted } from 'vue'
import { pushToast } from './store.js'

const addresses = ref([])
const search = ref('')
const selected = ref(null)
const modal = ref(false)
const editing = ref(null)
const form = ref({ influencer_name: '', address_text: '' })

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return addresses.value
  return addresses.value.filter((a) => (a.influencer_name || '').toLowerCase().includes(q))
})

async function load() {
  try {
    addresses.value = await window.api.listAddresses()
    if (selected.value) {
      const still = addresses.value.find((a) => a.id === selected.value.id)
      selected.value = still || null
    }
  } catch (e) {
    pushToast('error', '加载失败：' + (e?.message || e))
  }
}

function select(a) {
  selected.value = a
}

async function copyAddress() {
  if (!selected.value) return
  const text = selected.value.address_text || ''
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
    pushToast('success', '✅ 地址已复制')
  } catch (e) {
    pushToast('error', '复制失败：' + (e?.message || e))
  }
}

function openCreate() {
  editing.value = null
  form.value = { influencer_name: '', address_text: '' }
  modal.value = true
}

function openEdit(a) {
  editing.value = a
  form.value = {
    influencer_name: a.influencer_name || '',
    address_text: a.address_text || '',
  }
  modal.value = true
}

function closeModal() {
  modal.value = false
  editing.value = null
}

async function save() {
  const name = String(form.value.influencer_name || '').trim()
  const text = String(form.value.address_text || '').trim()
  const editId = editing.value ? editing.value.id : null

  if (!name) {
    pushToast('warn', '博主名称不能为空')
    return
  }
  if (!text) {
    pushToast('warn', '地址详情不能为空')
    return
  }

  // 纯对象 + 基本类型，安全走 IPC
  const payload = { influencer_name: name, address_text: text }

  try {
    if (editId) {
      await window.api.updateAddress(editId, payload)
      pushToast('success', '地址已更新')
    } else {
      await window.api.createAddress(payload)
      pushToast('success', '地址已添加')
    }
    closeModal()
    await load()
  } catch (e) {
    pushToast('error', '保存失败：' + (e?.message || e))
  }
}

async function remove(a) {
  if (!a) return
  if (!window.confirm(`确定删除「${a.influencer_name}」的地址吗？`)) return
  const id = a.id
  try {
    await window.api.deleteAddress(id)
    if (selected.value && selected.value.id === id) selected.value = null
    pushToast('success', '已删除')
    await load()
  } catch (e) {
    pushToast('error', '删除失败：' + (e?.message || e))
  }
}

onMounted(async () => {
  await load()
  if (addresses.value.length) selected.value = addresses.value[0]
})
</script>

<template>
  <div class="page">
    <div class="page-sticky">
      <header class="page-header glass">
        <div>
          <h2 class="page-title">博主地址</h2>
          <p class="page-sub">共 {{ addresses.length }} 位博主</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" @click="openCreate">+ 新增地址</button>
        </div>
      </header>
    </div>

    <div class="addr-body">
      <!-- 左：博主列表 -->
      <aside class="addr-list glass">
        <input v-model="search" type="text" class="addr-search" placeholder="搜索博主名称" />
        <ul class="addr-items">
          <li
            v-for="a in filtered"
            :key="a.id"
            class="addr-item"
            :class="{ active: selected && selected.id === a.id }"
            :title="a.influencer_name"
            @click="select(a)"
          >
            {{ a.influencer_name }}
          </li>
          <li v-if="!filtered.length" class="addr-empty">暂无记录</li>
        </ul>
      </aside>

      <!-- 右：地址详情 -->
      <section class="addr-detail glass">
        <template v-if="selected">
          <div class="addr-detail-head">
            <h3 class="addr-name">{{ selected.influencer_name }}</h3>
            <div class="addr-actions">
              <button class="btn btn-ghost" @click="copyAddress">一键复制</button>
              <button class="btn btn-ghost" @click="openEdit(selected)">编辑</button>
              <button class="btn btn-danger" @click="remove(selected)">删除</button>
            </div>
          </div>
          <pre class="addr-text">{{ selected.address_text }}</pre>
        </template>
        <div v-else class="addr-placeholder">请从左侧选择博主查看地址</div>
      </section>
    </div>

    <!-- 新增 / 编辑弹窗 -->
    <div v-if="modal" class="modal-mask" @click.self="closeModal">
      <div class="modal glass-strong addr-modal">
        <div class="modal-head">
          <h3>{{ editing ? '编辑地址' : '新增地址' }}</h3>
          <button class="modal-close" @click="closeModal">×</button>
        </div>

        <label>博主名称 *</label>
        <input v-model="form.influencer_name" type="text" placeholder="请输入博主名称" />

        <label>地址详情 *</label>
        <el-input
          v-model="form.address_text"
          type="textarea"
          :rows="10"
          placeholder="直接粘贴完整地址，保留换行"
          style="width: 100%"
        />

        <div class="modal-actions">
          <button class="btn btn-ghost" @click="closeModal">取消</button>
          <button class="btn btn-primary" @click="save">
            {{ editing ? '保存修改' : '保存' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
