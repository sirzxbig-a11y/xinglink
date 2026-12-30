import { app, BrowserWindow, WebContentsView, ipcMain, dialog, shell, screen } from 'electron'
import { join } from 'node:path'
import { writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { initDatabase, countRows, listTables } from './db/index.js'
import { AitangScraper } from './scraper/index.js'
import { SITE } from './scraper/site.config.js'
import { getCredentials, saveCredentials } from './scraper/settings.js'
import { getFeishuConfig, saveFeishuConfig, syncScheduleFromFeishu } from './sync/feishu.js'
import * as crud from './services/crud.js'
import { getDashboard, getDashboardDetails, getReinvestCustomers, getReinvestCustomersByInfluencer } from './services/dashboard.js'
import { getBiMonthData, saveBiMonthTarget } from './services/bimonth.js'
import {
  listInfluencersMaster,
  createInfluencerMaster,
  deleteInfluencerMaster,
  listInfluencerRates,
  createInfluencerRate,
  updateInfluencerRate,
  deleteInfluencerRate,
  listTabLinks,
  createTabLink,
  updateTabLink,
  deleteTabLink,
} from './db/index.js'

const DB_FILENAME = 'brand-influencer.db'
// 外部链接白名单：只要是我们自己公司的飞书域名，一律允许打开
// （表单 / 多维表格 / 文档等都走同一个域名，没必要再按路径细分）
const ALLOWED_EXTERNAL_HOST = 'n01829mgv57.feishu.cn'

const DEFAULT_BROWSER_LEFT = 620 // 控制台页左侧留白：导航 220 + 面板 400，浏览器从 620px 起覆盖右侧

let mainWindow = null
let scraper = null
let browserView = null
let browserVisible = false // 默认进入「数据管理」页，浏览器隐藏；切到「控制台」时再显示
let browserLeft = DEFAULT_BROWSER_LEFT
let browserLoaded = false // 浏览器是否成功加载过页面（用于白屏兜底补加载）
let lastBrowserVisible = false // 上一次的可见状态：只在「隐藏→显示」瞬间强制重绘一次

/** 把抓取状态推送给渲染进程（发送前先 JSON 深拷贝成纯对象，避免不可序列化对象报错） */
function emitStatus(type, message, result) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  try {
    const payload = JSON.parse(JSON.stringify({ type, message, result }))
    mainWindow.webContents.send('scrape:status', payload)
  } catch {
    // 序列化失败兜底：只发纯字符串，绝不让 IPC 抛错
    try {
      mainWindow.webContents.send('scrape:status', {
        type: 'error',
        message: String(message || ''),
        result: undefined
      })
    } catch {
      /* 忽略 */
    }
  }
}

/** 诊断日志：打印浏览器视图当前状态（坐标/可见性/URL/加载状态） */
function logBrowserState(tag) {
  try {
    const [w, h] = mainWindow ? mainWindow.getContentSize() : [0, 0]
    const b = browserView ? browserView.getBounds() : null
    const url = browserView ? browserView.webContents.getURL() : ''
    const vis =
      browserView && typeof browserView.getVisible === 'function' ? browserView.getVisible() : 'n/a'
    console.log(
      `[browser] ${tag}: want=${browserVisible} getVisible=${vis} left=${browserLeft} win=${w}x${h} bounds=${JSON.stringify(b)} loaded=${browserLoaded} url=${url}`
    )
  } catch (e) {
    /* ignore */
  }
}

/** 按当前可见性应用内嵌浏览器布局 */
function applyBrowserBounds() {
  if (!browserView || !mainWindow) {
    console.log(`[browser] applyBrowserBounds 跳过：browserView=${!!browserView} mainWindow=${!!mainWindow}`)
    return
  }
  try {
    const [w, h] = mainWindow.getContentSize()
    if (browserVisible) {
      const width = Math.max(1, w - browserLeft)
      if (typeof browserView.setVisible === 'function') {
        try { browserView.setVisible(true) } catch (e) { /* ignore */ }
      }
      browserView.setBounds({ x: browserLeft, y: 0, width, height: h })

      const url = browserView.webContents.getURL()
      const wasHidden = !lastBrowserVisible

      if (!browserLoaded || !url || url === 'about:blank') {
        // 从未加载成功 / 当前是空白页 → 强制重载
        try { browserView.webContents.loadURL(SITE.loginUrl) } catch (e) { /* ignore */ }
      } else if (wasHidden) {
        // 只在「隐藏→显示」的瞬间抖动 1px，强制 Chromium 重新 layout + paint。
        // （WebContentsView 从隐藏恢复时经常不重绘，表现为右侧一片灰白）
        setTimeout(() => {
          try {
            if (!browserView || !mainWindow) return
            const [w2, h2] = mainWindow.getContentSize()
            const width2 = Math.max(2, w2 - browserLeft)
            browserView.setBounds({ x: browserLeft, y: 0, width: width2 - 1, height: h2 })
            setTimeout(() => {
              try {
                browserView.setBounds({ x: browserLeft, y: 0, width: width2, height: h2 })
              } catch (e) { /* ignore */ }
            }, 16)
          } catch (e) { /* ignore */ }
        }, 40)
      }
      lastBrowserVisible = true
    } else {
      if (typeof browserView.setVisible === 'function') {
        try { browserView.setVisible(false) } catch (e) { /* ignore */ }
      }
      browserView.setBounds({ x: 0, y: 0, width: 0, height: 0 })
      lastBrowserVisible = false
    }
  } catch (e) {
    console.error('[browser] applyBrowserBounds 出错:', e)
  }
  logBrowserState('applyBrowserBounds')
}

/** 创建内嵌浏览器（Electron 原生 WebContentsView），加载爱推广后台 */
function createBrowserView(win) {
  const view = new WebContentsView({
    webPreferences: {
      partition: 'persist:aitung', // 独立持久会话：登录态（cookie）会被保留，重启后不用重新登录
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  browserView = view
  win.contentView.addChildView(view)

  // 布局：左侧留 280px 给控制面板，右侧全部作为内嵌浏览器
  applyBrowserBounds()
  win.on('resize', applyBrowserBounds)

  // 拦截 target=_blank 之类的新窗口请求，统一在内嵌浏览器里打开
  view.webContents.setWindowOpenHandler(({ url }) => {
    view.webContents.loadURL(url)
    return { action: 'deny' }
  })

  // 加载成功标记（用于白屏兜底）
  view.webContents.on('did-finish-load', () => {
    browserLoaded = true
  })
  // 加载失败提示，避免死白
  view.webContents.on('did-fail-load', (_e, code, desc, url) => {
    if (code === -3) return // ERR_ABORTED：正常跳转，不算失败
    emitStatus('warn', `内嵌浏览器加载失败：${desc || code}（${url || ''}），请检查网络`)
  })

  // 默认加载登录页
  view.webContents.loadURL(SITE.loginUrl)

  return view
}

function createWindow() {
  // Windows 上 125% / 150% 缩放很常见，1400×900 可能超出可用工作区，窗口会被系统压缩
  // （内容被挤成一团）。这里只在 Windows 上按主屏工作区收一下，macOS 保持原样。
  let width = 1400
  let height = 900
  if (process.platform === 'win32') {
    const { workAreaSize } = screen.getPrimaryDisplay()
    width = Math.min(1400, Math.max(1024, workAreaSize.width - 60))
    height = Math.min(900, Math.max(680, workAreaSize.height - 60))
  }

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: '星 Link',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  mainWindow = win

  win.on('ready-to-show', () => win.show())

  // 开发模式走 electron-vite 的 dev server，生产模式加载打包产物
  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  const view = createBrowserView(win)
  scraper = new AitangScraper(view, emitStatus)

  return win
}

function registerIpc() {
  // 数据库状态自检
  ipcMain.handle('db:status', () => ({
    tables: listTables(),
    brands: countRows('brands'),
    customers: countRows('customers'),
    details: countRows('details')
  }))

  // 设置：读取 / 保存账号密码
  ipcMain.handle('settings:get', () => getCredentials())
  ipcMain.handle('settings:save', (_e, { account, password }) => {
    saveCredentials(account, password)
    return { ok: true }
  })

  // 自动登录
  ipcMain.handle('login:auto', async (_e, { account, password }) => {
    try {
      return await scraper.autoLogin(account, password)
    } catch (err) {
      const message = String(err?.message || err)
      emitStatus('error', message)
      return { status: 'error', message }
    }
  })

  // 我已登录，继续抓取（验证码完成后）
  ipcMain.handle('login:continue', async () => {
    try {
      return await scraper.continueAfterCaptcha()
    } catch (err) {
      const message = String(err?.message || err)
      emitStatus('error', message)
      return { status: 'error', message }
    }
  })

  // 手动抓取
  ipcMain.handle('scrape:run', async (_e, mode) => {
    try {
      return await scraper.scrape(mode)
    } catch (err) {
      const message = String(err?.message || err)
      emitStatus('error', message)
      return { status: 'error', message }
    }
  })

  // ===== 数据 CRUD（状态联动 + 复投判定） =====
  ipcMain.handle('brand:list', () => crud.listBrands())
  ipcMain.handle('brand:create', (_e, data) => crud.createBrand(data))
  ipcMain.handle('brand:update', (_e, { id, data }) => crud.updateBrand(id, data))
  ipcMain.handle('brand:delete', (_e, id) => crud.deleteBrand(id))

  ipcMain.handle('customer:list', () => crud.listCustomers())
  ipcMain.handle('customer:create', (_e, data) => crud.createCustomer(data))
  ipcMain.handle('customer:update', (_e, { id, data }) => crud.updateCustomer(id, data))
  ipcMain.handle('customer:delete', (_e, id) => crud.deleteCustomer(id))

  ipcMain.handle('detail:list', () => crud.listDetails())
  ipcMain.handle('detail:influencers', () => crud.listInfluencers())
  ipcMain.handle('detail:rename-influencer', (_e, { from, to }) => crud.renameInfluencer(from, to))
  ipcMain.handle('detail:confirm-payback', (_e, id) => crud.confirmPayback(id))
  // 博主排期
  ipcMain.handle('schedule:list', (_e, month) => crud.listSchedules(month))
  ipcMain.handle('schedule:create', (_e, data) => {
    console.log('接收到的排期数据:', data)
    return crud.addSchedule(data)
  })
  ipcMain.handle('schedule:update', (_e, { id, data }) => {
    console.log('接收到的排期数据:', { id, data })
    return crud.editSchedule(id, data)
  })
  ipcMain.handle('schedule:delete', (_e, id) => crud.removeSchedule(id))
  ipcMain.handle('schedule:search', (_e, keyword) => crud.searchSchedules(keyword))

  // 飞书排期：单向拉取（只读，不推送）
  ipcMain.handle('feishu:config:get', () => getFeishuConfig())
  ipcMain.handle('feishu:config:save', (_e, cfg) => saveFeishuConfig(cfg))
  // 快捷标签
  ipcMain.handle('tab:list', () => listTabLinks())
  ipcMain.handle('tab:create', (_e, data) => createTabLink(data))
  ipcMain.handle('tab:update', (_e, { id, data }) => updateTabLink(id, data))
  ipcMain.handle('tab:delete', (_e, id) => deleteTabLink(id))

  // 打开任意 http/https 链接（用系统默认浏览器）
  ipcMain.handle('tab:open', async (_e, rawUrl) => {
    let u
    try {
      u = new URL(String(rawUrl || ''))
    } catch (e) {
      return { ok: false, error: 'URL 格式不合法' }
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { ok: false, error: '只允许 http / https 链接' }
    }
    try {
      await shell.openExternal(u.toString())
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  // 博主刊例
  ipcMain.handle('rate:list', () => listInfluencerRates())
  ipcMain.handle('rate:create', (_e, data) => {
    if (!String(data?.xhs_name || '').trim()) throw new Error('博主名称不能为空')
    return createInfluencerRate(data)
  })
  ipcMain.handle('rate:update', (_e, { id, data }) => {
    if (!String(data?.xhs_name || '').trim()) throw new Error('博主名称不能为空')
    return updateInfluencerRate(id, data)
  })
  ipcMain.handle('rate:delete', (_e, id) => deleteInfluencerRate(id))

  // 博主名主表（供新增明细下拉框预置）
  ipcMain.handle('influencer:list', () => listInfluencersMaster())
  ipcMain.handle('influencer:create', (_e, name) => createInfluencerMaster(name))
  ipcMain.handle('influencer:delete', (_e, id) => deleteInfluencerMaster(id))

  // 双月数据（全部基于当前系统时间动态计算）
  ipcMain.handle('bimonth:get', () => getBiMonthData())
  ipcMain.handle('bimonth:set-target', (_e, value) => saveBiMonthTarget(value))

  // 博主地址
  ipcMain.handle('address:list', () => crud.listAddressBook())
  ipcMain.handle('address:create', (_e, data) => crud.addAddress(data))
  ipcMain.handle('address:update', (_e, { id, data }) => crud.editAddress(id, data))
  ipcMain.handle('address:delete', (_e, id) => crud.removeAddress(id))

  // 安全打开外部链接（仅飞书表单）
  ipcMain.handle('shell:open-external', async (_e, rawUrl) => {
    let u
    try {
      u = new URL(String(rawUrl || ''))
    } catch (e) {
      return { ok: false, error: 'URL 格式不合法' }
    }
    if (u.protocol !== 'https:') return { ok: false, error: '只允许 https 链接' }
    if (u.hostname !== ALLOWED_EXTERNAL_HOST) {
      return { ok: false, error: `域名不在白名单：${u.hostname}` }
    }
    try {
      await shell.openExternal(u.toString())
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  ipcMain.handle('feishu:sync-schedule', async () => {
    console.log('开始同步飞书排期...')
    const r = await syncScheduleFromFeishu()
    console.log(`飞书排期同步完成：新增 ${r.inserted}，更新 ${r.updated}，跳过 ${r.skipped}（共 ${r.total} 条）`)
    return r
  })
  ipcMain.handle('detail:create', (_e, { data, confirmedReinvest }) =>
    crud.createDetail(data, { confirmedReinvest })
  )
  ipcMain.handle('detail:update', (_e, { id, data }) => crud.updateDetail(id, data))
  ipcMain.handle('detail:delete', (_e, id) => crud.deleteDetail(id))

  // 抓取批量复投确认
  ipcMain.handle('reinvest:confirm', async (_e, rows) => {
    try {
      const plain = JSON.parse(JSON.stringify(rows ?? []))
      return await crud.confirmReinvestRows(plain)
    } catch (err) {
      const message = String(err?.message || err)
      emitStatus('error', message)
      return { ok: false, message }
    }
  })

  // ===== 控制内嵌浏览器显隐与左侧留白（数据/仪表盘页隐藏，控制台页按 left 偏移覆盖右侧） =====
  ipcMain.handle('view:set-browser', (_e, { visible, left } = {}) => {
    console.log(`[browser] 收到 IPC view:set-browser: visible=${visible}, left=${left}`)
    if (typeof visible === 'boolean') browserVisible = visible
    if (typeof left === 'number') browserLeft = left
    applyBrowserBounds()
    return true
  })

  // ===== 手动刷新右侧内嵌网页（白屏兜底） =====
  ipcMain.handle('browser:reload', () => {
    try {
      if (browserView) browserView.webContents.reload()
      return true
    } catch (e) {
      return false
    }
  })

  // ===== 导出数据（弹系统保存框，写入 CSV） =====
  ipcMain.handle('export:save', async (_e, { defaultName, content } = {}) => {
    try {
      const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
        title: '导出数据',
        defaultPath: defaultName || `合作明细-${Date.now()}.csv`,
        filters: [
          { name: 'CSV 文件', extensions: ['csv'] },
          { name: '所有文件', extensions: ['*'] }
        ]
      })
      if (canceled || !filePath) return { ok: false, reason: 'canceled' }
      writeFileSync(filePath, String(content ?? ''), 'utf8')
      return { ok: true, filePath }
    } catch (e) {
      console.error('[export] 导出失败:', e)
      return { ok: false, reason: String(e && e.message ? e.message : e) }
    }
  })

  // ===== 数据分析仪表盘 =====
  ipcMain.handle('dashboard:get', (_e, { timeType, timeValue }) => getDashboard(timeType, timeValue))
  ipcMain.handle('dashboard:details', (_e, { timeType, timeValue, dimension, value }) =>
    getDashboardDetails(timeType, timeValue, { dimension, value })
  )
  ipcMain.handle('dashboard:reinvest', (_e, { timeType, timeValue }) =>
    getReinvestCustomers(timeType, timeValue)
  )
  ipcMain.handle('dashboard:reinvestDetails', (_e, { timeType, timeValue }) =>
    getReinvestCustomersByInfluencer(timeType, timeValue)
  )
}

/**
 * 固定的数据目录：~/Library/Application Support/brand-influencer-manager
 *
 * 不能直接用 app.getPath('userData')：打包后 app.name 会变成 productName
 * （如「星 Link」），数据目录随之改变，导致打包版读不到开发版的数据。
 */
function getDataDir() {
  const dir = join(app.getPath('appData'), 'brand-influencer-manager')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

app.whenReady().then(() => {
  // 初始化数据库（含 feishu_record_id 列，纯本地）
  initDatabase(join(getDataDir(), DB_FILENAME))

  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
