<script setup>
// ECharts 轻量封装：自动初始化 / setOption / resize，并透传点击事件（用于下钻）
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import * as echarts from 'echarts'

const props = defineProps({
  option: { type: Object, required: true },
  height: { type: String, default: '320px' }
})
const emit = defineEmits(['click'])

const el = ref(null)
let chart = null
let ro = null

function render() {
  if (chart && props.option) chart.setOption(props.option, true)
}
function resize() {
  chart && chart.resize()
}

onMounted(() => {
  chart = echarts.init(el.value)
  render()
  chart.on('click', (params) => emit('click', params))
  ro = new ResizeObserver(resize)
  ro.observe(el.value)
  window.addEventListener('resize', resize)
})

watch(() => props.option, render, { deep: true })

onBeforeUnmount(() => {
  ro && ro.disconnect()
  window.removeEventListener('resize', resize)
  chart && chart.dispose()
  chart = null
})
</script>

<template>
  <div ref="el" class="vchart" :style="{ height }"></div>
</template>

<style scoped>
.vchart {
  width: 100%;
}
</style>
