import { createApp } from 'vue'
import ElementPlus from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import 'element-plus/dist/index.css'
import App from './App.vue'
import './assets/main.css'

// 全局中文语言包：日期选择器的月份/星期、分页器的文案都会跟着变成中文
createApp(App).use(ElementPlus, { locale: zhCn }).mount('#app')
