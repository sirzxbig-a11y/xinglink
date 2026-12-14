/**
 * 抓取流程编排器（内嵌浏览器 + 爱推广后台）。
 * 对外提供：自动登录、验证码后继续、抓取（全量/增量）。
 */
import { SITE } from './site.config.js'
import { navigateTo } from './helpers.js'
import { autoLogin } from './login.js'
import { runPreActions } from './pre-actions.js'
import { scrapeAllPages } from './extract.js'
import { normalizeRows, normalizeDate, isWithinDays, daysAgoStr } from './transform.js'
import { insertScrapedDetails } from '../services/crud.js'
import { countRows } from '../db/index.js'

// 增量过滤天数：暂时放宽到 365 天，确保全量数据都能入库（测试用，之后可改回 7）
const INCREMENTAL_DAYS = 365

export class AitangScraper {
  /**
   * @param {import('electron').WebContentsView} view 内嵌浏览器视图
   * @param {(type:string, message:string, result?:any)=>void} emit 状态回传（发给渲染进程）
   */
  constructor(view, emit) {
    this.view = view
    this.emit = emit ?? (() => {})
  }

  get wc() {
    return this.view.webContents
  }

  /** 自动登录（自动填账号密码并点登录） */
  async autoLogin(account, password) {
    this.emit('info', '正在自动登录…')
    const res = await autoLogin(this.wc, account, password)
    this.emit(res.status === 'ok' ? 'success' : res.status, res.message || '')
    if (res.status === 'ok') {
      await navigateTo(this.wc, SITE.orderListUrl)
    }
    return res
  }

  /** 用户手动完成验证码后，继续：跳转订单列表并开始抓取 */
  async continueAfterCaptcha() {
    this.emit('info', '跳转到订单/合作列表页…')
    await navigateTo(this.wc, SITE.orderListUrl)
    return this.scrape('auto')
  }

  /**
   * 抓取数据并落库。
   * @param {'auto'|'full'|'incremental'} mode
   *   auto：首次抓取→全量；否则→增量（最近 7 天）
   */
  async scrape(mode = 'auto') {
    const isFirst = countRows('details') === 0
    // latest：只抓列表最前面的 5 张卡片（最新 5 条），不翻页、不做时间过滤
    const onlyLatest = mode === 'latest'
    const LATEST_LIMIT = 5
    const useIncremental = mode === 'incremental' || (mode === 'auto' && !isFirst)

    this.emit(
      'info',
      onlyLatest
        ? `快速抓取：只抓最新 ${LATEST_LIMIT} 条`
        : useIncremental
          ? '增量抓取：只拉取最近 7 天'
          : '全量抓取：拉取全部历史'
    )

    // 增量抓取的“提前停止翻页”：翻到“整页都是 7 天前数据”就停（假定列表按时间倒序）
    const cutoff = daysAgoStr(INCREMENTAL_DAYS)
    const shouldStop = useIncremental
      ? (rawPageRows) =>
          rawPageRows.length > 0 &&
          rawPageRows.every((r) => {
            const d = normalizeDate(r.cooperationTime)
            return d ? d < cutoff : true // 没有日期的行视为“旧数据”，继续往前翻
          })
      : undefined

    // 前置动作：清除时间筛选 + 勾选「只看我的」（含强制等待与日志）
    await runPreActions(this.wc, this.emit)

    const rawRows = await scrapeAllPages(this.wc, {
      paginate: !useIncremental && !onlyLatest, // 全量才翻页；最近 7 天 / 最新 5 条只抓当前页
      limit: onlyLatest ? LATEST_LIMIT : undefined,
      shouldStop,
      onPage: (page, n) => this.emit('info', `第 ${page} 页抓取完成（${n} 张卡片）`),
      onCard: (page, i, row) =>
        this.emit(
          'info',
          row?._fallback
            ? `第 ${page} 页第 ${i + 1} 张：弹窗未打开，用卡片文本兜底`
            : `正在抓取第 ${page} 页第 ${i + 1} 张卡片…`
        ),
      onDebug: (msg) => this.emit(msg.startsWith('未找到') ? 'warn' : 'info', msg),
    })

    if (rawRows.length === 0) {
      this.emit('warn', '没有抓到任何数据。请确认已登录、列表页已打开、且选择器已正确替换。')
      return { total: 0, inserted: 0, skipped: 0, dropped: 0 }
    }

    const { rows, dropped, droppedDetails } = normalizeRows(rawRows)

    // 打印全部丢弃原因（不省略，方便排查）
    for (const d of droppedDetails) {
      this.emit('warn', `丢弃数据：缺少字段[${d.reason}]，原始数据[${JSON.stringify(d.raw)}]`)
    }

    // 增量抓取：归一化后再按天数过滤（时间缺失的保留，不静默丢弃）
    let filtered = rows
    if (useIncremental) {
      const kept = []
      const filteredOut = []
      for (const r of rows) {
        if (isWithinDays(r, INCREMENTAL_DAYS)) kept.push(r)
        else filteredOut.push(r)
      }
      filtered = kept
      for (const r of filteredOut) {
        this.emit('warn', `过滤数据：单号[${r.order_id}]，时间[${r.cooperation_time}]`)
      }
      if (filteredOut.length) {
        this.emit('info', `增量过滤：${filteredOut.length} 条早于 ${INCREMENTAL_DAYS} 天，本次未拉取`)
      }
    }

    // 批量入库：意向回填 + 自动去重 + 非复投直接入库；复投返回待前端确认
    const { inserted, filled, skipped, reinvests } = await insertScrapedDetails(filtered)

    const result = {
      total: filtered.length,
      inserted,
      filled,
      skipped,
      dropped,
      reinvestCount: reinvests.length,
      mode: onlyLatest ? 'latest' : useIncremental ? 'incremental' : 'full',
    }

    this.emit(
      'success',
      `${onlyLatest ? '快速' : ''}抓取完成：读取 ${rawRows.length} 行，新增 ${inserted} 条，回填意向记录 ${filled} 条，跳过重复 ${skipped} 条` +
        (dropped ? `，丢弃脏数据 ${dropped} 条` : '')
    )

    // 复投判定弹窗
    if (reinvests.length) {
      this.emit('reinvest', `发现 ${reinvests.length} 条同客户同博主再次合作，请确认是否新起一行作为复投记录`, { reinvests })
    }

    this.emit('result', '', result)
    return result
  }
}
