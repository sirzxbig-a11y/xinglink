/**
 * 博主名清洗与下拉选项聚合。
 *
 * 目标：把「鸽鸽 dovle / 💛鸽鸽💜 / 上下名 (-上下名-)」这类脏名字，
 * 在下拉框里收敛成「鸽鸽 / 上下名」这样的主选项，同时不影响库里的原始数据。
 */

/**
 * 清洗单个博主名：
 *  1. 去首尾空格
 *  2. 截取括号（全角/半角）前的主名字
 *  3. 去掉表情符号
 *  4. 去掉首尾的 _ - · . 等特殊符号
 * @param {string} raw
 * @returns {string}
 */
export function cleanInfluencerName(raw) {
  let s = String(raw == null ? '' : raw).trim()
  if (!s) return ''

  // 1) 括号及其后面的内容一律丢弃
  s = s.replace(/[（(].*$/, '').trim()

  // 2) 表情符号（💛 🍞 等）
  try {
    s = s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
  } catch (e) {
    // 极老引擎不支持 unicode property escape 时，退化为去除非文字符号
    s = s.replace(/[^\u4e00-\u9fa5a-zA-Z0-9\s.]/g, '')
  }

  // 3) 首尾特殊符号
  s = s.replace(/^[\s_\-·．.,，、]+/, '').replace(/[\s_\-·．.,，、]+$/, '')

  return s.trim()
}

/**
 * 由原始博主名列表生成下拉选项：
 *  - 先清洗；
 *  - 如果短名字是另一个长名字的子串（如「鸽鸽」⊂「鸽鸽 dovle」），
 *    只保留短名字作为主选项。
 * @param {string[]} rawNames
 * @returns {string[]}
 */
export function buildInfluencerOptions(rawNames) {
  const cleaned = new Set()
  for (const raw of rawNames || []) {
    const c = cleanInfluencerName(raw)
    if (c) cleaned.add(c)
  }

  const names = Array.from(cleaned).sort((a, b) => a.localeCompare(b, 'zh-CN'))

  // 短名被长名包含 → 只保留短名
  return names.filter(
    (n) => !names.some((other) => other !== n && other.length < n.length && n.includes(other))
  )
}

/**
 * 判断某个原始博主名是否「命中」选中的主选项（用于前端 LIKE 语义过滤）。
 * @param {string} rawName 明细里的原始博主名
 * @param {string} selected 下拉框选中的主选项
 */
export function matchesInfluencer(rawName, selected) {
  if (!selected) return true
  return String(rawName || '').includes(selected)
}
