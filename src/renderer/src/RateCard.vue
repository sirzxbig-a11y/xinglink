<script setup>
import { ref, onMounted } from 'vue'
import { pushToast } from './store.js'

const rates = ref([])
const loading = ref(false)
const modal = ref(false)
const editing = ref(null)

function emptyForm() {
  return {
    xhs_name: '',
    xhs_id: '',
    xhs_link: '',
    intro: '',
    tags: '',
    base: '',
    fans_count: '',
    coop_mode: '',
    price_mix: '',
    price_small: '',
    price_big: '',
  }
}
const form = ref(emptyForm())

async function load() {
  loading.value = true
  try {
    rates.value = (await window.api.listInfluencerRates()) || []
  } catch (e) {
    pushToast('error', '加载失败：' + (e?.message || e))
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editing.value = null
  form.value = emptyForm()
  modal.value = true
}

function openEdit(row) {
  editing.value = row
  form.value = { ...emptyForm(), ...row }
  modal.value = true
}

function closeModal() {
  modal.value = false
  editing.value = null
}

async function save() {
  const name = String(form.value.xhs_name || '').trim()
  if (!name) {
    pushToast('warn', '博主名称不能为空')
    return
  }

  // 纯对象 + 基本类型，安全走 IPC
  const payload = {}
  for (const k of Object.keys(emptyForm())) {
    payload[k] = String(form.value[k] ?? '').trim()
  }
  payload.xhs_name = name

  try {
    if (editing.value) {
      await window.api.updateInfluencerRate(editing.value.id, payload)
      pushToast('success', '刊例已更新')
    } else {
      await window.api.createInfluencerRate(payload)
      pushToast('success', '刊例已添加')
    }
    closeModal()
    await load()
  } catch (e) {
    pushToast('error', '保存失败：' + (e?.message || e))
  }
}

async function remove() {
  if (!editing.value) return
  if (!window.confirm(`确定删除「${editing.value.xhs_name}」的刊例吗？`)) return
  const id = editing.value.id
  try {
    await window.api.deleteInfluencerRate(id)
    pushToast('success', '已删除')
    closeModal()
    await load()
  } catch (e) {
    pushToast('error', '删除失败：' + (e?.message || e))
  }
}

// 表格行内删除（二次确认）
async function removeRow(row) {
  if (!row) return
  if (!window.confirm(`确定删除「${row.xhs_name}」的刊例吗？`)) return
  try {
    await window.api.deleteInfluencerRate(row.id)
    pushToast('success', '已删除')
    await load()
  } catch (e) {
    pushToast('error', '删除失败：' + (e?.message || e))
  }
}

// 用系统默认浏览器打开链接
async function openLink(url) {
  const u = String(url || '').trim()
  if (!u) return
  try {
    const r = await window.api.openTabLink(u)
    if (r && r.ok === false) {
      pushToast('error', '打开失败：' + (r.error || '未知错误'))
    }
  } catch (e) {
    pushToast('error', '打开失败：' + (e?.message || e))
  }
}

async function copyText(text, tip) {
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
    pushToast('success', '✅ ' + tip)
  } catch (e) {
    pushToast('error', '复制失败：' + (e?.message || e))
  }
}

/** 三种报价的复制模板 */
async function copyRate(row, type) {
  const conf = {
    mix: { label: '单坑单链接', value: row.price_mix, tip: '单坑文案已复制' },
    small: { label: '小专场', value: row.price_small, tip: '小专场文案已复制' },
    big: { label: '单品牌专场', value: row.price_big, tip: '大专场文案已复制' },
  }[type]
  if (!conf) return

  const lines = [
    `博主：${row.xhs_name || '暂无'}`,
    `小红书ID：${row.xhs_id || '暂无'}`,
    `小红书链接：${row.xhs_link || '暂无'}`,
    `Base：${row.base || '暂无'}`,
    `${conf.label}：${conf.value || '暂无'}`,
  ]
  await copyText(lines.join('\n'), conf.tip)
}

onMounted(load)
</script>

<template>
  <div class="page rate-page">
    <div class="page-sticky">
      <header class="page-header glass">
        <div>
          <h2 class="page-title">博主刊例</h2>
          <p class="page-sub">共 {{ rates.length }} 位博主</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" @click="openCreate">+ 新增刊例</button>
        </div>
      </header>
    </div>

    <section class="rate-table-card glass">
      <div class="rate-table-wrap" v-loading="loading">
        <el-table :data="rates" border stripe style="width: 100%" empty-text="暂无刊例，点右上角「+ 新增刊例」">
          <el-table-column label="博主名称" width="140" fixed>
            <template #default="{ row }">
              <span class="rate-name" title="点击编辑" @click="openEdit(row)">{{ row.xhs_name }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="xhs_id" label="小红书ID" width="120" />
          <el-table-column label="小红书链接" width="220">
            <template #default="{ row }">
              <span
                v-if="row.xhs_link"
                class="rate-link"
                :title="row.xhs_link"
                @click.stop="openLink(row.xhs_link)"
              >
                {{ row.xhs_link }}
              </span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column prop="intro" label="简介" width="260" show-overflow-tooltip />
          <el-table-column prop="tags" label="达人标签" width="160" show-overflow-tooltip />
          <el-table-column prop="base" label="Base" width="90" />
          <el-table-column prop="fans_count" label="粉丝数" width="90" />
          <el-table-column prop="coop_mode" label="合作模式" width="110" />
          <el-table-column prop="price_mix" label="混播报价" width="140" show-overflow-tooltip />
          <el-table-column prop="price_small" label="拼专场报价" width="140" show-overflow-tooltip />
          <el-table-column prop="price_big" label="单品牌专场报价" width="150" show-overflow-tooltip />

          <el-table-column label="操作" width="320" fixed="right">
            <template #default="{ row }">
              <div class="rate-ops">
                <button class="btn-link" @click.stop="openEdit(row)">编辑</button>
                <button class="btn-link danger" @click.stop="removeRow(row)">删除</button>
                <button class="btn-link" @click.stop="copyRate(row, 'mix')">复制单坑</button>
                <button class="btn-link" @click.stop="copyRate(row, 'small')">复制小专场</button>
                <button class="btn-link" @click.stop="copyRate(row, 'big')">复制大专场</button>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </section>

    <!-- 新增 / 编辑弹窗 -->
    <div v-if="modal" class="modal-mask" @click.self="closeModal">
      <div class="modal glass-strong rate-modal">
        <div class="modal-head">
          <h3>{{ editing ? '编辑刊例' : '新增刊例' }}</h3>
          <button class="modal-close" @click="closeModal">×</button>
        </div>

        <div class="rate-form-grid">
          <div>
            <label>博主名称 *</label>
            <input v-model="form.xhs_name" type="text" placeholder="博主名称" />
          </div>
          <div>
            <label>小红书ID</label>
            <input v-model="form.xhs_id" type="text" placeholder="如 416253629" />
          </div>
          <div class="span-2">
            <label>小红书链接</label>
            <input v-model="form.xhs_link" type="text" placeholder="https://www.xiaohongshu.com/user/profile/..." />
          </div>
          <div>
            <label>Base地</label>
            <input v-model="form.base" type="text" placeholder="如 杭州" />
          </div>
          <div>
            <label>粉丝数（w）</label>
            <input v-model="form.fans_count" type="text" placeholder="如 40.6" />
          </div>
          <div>
            <label>合作模式</label>
            <input v-model="form.coop_mode" type="text" placeholder="如 混播 / 专场" />
          </div>
          <div>
            <label>达人标签</label>
            <input v-model="form.tags" type="text" placeholder="如 美妆 / 穿搭" />
          </div>
          <div>
            <label>混播/单坑报价</label>
            <input v-model="form.price_mix" type="text" placeholder="如 18000+佣金" />
          </div>
          <div>
            <label>拼专场/小专场报价</label>
            <input v-model="form.price_small" type="text" placeholder="如 25000+佣金" />
          </div>
          <div class="span-2">
            <label>单品牌专场/大专场报价</label>
            <input v-model="form.price_big" type="text" placeholder="如 45000+佣金" />
          </div>
          <div class="span-2">
            <label>简介</label>
            <el-input
              v-model="form.intro"
              type="textarea"
              :rows="6"
              placeholder="达人简介、数据表现、过往案例等"
              style="width: 100%"
            />
          </div>
        </div>

        <div class="modal-actions rate-modal-actions">
          <button v-if="editing" class="btn btn-danger" @click="remove">删除</button>
          <span class="spacer"></span>
          <button class="btn btn-ghost" @click="closeModal">取消</button>
          <button class="btn btn-primary" @click="save">{{ editing ? '保存修改' : '保存' }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
