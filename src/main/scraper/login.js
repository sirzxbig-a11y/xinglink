/**
 * 自动登录 + 验证码兜底。
 * 通过 webContents.executeJavaScript 在真实登录页里注入 JS，
 * 自动填入账号密码并点击登录按钮。
 */
import { SITE } from './site.config.js'
import { navigateTo, sleep, hasSelector, waitForSelector } from './helpers.js'

/** 判断当前是否停留在登录页 */
export async function isOnLoginPage(wc) {
  const url = (wc.getURL() || '').toLowerCase()
  if (url.includes('login')) return true
  // 兜底：登录表单里的账号输入框还在，就说明还在登录页
  return await hasSelector(wc, SITE.login.username)
}

/** 判断是否已登录成功（依据 successMarker 或“已离开登录页”） */
export async function isLoggedIn(wc) {
  if (SITE.login.successMarker && SITE.login.successMarker.trim() !== '') {
    return await hasSelector(wc, SITE.login.successMarker)
  }
  return !(await isOnLoginPage(wc))
}

/** 检测页面是否出现了验证码 / 滑块 */
export async function hasCaptcha(wc) {
  for (const marker of SITE.captcha.markers) {
    if (await hasSelector(wc, marker)) return true
  }
  return false
}

/**
 * 自动登录。
 * @param {import('electron').WebContents} wc
 * @param {string} account 账号
 * @param {string} password 密码
 * @returns {Promise<{status:'ok'|'captcha'|'error', message?:string}>}
 */
export async function autoLogin(wc, account, password) {
  // 1. 确保在登录页
  if (!(await isOnLoginPage(wc))) {
    await navigateTo(wc, SITE.loginUrl)
  }

  // 2. 等待账号输入框出现
  const ready = await waitForSelector(wc, SITE.login.username)
  if (!ready) {
    return {
      status: 'error',
      message: '未找到账号输入框。请检查 src/main/scraper/site.config.js 中 login.username 选择器。',
    }
  }

  // 3. 注入 JS：填账号、填密码、点登录（Ant Design / React 受控组件）
  const result = await wc.executeJavaScript(`
    (async function () {
      // 用原生 value setter 写入，绕过 React 对 value 的劫持，
      // 再派发 input/change 事件触发 React 的 onChange（受控组件）。
      const setValue = (el, value) => {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
        const desc = Object.getOwnPropertyDescriptor(proto, 'value')
        if (desc && desc.set) desc.set.call(el, value)
        else el.value = value
        el.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
        el.dispatchEvent(new Event('change', { bubbles: true, composed: true }))
      }
      const u = document.querySelector(${JSON.stringify(SITE.login.username)})
      const p = document.querySelector(${JSON.stringify(SITE.login.password)})
      const b = document.querySelector(${JSON.stringify(SITE.login.submit)})
      if (!u) return { ok: false, missing: 'username' }
      if (!p) return { ok: false, missing: 'password' }
      if (!b) return { ok: false, missing: 'submit' }

      u.focus()
      setValue(u, ${JSON.stringify(account)})
      p.focus()
      setValue(p, ${JSON.stringify(password)})

      // 等待 React 批量更新完成、登录按钮解除 disabled 后再点击
      await new Promise((r) => setTimeout(r, 300))

      b.click()
      return { ok: true }
    })()
  `)

  if (!result || result.ok !== true) {
    return {
      status: 'error',
      message: `登录控件缺失：${result?.missing || '未知'}（请检查 site.config.js 登录选择器）`,
    }
  }

  // 4. 等待登录结果（跳转）
  await sleep(SITE.wait.afterLoginWait)

  // 5. 验证码 / 滑块兜底：出现则暂停，交给用户手动完成
  if (await hasCaptcha(wc)) {
    return { status: 'captcha', message: '检测到验证码/滑块，请手动完成' }
  }

  // 6. 判断是否登录成功
  if (await isLoggedIn(wc)) {
    return { status: 'ok', message: '登录成功' }
  }
  return { status: 'captcha', message: '尚未确认登录成功（可能需验证码），请手动检查' }
}
