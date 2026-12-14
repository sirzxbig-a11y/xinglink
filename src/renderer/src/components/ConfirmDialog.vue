<script setup>
// 通用确认弹窗（复投确认等场景复用）
defineProps({
  visible: Boolean,
  title: { type: String, default: '请确认' },
  message: { type: String, default: '' },
  items: { type: Array, default: () => [] }, // 每项为 { label }，用于展示待确认清单
  confirmText: { type: String, default: '确认' },
  cancelText: { type: String, default: '取消' },
  busy: Boolean
})
defineEmits(['confirm', 'cancel'])
</script>

<template>
  <div v-if="visible" class="modal-mask" @click.self="$emit('cancel')">
    <div class="modal glass-strong">
      <div class="modal-head">
        <h3>{{ title }}</h3>
      </div>
      <p v-if="message" class="modal-msg">{{ message }}</p>
      <ul v-if="items.length" class="modal-list">
        <li v-for="(it, i) in items" :key="i">{{ it.label }}</li>
      </ul>
      <div class="modal-actions">
        <button class="btn btn-ghost" :disabled="busy" @click="$emit('cancel')">{{ cancelText }}</button>
        <button class="btn btn-primary" :disabled="busy" @click="$emit('confirm')">{{ confirmText }}</button>
      </div>
    </div>
  </div>
</template>
