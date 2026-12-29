/**
 * 从订单/合作列表（卡片式布局）提取数据。
 *
 * 流程：等卡片出现 → 遍历每张卡片 → 点击打开详情弹窗 → 强制等待 3 秒 →
 *       用精确 DOM 选择器提取字段（正则兜底） → 关闭弹窗 → 等 1 秒 → 下一张。
 *
 * 兼容 iframe：卡片/弹窗可能渲染在顶层文档或某个同源 iframe 里，统一跨帧查找。
 */
import { SITE } from './site.config.js'
import { sleep, PREAMBLE } from './helpers.js'

/** 取正则第 1 个捕获组并去空白；无捕获组时退回整个匹配 */
function firstMatch(re, text) {
  if (!re) return ''
  const m = String(text || '').match(re)
  if (!m) return ''
  return (m[1] !== undefined ? m[1] : m[0]).trim()
}

/** 从「品类：服饰/鞋包」这种文本里提取品类值 */
function extractCategory(rawText) {
  if (!rawText) return ''
  const m = String(rawText).match(/品类[：:]\s*(.+)/)
  return m ? (m[1] || '').trim() : ''
}

/**
 * 把 DOM 提取的「公共字段」+「每个博主区块的专属字段」组装成多行数据。
 * 一个弹窗里有几个博主区块，就返回几行；没有博主区块时回退为整弹窗单行。
 */
function parseDetailRows(detail) {
  const R = SITE.list.detail.regex
  const BR = SITE.list.detail.bloggerRegex
  const f = detail.raw || {}
  const text = detail.fullText || ''

  // 公共字段（弹窗顶部，所有博主共用）
  const common = {
    brandName: f.brand || firstMatch(R.brand, text),
    companyName: f.company || firstMatch(R.company, text),
    category: extractCategory(f.category) || firstMatch(R.category, text),
    cooperationTime: firstMatch(R.time, text),
    payback: f.payback || firstMatch(R.payback, text),
    workStatus: f.workStatus || '',
  }

  // 诊断：没匹配到合作时间时，把文本里的日期片段打出来（每个弹窗最多一次，方便定位格式）
  if (!common.cooperationTime) {
    const dateLike = String(text || '').match(/\d{2,4}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}/g)
    console.log(`[时间诊断] 未匹配到合作时间，文本里的日期片段：${dateLike ? dateLike.slice(0, 6).join(' | ') : '(无)'}`)
  }

  // 主单号（兜底：万一【】里没提取到子单号，才用主单号填 order_id；绝不拼 _博主名）
  const mainOrderId = firstMatch(R.orderId, text)

  const bloggers = detail.bloggers || []

  // 有博主容器：每个 div.kol-pub-wrap 拆成独立一行
  if (bloggers.length) {
    return bloggers.map((b) => {
      const bt = b.blockText || ''
      const influencer = b.name || firstMatch(R.influencer, bt) || ''
      // 子单号：优先 id="sub-task-xxx" 截取；其次【】内容
      const subOrder = b.subOrderId || firstMatch(BR.orderId, bt)
      // 金额：优先 div.text-num.f14.mr20 提取（去 ￥/逗号）；其次区块文本正则
      const amount = b.amount ? String(b.amount).replace(/[￥¥,\s]/g, '') : firstMatch(BR.amount, bt)
      const orderId = subOrder || mainOrderId || ''
      // 每个博主都打印一句，方便在后台确认循环是否真的遍历了所有博主
      console.log(
        `成功提取博主：${influencer || '(未知)'}，金额：${amount || '无'}，单号：${orderId || '无'}，回款：${common.payback || '0'}`
      )
      return {
        ...common,
        influencerName: influencer,
        cooperationType:
          firstMatch(BR.cooperationType, bt) || f.cooperationType || firstMatch(R.cooperationType, text),
        amount,
        // 子单号：优先 sub-task id；其次【】；取不到用主单号；再没有就留空
        orderId,
        // 每个博主自己的任务状态（取不到就用弹窗级的）
        workStatus: b.workStatus || common.workStatus || '',
      }
    })
  }

  // 无博主容器：回退为整弹窗单行（老逻辑）
  return [
    {
      ...common,
      cooperationType: f.cooperationType || firstMatch(R.cooperationType, text),
      influencerName: firstMatch(R.influencer, text),
      amount: firstMatch(R.amount, text),
      orderId: firstMatch(R.orderId, text),
    },
  ]
}

/** 年框「按累计打款付清几个子任务」的纯计算（便于单测） */
export function computePaidSubTasks(subs, payments) {
  const pays = (payments || [])
    .filter((x) => x && x.paid && x.date && Number(x.amount) > 0)
    .slice()
    .sort((a, b) =>
      String(a.date).localeCompare(String(b.date)) ||
      String(a.created || '').localeCompare(String(b.created || ''))
    )
  const out = []
  let cum = 0
  let k = 0
  let need = 0
  for (const p of pays) {
    cum += Number(p.amount) || 0
    while (k < subs.length && cum >= need + Number(subs[k].amount) - 0.01) {
      need += Number(subs[k].amount) || 0
      out.push({ ...subs[k], payDate: p.date })
      k++
    }
  }
  return out
}

/**
 * 年框合作（框架合作）：按「已付款的打款累计付清几个子任务」录入。
 *   - 只认「已付款」的打款记录；
 *   - 打款按打款日期升序累计，累计金额 ≥ 已付清子任务金额之和 → 该子任务算付清；
 *   - 已付清的子任务 → 一行：金额 = 该子任务金额，合作时间 = 付清它的那笔打款日期；
 *   - 返回 null：不是年框，或没取到收款明细（调用方走原来的逻辑）；
 *   - 返回 []：是年框但还没付清任何子任务（不录）。
 */
async function scrapeFrameworkPaymentRows(wc, detail, baseRows) {
  const rawType = String(detail?.raw?.cooperationType || baseRows?.[0]?.cooperationType || '')
  if (!/年框|框架合作/.test(rawType)) return null

  // 1) 子任务列表（弹窗里每个 [id^="sub-task-"] 一个）：子任务编号 + 金额 + 所属博主
  const subsRaw = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const out = []
      const nodes = document.querySelectorAll('[id^="sub-task-"]')
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i]
        const block = el.closest('.kol-wrap-box') || el.closest('.kol-pub-wrap')
        let name = ''
        if (block) {
          const n = block.querySelector('div.f14.mr10.text-overflow.hover-line.link')
          name = n ? (n.innerText || '').trim() : ''
        }
        const m = (el.innerText || '').match(/[¥￥]\\s*([\\d,]+(?:\\.\\d+)?)/)
        out.push({ id: el.id.replace('sub-task-', ''), name, amount: m ? m[1] : '' })
      }
      return out
    })()
  `)
  if (!Array.isArray(subsRaw) || !subsRaw.length) return null
  const subs = subsRaw
    .map((s) => ({ id: s.id, name: s.name, amount: parseFloat(String(s.amount).replace(/,/g, '')) || 0 }))
    .filter((s) => s.id && s.amount > 0)
  if (!subs.length) return null

  // 2) 点「查看订单」打开订单抽屉，读收款明细
  const clicked = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const els = document.querySelectorAll('span')
      for (let i = 0; i < els.length; i++) {
        const e = els[i]
        if (e.children.length === 0 && (e.innerText || '').trim() === '查看订单') { e.click(); return true }
      }
      return false
    })()
  `)
  if (!clicked) return null

  let payTexts = []
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    payTexts = await wc.executeJavaScript(`
      ${PREAMBLE}
      (function () {
        const rows = document.querySelectorAll('.pay-list')
        const out = []
        for (let i = 0; i < rows.length; i++) out.push((rows[i].innerText || '').replace(/\\s+/g, ' ').trim())
        return out
      })()
    `)
    if (Array.isArray(payTexts) && payTexts.length) break
    await sleep(300)
  }

  // 3) 关掉订单抽屉（Esc 关最上层抽屉）—— 任务弹窗留给外层 closeDetail 关
  pressEsc(wc)
  await sleep(800)

  if (!Array.isArray(payTexts) || !payTexts.length) return null

  // 4) 解析收款明细：打款日期（行内第一个日期）+ 收款金额 + 是否已付款
  const pays = payTexts
    .map((t) => {
      const dm = String(t).match(/(20\d{2})\.(\d{1,2})\.(\d{1,2})/)
      const am = String(t).match(/收款金额[：:]?\s*[¥￥]?\s*([\d,]+(?:\.\d+)?)/)
      const cm = String(t).match(/于\s*(20\d{2})\.(\d{1,2})\.(\d{1,2})\s*创建/)
      return {
        date: dm ? `${dm[1]}-${dm[2].padStart(2, '0')}-${dm[3].padStart(2, '0')}` : '',
        created: cm ? `${cm[1]}-${cm[2].padStart(2, '0')}-${cm[3].padStart(2, '0')}` : '',
        amount: am ? parseFloat(am[1].replace(/,/g, '')) : 0,
        paid: String(t).includes('已付款'),
      }
    })
    .filter((x) => x.date && x.amount > 0)

  const paidSubs = computePaidSubTasks(subs, pays)
  const base = baseRows?.[0] || {}
  return paidSubs.map((s) => ({
    brandName: base.brandName || '',
    companyName: base.companyName || '',
    category: base.category || '',
    cooperationTime: s.payDate,
    payback: s.amount,
    workStatus: base.workStatus || '',
    cooperationType: base.cooperationType || rawType,
    influencerName: s.name || base.influencerName || '',
    amount: s.amount,
    orderId: s.id,
    _frameworkPayment: true,
  }))
}

// —— 卡片查找（iframe 兼容） ——

/** 是否存在至少一张卡片 */
async function hasCard(wc) {
  const r = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () { return !!__findDoc(${JSON.stringify(SITE.list.card)}) })()
  `)
  return r === true
}

/** 获取卡片数量，并在页面控制台打印（方便 F12 排查） */
async function getCardCount(wc) {
  const r = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const cards = __queryAll(${JSON.stringify(SITE.list.card)})
      console.log('当前页面找到的卡片数量:', cards.length)
      return cards.length
    })()
  `)
  return Number(r) || 0
}

/** 显式等待至少出现一张卡片，返回是否等到（超时返回 false） */
async function waitForCards(wc, timeout = SITE.wait.cardWait) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await hasCard(wc)) return true
    await sleep(300)
  }
  return false
}

/** 点击第 index 张卡片内「能触发弹窗」的区域（iframe 兼容） */
async function clickCard(wc, index) {
  return await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const cards = __queryAll(${JSON.stringify(SITE.list.card)})
      const card = cards[${index}]
      if (!card) return false
      let target = card.querySelector(${JSON.stringify(SITE.list.cardClickTarget)})
      if (!target) target = card
      target.scrollIntoView({ block: 'center' })
      target.click()
      return true
    })()
  `)
}

/** 读取第 index 张卡片自身的文本与标题（弹窗打不开时的兜底数据源） */
async function getCardInfo(wc, index) {
  return await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const cards = __queryAll(${JSON.stringify(SITE.list.card)})
      const card = cards[${index}]
      if (!card) return null
      const titleEl = card.querySelector('.text-title')
      return {
        text: (card.innerText || '').trim(),
        title: titleEl ? (titleEl.innerText || '').trim() : '',
      }
    })()
  `)
}

/** 弹窗打不开 / 字段无效时，用卡片可见文本拼一个兜底行（达人填「未知」，先强行入库） */
function buildFallbackRow(cardInfo = {}) {
  const info = cardInfo || {}
  const text = info.text || ''
  // 单号严格：优先【】内容，其次 15-20 位数字，其次 8 位以上数字；否则留空
  let orderId = firstMatch(/【\s*([A-Za-z0-9]+)\s*】/, text)
  if (!orderId) orderId = firstMatch(/\b(\d{15,20})\b/, text)
  if (!orderId) orderId = firstMatch(/\b(\d{8,})\b/, text)
  return {
    // 品牌名：优先卡片 .text-title；取不到就留空（交给 normalizeRows 用「未知」兜底）
    brandName: (info.title || '').trim(),
    companyName: '未知',
    influencerName: '未知',
    cooperationType: '',
    amount: firstMatch(/[￥¥]\s*([\d,]+(?:\.\d+)?)/, text),
    orderId,
    cooperationTime: firstMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/, text),
    _fallback: true,
  }
}

/** 一行数据是否有价值（有品牌名或有单号即可入库） */
function isMeaningfulRow(row) {
  return !!(row && (row.brandName || row.orderId))
}

/**
 * 精确 DOM 提取详情弹窗字段。
 * 博主遍历：document.querySelectorAll('.kol-pub-wrap') + 最原始 for 循环。
 * 返回：{ ok, fullText, raw:{brand,company,category,cooperationType}, bloggers:[{name,amount,subOrderId,blockText}] }
 */
async function extractDetail(wc) {
  const r = await wc.executeJavaScript(`
    ${PREAMBLE}
    (async function () {
      // 公共字段的作用域必须是「整个弹窗容器」.g-content / .detail-css：
      // 客户公司 .info-body 在 .task-item-wrap 外面，用 .task-item-wrap 当作用域会抓空。
      const container =
        document.querySelector(${JSON.stringify(SITE.list.detail.container)}) ||
        document.querySelector(${JSON.stringify(SITE.list.detail.selectors.bloggerContainer)})

      const pickText = (sel) => {
        try {
          const el = (container || document).querySelector(sel) || document.querySelector(sel)
          return el ? (el.innerText || '').trim() : ''
        } catch (e) { return '' }
      }

      // 品牌元素有时会把「品牌：」标签一起包进来，统一剥掉前缀
      const brand = pickText(${JSON.stringify(SITE.list.detail.selectors.brand)})
        .replace(/^品牌[：:]/, '')
        .trim()
      const company = pickText(${JSON.stringify(SITE.list.detail.selectors.company)})
      const cooperationType = pickText(${JSON.stringify(SITE.list.detail.selectors.cooperationType)})
      let category = ''
      try {
        const els = (container || document).querySelectorAll(${JSON.stringify(SITE.list.detail.selectors.category)})
        for (const el of els) {
          const t = (el.innerText || '').trim()
          if (t.includes('品类')) { category = t; break }
        }
      } catch (e) {}

      // —— 回款金额：直接取 .info-footer 文本，一行正则（不做任何节点遍历）——
      let footerText = ''
      try {
        const footerEl = document.querySelector('.info-footer')
        footerText = footerEl ? footerEl.innerText || '' : ''
      } catch (e) {
        footerText = ''
      }
      const paybackMatch = footerText.match(/回款\\s*[￥¥]?\\s*([\\d,]+(\\.\\d+)?)/)
      const payback = paybackMatch ? paybackMatch[1].replace(/,/g, '') : ''

      // —— 已取消的任务整单跳过（只认主任务状态，不看子任务）——
      let cancelled = false
      try {
        const header = (container || document).querySelector('.info-header')
        const scope = header || container || document
        const tags = scope.querySelectorAll('.tag-status')
        for (const el of tags) {
          // 子任务卡片里的状态不算（避免一个子单取消就误跳过整单）
          if (el.closest('[id^="sub-task-"]')) continue
          if ((el.innerText || '').trim().includes('已取消')) {
            cancelled = true
            break
          }
        }
        // 兜底：主状态区文本里出现「已取消」
        if (!cancelled && header && (header.innerText || '').includes('已取消')) {
          cancelled = true
        }
      } catch (e) {}

      // —— 爱推广任务状态（待归档 / 待审核 等）——
      const popupText = (container ? container.innerText || '' : '').trim()
      // 任务状态白名单（注意：「已归档」和「待归档」是两个不同状态）
      const STATUS_WORDS = ['待归档', '已归档', '待审核', '已完成', '已取消']
      const STATUS_RE = new RegExp(STATUS_WORDS.join('|'), 'g')
      const pickWorkStatus = (text) => {
        const all = String(text || '').match(STATUS_RE) || []
        if (!all.length) return ''
        const pref = all.find((x) => x === '待归档' || x === '待审核' || x === '已归档')
        return pref || all[0]
      }

      // 精确取「子任务卡片」上的状态：.contract-box 里的 div.mr10.flex-1
      // （弹窗里别处也可能出现「待审核」等字样，直接扫全文会抓错）
      const contractStatuses = Array.from(
        (container || document).querySelectorAll('.contract-box')
      )
        .map((box) => {
          const el = box.querySelector('div.mr10.flex-1') || box.querySelector('.mr10.flex-1')
          return el ? (el.innerText || '').trim() : ''
        })
        .filter((t) => STATUS_WORDS.includes(t))
      // 弹窗根节点（有的弹层不在 .g-content 里）
      const modalEl = document.querySelector('.ant-modal-content, .ant-drawer-content, .ant-modal-wrap')
      const modalText = modalEl ? (modalEl.innerText || '').trim() : ''
      // 诊断：各作用域里能匹配到的状态词
      const statusCandidates = {
        block: '',
        container: (popupText.match(STATUS_RE) || []).slice(0, 6),
        modal: (modalText.match(STATUS_RE) || []).slice(0, 6),
        contract: contractStatuses.slice(0, 6),
      }

      // —— 以「博主名字元素」为锚点遍历（比 .kol-pub-wrap 更可靠）——
      const nameSel = 'div.f14.mr10.text-overflow.hover-line.link'
      const nameNodes = document.querySelectorAll(nameSel)
      const results = []
      for (let i = 0; i < nameNodes.length; i++) {
        try {
          const nameEl = nameNodes[i]
          const name = (nameEl.innerText || '').trim()
          // 向上找「单个博主」的容器：必须优先 .kol-wrap-box（每个博主一个），
          // 绝不能用 .kol-pub-wrap（它可能把多个博主包在一起，会串金额/单号）。
          const block =
            nameEl.closest('.kol-wrap-box') || nameEl.closest('.kol-pub-wrap') || nameEl.parentElement || nameEl
          const amountEl = block.querySelector('div.text-num.f14.mr20')
          const amount = amountEl ? (amountEl.innerText || '').replace(/[^\\d.]/g, '') : ''
          let orderId = ''
          const subTaskEl = block.querySelector('[id^="sub-task-"]')
          if (subTaskEl) {
            orderId = (subTaskEl.id || '').replace('sub-task-', '')
          } else {
            const m = (block.innerText || '').match(/【(.*?)】/)
            orderId = m ? (m[1] || '') : ''
          }
          const blockText = (block.innerText || '').trim()
          // 博主数量与子任务卡片数量一致时按序号对应，否则统一用第一个
          const byIndex =
            contractStatuses.length === nameNodes.length ? contractStatuses[i] || '' : ''
          results.push({
            name,
            amount,
            subOrderId: orderId,
            blockText,
            workStatus:
              byIndex ||
              contractStatuses[0] ||
              pickWorkStatus(blockText) ||
              pickWorkStatus(popupText) ||
              pickWorkStatus(modalText),
          })
        } catch (err) {
          // 绝不 break / return
        }
      }

      // 兜底：若没找到名字元素，再按 .kol-pub-wrap 遍历
      if (!results.length) {
        const nodes = document.querySelectorAll('.kol-pub-wrap')
        for (let i = 0; i < nodes.length; i++) {
          try {
            const node = nodes[i]
            const nameEl = node.querySelector(nameSel)
            const name = nameEl ? (nameEl.innerText || '').trim() : ''
            const amountEl = node.querySelector('div.text-num.f14.mr20')
            const amount = amountEl ? (amountEl.innerText || '').replace(/[^\\d.]/g, '') : ''
            let orderId = ''
            const subTaskEl = node.querySelector('[id^="sub-task-"]')
            if (subTaskEl) orderId = (subTaskEl.id || '').replace('sub-task-', '')
            else {
              const m = (node.innerText || '').match(/【(.*?)】/)
              orderId = m ? (m[1] || '') : ''
            }
            const blockText = (node.innerText || '').trim()
            results.push({
              name,
              amount,
              subOrderId: orderId,
              blockText,
              workStatus:
                contractStatuses[0] ||
                pickWorkStatus(blockText) ||
                pickWorkStatus(popupText) ||
                pickWorkStatus(modalText),
            })
          } catch (err) {}
        }
      }

      // 诊断计数：确认网页到底渲染了几个博主节点
      const diag = {
        kolPubWrap: document.querySelectorAll('.kol-pub-wrap').length,
        kolWrapBox: document.querySelectorAll('.kol-wrap-box').length,
        nameEls: nameNodes.length,
        amountEls: document.querySelectorAll('div.text-num.f14.mr20').length,
      }

      // 兜底：container 取不到文本时用 body，避免订单号/时间/回款同时失效
      const fullText = popupText || (document.body.innerText || '').trim()
      return { count: results.length, bloggers: results, fullText, raw: { brand, company, category, cooperationType, payback, footerText, cancelled, statusCandidates }, diag }
    })()
  `)

  // —— 主进程打印（Node 终端可见） ——
  if (!r || typeof r.count !== 'number') return { ok: false, reason: 'no-popup' }
  if (r.raw?.cancelled) return { ok: false, reason: 'cancelled' }
  console.log(`【回款测试】当前弹窗底部文本: ${r.raw?.footerText || '(空)'}`)
  console.log(
    `【状态诊断】子任务卡片=${JSON.stringify(r.raw?.statusCandidates?.contract || [])} 容器内候选=${JSON.stringify(
      r.raw?.statusCandidates?.container || []
    )}`
  )
  console.log(`【回款测试】正则提取结果: ${r.raw?.payback || '(未匹配到，入库为 0)'}`)
  console.log(`==== 开始解析弹窗，共找到 ${r.count} 个博主区块 ====`)
  if (r.diag) {
    console.log(
      `诊断：kol-pub-wrap=${r.diag.kolPubWrap}, kol-wrap-box=${r.diag.kolWrapBox}, 名字元素=${r.diag.nameEls}, 金额元素=${r.diag.amountEls}`
    )
  }

  const bloggers = r.bloggers || []

  for (let i = 0; i < bloggers.length; i++) {
    const b = bloggers[i]
    console.log(`第 ${i + 1} 个博主提取成功: 名字=${b.name || '(未知)'}, 金额=${b.amount || '0'}, 单号=${b.subOrderId || '(无)'}`)
  }
  console.log(`==== 弹窗解析完毕，共生成 ${bloggers.length} 条数据 ====`)

  return { ok: true, fullText: r.fullText, raw: r.raw, bloggers }
}

/** 是否存在弹窗容器（.g-content/.detail-css） */
async function hasContainer(wc) {
  const r = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () { return !!__findDoc(${JSON.stringify(SITE.list.detail.container)}) })()
  `)
  return r === true
}

/** 循环等待弹窗容器出现（每 200ms 查一次，最多 timeout 毫秒） */
async function waitForContainer(wc, timeout = SITE.list.detail.containerWait) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await hasContainer(wc)) return true
    await sleep(200)
  }
  return false
}

/** 弹窗内容容器里是否存在至少一个博主区块 .kol-pub-wrap */
async function hasBlogger(wc) {
  const r = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const bloggerContainerSel = ${JSON.stringify(SITE.list.detail.selectors.bloggerContainer)}
      const containerSel = ${JSON.stringify(SITE.list.detail.container)}
      const doc = __findDoc(bloggerContainerSel) || __findDoc(containerSel)
      if (!doc) return false
      const scope = doc.querySelector(bloggerContainerSel) || doc.querySelector(containerSel)
      if (!scope) return false
      return scope.querySelectorAll(${JSON.stringify(SITE.list.detail.selectors.blogger)}).length > 0
    })()
  `)
  return r === true
}

/** 循环等待 .kol-pub-wrap 出现（每 200ms 查一次，最多 timeout 毫秒） */
async function waitForBlogger(wc, timeout = SITE.list.detail.containerWait) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await hasBlogger(wc)) return true
    await sleep(200)
  }
  return false
}

/** 轮询等待「博主名字元素」数量达到 minCount（每个博主一个），返回最终数量 */
async function waitForBloggerCount(wc, minCount = 1, timeout = 6000) {
  const deadline = Date.now() + timeout
  let n = 0
  while (Date.now() < deadline) {
    n = Number(
      await wc.executeJavaScript(`
        ${PREAMBLE}
        (function () { return document.querySelectorAll('div.f14.mr10.text-overflow.hover-line.link').length })()
      `)
    ) || 0
    if (n >= minCount) return n
    await sleep(200)
  }
  return n
}

/** 读取弹窗容器的 innerText（失败诊断用） */
async function getPopupText(wc) {
  return await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      // 整个弹窗内容（品牌、客户公司、博主都在 .g-content 里），不要只取 .task-item-wrap
      const scope = document.querySelector(${JSON.stringify(SITE.list.detail.container)})
        || document.querySelector(${JSON.stringify(SITE.list.detail.selectors.bloggerContainer)})
      return scope ? (scope.innerText || '').trim() : ''
    })()
  `)
}

/** 容器是否已消失（DOM 被销毁） */
async function hasContainerGone(wc) {
  const r = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () { return !__findDoc(${JSON.stringify(SITE.list.detail.container)}) })()
  `)
  return r === true
}

/** 按 Esc（强制关闭弹窗的兜底） */
function pressEsc(wc) {
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
}

/**
 * 关闭弹窗（确保 DOM 已销毁，防止下一张点击时上一张还没关干净）：
 *   1) 点 .g-icon-close；2) 等容器消失（最多 2s）；3) 仍在则按 Esc 强制关闭。
 */
async function closeDetail(wc) {
  await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const doc = __findDoc(${JSON.stringify(SITE.list.detail.closeBtn)})
      if (!doc) return false
      const btn = doc.querySelector(${JSON.stringify(SITE.list.detail.closeBtn)})
      if (btn) { btn.click(); return true }
      return false
    })()
  `)

  const deadline = Date.now() + 2000
  while (Date.now() < deadline) {
    if (await hasContainerGone(wc)) return
    await sleep(200)
  }
  pressEsc(wc)
  await sleep(200)
}

/** 滚动弹窗内容到底部，触发 React 懒加载渲染 */
async function scrollToTriggerLazyLoad(wc) {
  await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const sels = ['.g-content', '.task-item-wrap', '.detail-css']
      for (const sel of sels) {
        const els = __queryAll(sel)
        for (const el of els) {
          try {
            el.scrollTop = 0
            el.scrollTo(0, el.scrollHeight || 100000)
          } catch (e) {}
        }
      }
      return true
    })()
  `)
}

/** 轮询等待弹窗内容渲染出来（出现“品牌”或“任务单号”字样），最多 timeout 毫秒 */
async function waitForPopupReady(wc, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const ready = await wc.executeJavaScript(`
      ${PREAMBLE}
      (function () {
        const sels = ['.task-item-wrap', '.g-content', '.detail-css']
        for (const sel of sels) {
          const els = __queryAll(sel)
          for (const el of els) {
            const t = el.innerText || ''
            if (t.includes('品牌') || t.includes('任务单号')) return true
          }
        }
        return false
      })()
    `)
    if (ready === true) return true
    await sleep(200)
  }
  return false
}

/**
 * 抓取当前页所有卡片（传入已确认的卡片数量）。
 * 无卡片兜底：弹窗抓不到博主就跳过，绝不生成「未知」脏数据。
 */
export async function scrapeCardsFromCurrentPage(wc, count, { onCard, onDebug, limit } = {}) {
  const rows = []
  // limit：只抓前 N 张（列表按时间倒序，前 N 张就是最新 N 条）
  const total = limit && limit > 0 ? Math.min(count, limit) : count
  if (limit && limit < count) {
    onDebug?.(`只抓最新 ${limit} 张（本页共 ${count} 张）`)
  }
  for (let i = 0; i < total; i++) {
    // 1) 点击第 i 张卡片
    const clicked = await clickCard(wc, i)
    if (!clicked) continue

    // 2) 等待弹窗容器 .g-content 出现（最多 5 秒），没出现则 Esc 后重试一次
    let opened = await waitForContainer(wc, SITE.list.detail.containerWait)
    if (!opened) {
      pressEsc(wc)
      await sleep(500)
      await clickCard(wc, i)
      opened = await waitForContainer(wc, SITE.list.detail.containerWait)
    }
    if (!opened) {
      onDebug?.(`第 ${i + 1} 张卡片：弹窗未打开，跳过`)
      await closeDetail(wc)
      await sleep(SITE.list.detail.recoverWait)
      continue
    }

    // 3) 触发懒加载：把弹窗内容滚动到底部
    await scrollToTriggerLazyLoad(wc)

    // 4) 轮询等待内容渲染（出现「品牌」或「任务单号」字样），最多 5 秒
    const ready = await waitForPopupReady(wc, 5000)
    if (!ready) {
      onDebug?.(`第 ${i + 1} 张卡片：弹窗内容未渲染，跳过`)
      await closeDetail(wc)
      await sleep(SITE.list.detail.recoverWait)
      continue
    }

    // 5) 轮询等待博主名字元素出现（至少 1 个，最多 6 秒）
    const bloggerCount = await waitForBloggerCount(wc, 1, 6000)
    console.log(`第 ${i + 1} 张卡片：轮询后博主名字元素数量 = ${bloggerCount}`)

    // 6) 再硬等 1.5 秒，确保多博主全部渲染
    await sleep(1500)

    // 7) 精准 DOM 提取
    let detail = await extractDetail(wc)

    // 7.5) 已取消 → 直接跳过，不抓取、不重试
    if (detail?.reason === 'cancelled') {
      onDebug?.(`第 ${i + 1} 张卡片：状态为「已取消」，跳过`)
      await closeDetail(wc)
      await sleep(SITE.list.detail.recoverWait)
      continue
    }

    // 8) 0 博主 → 重试一次（Esc + 重新点击 + 重新等待）
    if (!detail?.ok || !(detail.bloggers || []).length) {
      onDebug?.(`第 ${i + 1} 张卡片：首次 0 博主，Esc 重试一次`)
      pressEsc(wc)
      await sleep(500)
      await clickCard(wc, i)
      await waitForContainer(wc, SITE.list.detail.containerWait)
      await scrollToTriggerLazyLoad(wc)
      await waitForPopupReady(wc, 5000)
      await waitForBloggerCount(wc, 1, 6000)
      await sleep(1500)
      detail = await extractDetail(wc)
    }

    // 9) 仍 0 博主 → 打印全文并跳过（不抓垃圾）
    if (!detail?.ok || !(detail.bloggers || []).length) {
      const popupText = await getPopupText(wc)
      onDebug?.(`第 ${i + 1} 张卡片：0 博主，跳过。弹窗文本：\n${popupText || '(空)'}`)
      await closeDetail(wc)
      await sleep(SITE.list.detail.recoverWait)
      continue
    }

    // 9) 仅 1 个博主 → 打印整段弹窗文本，便于排查是否藏了第二个
    if (detail.bloggers.length === 1) {
      onDebug?.(`第 ${i + 1} 张卡片：仅 1 个博主（已打印弹窗全文到终端）`)
    }

    let detailRows = parseDetailRows(detail)

    // 年框合作：按「已付款的打款累计付清几个子任务」录入
    try {
      const fwRows = await scrapeFrameworkPaymentRows(wc, detail, detailRows)
      if (fwRows) {
        detailRows = fwRows
        onDebug?.(`第 ${i + 1} 张卡片：年框按打款录入，已付清 ${fwRows.length} 个子任务`)
      }
    } catch (e) {
      onDebug?.(`第 ${i + 1} 张卡片：年框按打款录入失败（回退原逻辑）：${e?.message || e}`)
    }

    if (!detailRows.some(isMeaningfulRow)) {
      onDebug?.(`第 ${i + 1} 张卡片：字段无效，跳过`)
      await closeDetail(wc)
      await sleep(SITE.list.detail.recoverWait)
      continue
    }
    rows.push(...detailRows)
    onCard?.(i, detailRows[0])

    // 9) 关弹窗，等列表恢复，再点下一张
    await sleep(1000)
    await closeDetail(wc)
    await sleep(1000)
  }
  return rows
}

/** 点击“下一页”，返回是否成功 */
/**
 * 点击 Ant Design 分页器的【下一页】。
 * @returns {Promise<{ok:boolean, reason:string}>}
 *   reason: clicked / disabled（已是最后一页）/ no-btn（没找到分页器）/ error
 */
async function clickNextPage(wc) {
  const sel = SITE.list.nextPage || '.ant-pagination-next'
  const r = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const btn = document.querySelector(${JSON.stringify(sel)})
      if (!btn) return { ok: false, reason: 'no-btn' }
      const cls = btn.className || ''
      const aria = btn.getAttribute('aria-disabled')
      // 最后一页时 Ant Design 会给 li 加 disabled 类 / aria-disabled="true"
      if (/disabled/.test(cls) || aria === 'true') return { ok: false, reason: 'disabled' }
      // 下一页按钮是 <li><a>…</a></li>，点里面的 a 更稳
      const a = btn.querySelector('a')
      ;(a || btn).click()
      return { ok: true, reason: 'clicked' }
    })()
  `)
  return r && typeof r === 'object' ? r : { ok: false, reason: 'error' }
}

/** 读取当前高亮页码（.ant-pagination-item-active），读不到返回 0 */
async function getActivePageNum(wc) {
  const n = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const el = document.querySelector('.ant-pagination-item-active')
      if (!el) return 0
      const t = (el.getAttribute('title') || el.innerText || '').trim()
      const m = t.match(/\\d+/)
      return m ? Number(m[0]) : 0
    })()
  `)
  return Number(n) || 0
}

/** 取列表「首张卡片文本」作为签名，用于判断翻页后内容是否真的换了 */
async function getListSignature(wc) {
  const r = await wc.executeJavaScript(`
    ${PREAMBLE}
    (function () {
      const cards = __queryAll(${JSON.stringify(SITE.list.card)})
      if (!cards.length) return ''
      return (cards[0].innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 120)
    })()
  `)
  return String(r || '')
}

/** 轮询等待列表内容与签名不同（说明新一页数据已渲染） */
async function waitForListChanged(wc, prevSig, timeout = 8000) {
  if (!prevSig) return true
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const sig = await getListSignature(wc)
    if (sig && sig !== prevSig) return true
    await sleep(200)
  }
  return false
}

/** 等待列表加载遮罩（.ant-spin-spinning / .ant-spin-blur）消失 */
async function waitForListSettled(wc, timeout = 8000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const busy = await wc.executeJavaScript(`
      ${PREAMBLE}
      (function () {
        return document.querySelectorAll('.ant-spin-spinning, .ant-spin-blur').length > 0
      })()
    `)
    if (busy !== true) return true
    await sleep(200)
  }
  return false
}

/**
 * 翻页抓取（每页遍历卡片）。
 */
/**
 * 遍历列表页并抓取所有卡片。
 * @param {object} opts
 * @param {boolean} [opts.paginate=true] 是否翻页（全量=true，最近7天=false）
 */
export async function scrapeAllPages(wc, opts = {}) {
  const maxPages = SITE.wait.maxPages || 50
  const paginate = opts.paginate !== false
  const all = []

  for (let page = 1; page <= maxPages; page++) {
    const tip = `正在抓取第 ${page} 页...`
    console.log(tip)
    opts.onDebug?.(tip)

    // 翻页后的等待：强制 3 秒 + 等加载遮罩消失
    if (page === 1) {
      await sleep(SITE.wait.listRefreshWait)
    } else {
      await sleep(3000)
      await waitForListSettled(wc, 8000)
    }

    const found = await waitForCards(wc, SITE.wait.cardWait)
    if (!found) {
      opts.onDebug?.(`第 ${page} 页未找到卡片：请确认已登录、列表页已加载、且卡片选择器 ${SITE.list.card} 正确`)
      break
    }

    const count = await getCardCount(wc)
    opts.onDebug?.(`第 ${page} 页找到 ${count} 张卡片`)

    const pageRows = await scrapeCardsFromCurrentPage(wc, count, {
      limit: opts.limit,
      onCard: (i, row) => opts.onCard?.(page, i, row),
      onDebug: (msg) => opts.onDebug?.(msg),
    })
    opts.onPage?.(page, pageRows.length)

    if (pageRows.length === 0) break
    all.push(...pageRows)

    if (opts.shouldStop && opts.shouldStop(pageRows)) break

    // 「最近 7 天」等增量模式：只抓当前页，不翻页
    if (!paginate) break

    // —— 翻页 ——
    const beforePage = await getActivePageNum(wc)
    const prevSig = await getListSignature(wc)
    const res = await clickNextPage(wc)
    if (!res.ok) {
      const why = res.reason === 'disabled' ? '已到最后一页' : res.reason === 'no-btn' ? '未找到分页器' : res.reason
      console.log(`[翻页] 第 ${page} 页后停止：${why}`)
      opts.onDebug?.(`第 ${page} 页后停止翻页：${why}`)
      break
    }

    // 强制等 3 秒 + 等遮罩消失 + 等列表内容真的换掉
    await sleep(3000)
    await waitForListSettled(wc, 8000)
    const changed = await waitForListChanged(wc, prevSig, 8000)

    const afterPage = await getActivePageNum(wc)
    if (beforePage > 0 && afterPage > 0 && afterPage === beforePage) {
      console.log(`[翻页] 点击后页码仍是 ${afterPage}，停止翻页`)
      opts.onDebug?.(`点击下一页后页码未变化（仍为 ${afterPage}），停止翻页`)
      break
    }
    if (!changed) {
      console.log('[翻页] 列表内容未变化，停止翻页')
      opts.onDebug?.('点击下一页后列表内容未变化，停止翻页')
      break
    }
    console.log(`[翻页] ${beforePage || '?'} → ${afterPage || '?'}，列表已刷新`)
  }

  return all
}
