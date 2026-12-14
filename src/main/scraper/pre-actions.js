/**
 * 抓取前的前置动作：清除时间筛选 + 勾选「只看我的」。
 * 每个动作都带强制等待，并输出明确日志（找到/未找到）。
 */
import { SITE } from './site.config.js'
import { sleep, PREAMBLE } from './helpers.js'

export async function runPreActions(wc, emit = () => {}) {
  emit('info', `前置动作：先等待 ${SITE.preActions.waitBefore / 1000} 秒…`)
  await sleep(SITE.preActions.waitBefore)

  // 1) 清除时间筛选
  emit('info', '查找【清除】按钮…')
  const clearResult = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      // 优先用主选择器
      let btn = __queryAll(${JSON.stringify(SITE.preActions.clear.selector)})[0]
      if (!btn) {
        // 文本兜底：找 a/span 里 innerText 含“清除”的
        const tags = __queryAll(${JSON.stringify(SITE.preActions.clear.tags)})
        btn = tags.find((el) => (el.innerText || '').trim().includes(${JSON.stringify(SITE.preActions.clear.text)}))
      }
      if (!btn) return { ok: false }
      btn.click()
      return { ok: true, label: (btn.innerText || '').trim().slice(0, 12) }
    })()
  `)
  if (clearResult?.ok) emit('success', `找到清除按钮，已点击（${clearResult.label || '清除'}）`)
  else emit('warn', '未找到【清除】按钮，跳过（可能当前无筛选条件）')

  // 2) 勾选「只看我的」
  emit('info', '查找【只看我的】复选框…')
  const mineResult = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const tags = __queryAll(${JSON.stringify(SITE.preActions.onlyMine.tags)})
      const text = ${JSON.stringify(SITE.preActions.onlyMine.text)}
      let el = null
      for (const t of tags) {
        if ((t.innerText || '').trim().includes(text)) { el = t; break }
      }
      if (!el) return { ok: false }
      // 点击包裹文字的父级 label（或 span），而不是原生 checkbox
      const target = el.closest('label') || el
      target.click()
      return { ok: true, label: (el.innerText || '').trim().slice(0, 12) }
    })()
  `)
  if (mineResult?.ok) emit('success', `找到复选框，已勾选（${mineResult.label || '只看我的'}）`)
  else emit('warn', '未找到【只看我的】复选框，跳过')

  emit('info', `前置动作完成，等待 ${SITE.preActions.waitAfter / 1000} 秒刷新列表…`)
  await sleep(SITE.preActions.waitAfter)
}
