/**
 * 抓取用到的通用小工具：导航、等待、选择器探测。
 * 这些函数都作用于「内嵌浏览器」的 webContents。
 */
import { SITE } from './site.config.js'

/**
 * 注入到页面里的公共工具：跨顶层文档与同源 iframe 查找元素。
 * 卡片/弹窗可能渲染在顶层文档或某个同源 iframe 里，统一跨帧查找。
 */
export const PREAMBLE = `
function __allDocs() {
  const docs = [document]
  for (const f of document.querySelectorAll('iframe')) {
    try { if (f.contentDocument) docs.push(f.contentDocument) } catch (e) {}
  }
  return docs
}
function __findDoc(sel) {
  for (const d of __allDocs()) {
    try { if (d.querySelector(sel)) return d } catch (e) {}
  }
  return null
}
function __queryAll(sel) {
  let out = []
  for (const d of __allDocs()) {
    try { out = out.concat(Array.from(d.querySelectorAll(sel))) } catch (e) {}
  }
  return out
}
`

/** 简单延时 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 导航到指定地址，等待页面加载完成（did-finish-load）。
 * 超时也不报错，由后续的“等待选择器”逻辑兜底。
 */
export function navigateTo(wc, url) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      wc.removeListener('did-finish-load', onLoad)
      resolve(false)
    }, SITE.wait.pageLoadTimeout)

    const onLoad = () => {
      clearTimeout(timer)
      wc.removeListener('did-finish-load', onLoad)
      resolve(true)
    }

    wc.once('did-finish-load', onLoad)
    wc.loadURL(url)
  })
}

/** 判断某个 CSS 选择器当前是否存在（返回布尔值） */
export async function hasSelector(wc, selector) {
  if (!selector || String(selector).trim() === '') return false
  return await wc.executeJavaScript(
    `!!document.querySelector(${JSON.stringify(selector)})`
  )
}

/**
 * 轮询等待某个选择器出现，直到超时。
 * 返回 true（出现）或 false（超时）。
 */
export async function waitForSelector(wc, selector, timeout = SITE.wait.selectorTimeout) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await hasSelector(wc, selector)) return true
    await sleep(300)
  }
  return false
}
