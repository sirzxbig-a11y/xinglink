import { contextBridge, ipcRenderer } from 'electron'

// 通过 contextBridge 暴露受控 API 给渲染进程：
// 渲染进程没有直接访问 Node / Electron 的能力，只能调用这里白名单化的方法。
const api = {
  // 运行平台（'darwin' / 'win32' / 'linux'）—— 供渲染层做分平台样式微调
  platform: process.platform,

  // 数据库自检
  getDbStatus: () => ipcRenderer.invoke('db:status'),

  // 设置（账号密码）
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (payload) => ipcRenderer.invoke('settings:save', payload),

  // 登录与抓取
  autoLogin: (account, password) => ipcRenderer.invoke('login:auto', { account, password }),
  continueAfterCaptcha: () => ipcRenderer.invoke('login:continue'),
  runScrape: (mode) => ipcRenderer.invoke('scrape:run', mode),

  // 品牌 CRUD
  listBrands: () => ipcRenderer.invoke('brand:list'),
  createBrand: (data) => ipcRenderer.invoke('brand:create', data),
  updateBrand: (id, data) => ipcRenderer.invoke('brand:update', { id, data }),
  deleteBrand: (id) => ipcRenderer.invoke('brand:delete', id),

  // 客户 CRUD
  listCustomers: () => ipcRenderer.invoke('customer:list'),
  createCustomer: (data) => ipcRenderer.invoke('customer:create', data),
  updateCustomer: (id, data) => ipcRenderer.invoke('customer:update', { id, data }),
  deleteCustomer: (id) => ipcRenderer.invoke('customer:delete', id),

  // 明细 CRUD（含复投判定 / 状态联动）
  listDetails: () => ipcRenderer.invoke('detail:list'),
  listInfluencers: () => ipcRenderer.invoke('detail:influencers'),
  renameInfluencer: (from, to) => ipcRenderer.invoke('detail:rename-influencer', { from, to }),
  confirmPayback: (id) => ipcRenderer.invoke('detail:confirm-payback', id),
  // 博主排期
  listSchedules: (month) => ipcRenderer.invoke('schedule:list', month),
  createSchedule: (data) => ipcRenderer.invoke('schedule:create', data),
  updateSchedule: (id, data) => ipcRenderer.invoke('schedule:update', { id, data }),
  deleteSchedule: (id) => ipcRenderer.invoke('schedule:delete', id),
  searchSchedules: (keyword) => ipcRenderer.invoke('schedule:search', keyword),
  // 飞书排期（单向拉取）
  getFeishuConfig: () => ipcRenderer.invoke('feishu:config:get'),
  saveFeishuConfig: (cfg) => ipcRenderer.invoke('feishu:config:save', cfg),
  syncFeishuSchedule: () => ipcRenderer.invoke('feishu:sync-schedule'),
  // 快捷标签
  listTabLinks: () => ipcRenderer.invoke('tab:list'),
  createTabLink: (data) => ipcRenderer.invoke('tab:create', data),
  updateTabLink: (id, data) => ipcRenderer.invoke('tab:update', { id, data }),
  deleteTabLink: (id) => ipcRenderer.invoke('tab:delete', id),
  openTabLink: (url) => ipcRenderer.invoke('tab:open', url),

  // 博主刊例
  listInfluencerRates: () => ipcRenderer.invoke('rate:list'),
  createInfluencerRate: (data) => ipcRenderer.invoke('rate:create', data),
  updateInfluencerRate: (id, data) => ipcRenderer.invoke('rate:update', { id, data }),
  deleteInfluencerRate: (id) => ipcRenderer.invoke('rate:delete', id),

  // 博主名主表
  listInfluencersMaster: () => ipcRenderer.invoke('influencer:list'),
  createInfluencerMaster: (name) => ipcRenderer.invoke('influencer:create', name),
  deleteInfluencerMaster: (id) => ipcRenderer.invoke('influencer:delete', id),

  // 双月数据
  getBiMonthData: () => ipcRenderer.invoke('bimonth:get'),
  setBiMonthTarget: (value) => ipcRenderer.invoke('bimonth:set-target', value),

  // 博主地址
  listAddresses: () => ipcRenderer.invoke('address:list'),
  createAddress: (data) => ipcRenderer.invoke('address:create', data),
  updateAddress: (id, data) => ipcRenderer.invoke('address:update', { id, data }),
  deleteAddress: (id) => ipcRenderer.invoke('address:delete', id),

  // 安全打开外部链接（主进程有白名单校验）
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  createDetail: (data, opts) =>
    ipcRenderer.invoke('detail:create', { data, confirmedReinvest: opts?.confirmedReinvest }),
  updateDetail: (id, data) => ipcRenderer.invoke('detail:update', { id, data }),
  deleteDetail: (id) => ipcRenderer.invoke('detail:delete', id),

  // 抓取批量复投确认
  confirmReinvest: (rows) => ipcRenderer.invoke('reinvest:confirm', rows),

  // 控制内嵌浏览器显隐与左侧留白
  setBrowser: (visible, left) => ipcRenderer.invoke('view:set-browser', { visible, left }),

  // 导出数据（主进程弹保存框并写文件）
  exportSave: (payload) => ipcRenderer.invoke('export:save', payload),

  // 手动刷新右侧内嵌网页（白屏兜底）
  reloadBrowser: () => ipcRenderer.invoke('browser:reload'),

  // 数据分析仪表盘
  getDashboard: (timeType, timeValue) => ipcRenderer.invoke('dashboard:get', { timeType, timeValue }),
  getReinvestCustomers: (timeType, timeValue) =>
    ipcRenderer.invoke('dashboard:reinvest', { timeType, timeValue }),
  getReinvestCustomersByInfluencer: (timeType, timeValue) =>
    ipcRenderer.invoke('dashboard:reinvestDetails', { timeType, timeValue }),
  getDashboardDetails: (timeType, timeValue, dimension, value) =>
    ipcRenderer.invoke('dashboard:details', { timeType, timeValue, dimension, value }),

  // 订阅主进程推送的状态（返回取消订阅函数）
  onStatus: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('scrape:status', listener)
    return () => ipcRenderer.removeListener('scrape:status', listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
