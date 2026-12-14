/**
 * ============================================================
 *  爱推广后台 —— 站点配置（唯一需要你手动修改的文件）
 * ============================================================
 *  这里集中了「登录页 / 订单列表页」的网址，以及所有 CSS 选择器。
 *  拿到真实选择器后，只需改这一个文件即可，其余代码无需改动。
 *  怎么拿选择器？请看项目根目录 docs/《如何获取爱推广选择器》.md
 */

export const SITE = {
  // ---------- 页面地址 ----------
  loginUrl: 'https://ruhnn.kol18.com', // 登录入口（根地址会自动重定向到登录页）
  orderListUrl: 'https://ruhnn.kol18.com/vaservice/ad-task', // 登录后要抓取的目标页：订单/合作列表

  // ---------- 登录表单（Ant Design / React） ----------
  login: {
    username: '#userName', // 账号输入框
    password: '#password', // 密码输入框
    submit: '.login-btn', // 登录按钮

    // 登录成功后才会出现的某个元素（用于判断“已登录”）。
    // 留空 '' 则退化为「账号输入框 #userName 消失 / 已离开登录页」来判断。
    successMarker: '', // TODO(可选): 登录成功后才会出现的元素选择器，例如右上角头像
  },

  // ---------- 验证码 / 滑块兜底 ----------
  captcha: {
    // 只要页面出现下面任意一个元素，就认为“需要人工验证”，脚本会暂停等你手动操作。
    markers: [
      '.captcha', // TODO: 图形验证码元素选择器
      '.geetest_panel', // 极验滑块（常见的滑块验证）
      '.nc-container', // 阿里滑动验证
    ],
  },

  // ---------- 订单 / 合作列表（卡片式布局） ----------
  list: {
    // 列表卡片：用属性选择器放宽匹配，兼容 CSS Module 的 hash 后缀变化
    // （如 listItem__1bVAZ → listItem__xxxxx，只要前缀 listItem__ 不变都能命中）
    card: 'div[class*="listItem__"]',
    // 卡片内「能触发详情弹窗」的区域（优先点这里，避免点到卡片空白处）
    cardClickTarget: '.text-title, .body',

    // 详情弹窗
    detail: {
      closeBtn: '.g-icon-close', // 弹窗右上角关闭按钮
      container: '.g-content, .detail-css', // 弹窗最外层容器（找不到说明弹窗没打开）
      selectors: {
        brand: '.mr12.fb', // 品牌名称
        company: '.info-body .f14', // 客户公司
        category: '.mr12', // 品类（在 .mr12 里找含“品类”的）
        cooperationType: '.vas-name', // 合作类型
        bloggerContainer: '.task-item-wrap', // 弹窗内容容器（包含所有博主区块）
        blogger: 'div.kol-pub-wrap', // 博主容器：一个弹窗可能有多个，每个 = 一个达人
        bloggerName: 'div.f14.mr10.text-overflow.hover-line.link', // 达人名字（精准选择器）
        bloggerAmount: 'div.text-num.f14.mr20', // 博主专属金额（如 ￥41,400.00）
        bloggerSubOrder: '[id^="sub-task-"]', // 子订单号（id 以 sub-task- 开头，截掉前缀即单号）
      },
      containerWait: 5000, // 点卡片后循环等待 .g-content 出现的上限（每 200ms 查一次）
      renderDelay: 2000, // 弹窗出现后强制硬等（等所有博主都渲染完再抓）
      recoverWait: 1000, // 关闭弹窗后等待列表恢复（毫秒）

      // 金额/订单号/时间仍用正则匹配整个弹窗文本；其余字段的 regex 作为 DOM 提取失败时的兜底。
      regex: {
        brand: /品牌[：:]\s*([^\s\n]+)/,
        category: /品类[：:]\s*([^\s\n]+)/,
        cooperationType: /合作类型[：:]\s*([^\s\n]+)/,
        influencer: /达人[：:]\s*([^\s\n]+)/,
        company: /[^\s\n]*公司[^\s\n]*/,
        amount: /(?:签单|合作金额|签约金额)[^\d]*([\d,]+\.\d{2})/,
        orderId: /(?:任务单号|订单号|订单编号|子任务编号)[：:]\s*([^\s\n]*\d[^\s\n]*)/,
        time: /(\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2}日?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?|\d{2}[-/]\d{1,2}[-/]\d{1,2})/,
        payback: /回款[^\d]{0,8}([\d,]+(?:\.\d+)?)/,
      },

      // 每个「博主区块」内单独提取的字段（正则作用于该区块的文本，而非整个弹窗）。
      // 关键：金额/子单号必须按博主拆分，绝不能用弹窗顶部的“任务单号”代替。
      bloggerRegex: {
        amount: /[￥¥]\s*([\d,]+(?:\.\d+)?)/, // 博主专属金额，如 ￥41,400.00
        orderId: /【\s*([A-Za-z0-9]+)\s*】/, // 子单号只取【】里的字母数字（GRW... 或纯数字均可）
        cooperationType: /(直播坑位|直播专场|短视频|图文|共创|线下补佣|线下佣金)/, // 博主合作类型
      },
    },

    // “下一页”按钮（用于全量历史翻页）。没有分页就留空 ''。
    nextPage: '.ant-pagination-next', // Ant Design 分页器的【下一页】按钮
  },

  // ---------- 前置动作（清除时间筛选 / 勾选“只看我的”） ----------
  preActions: {
    waitBefore: 2000, // 动作前强制等待（毫秒）
    waitAfter: 2000, // 动作后等待列表刷新（毫秒）
    clear: {
      selector: '.cancel__1ukF5', // 清除按钮主选择器
      text: '清除', // 文本兜底：innerText 含此文字即点击
      tags: 'a, span', // 文本兜底时查找的标签
    },
    onlyMine: {
      text: '只看我的', // 勾选文本
      tags: 'label, span', // 点击包裹该文字的父级 label/span
    },
  },

  // ---------- 等待与保护参数 ----------
  wait: {
    pageLoadTimeout: 15000, // 页面加载等待上限（毫秒）
    selectorTimeout: 10000, // 等待某个选择器出现的上限（毫秒）
    afterLoginWait: 3000, // 点击登录后，等待跳转的时间（毫秒）
    afterListLoadWait: 1500, // 列表页渲染等待（毫秒）
    cardWait: 5000, // 等待“至少出现一张卡片”的上限（毫秒），超时则报“未找到卡片”
    listRefreshWait: 2500, // 进入列表页 / 前置动作后等待列表刷新（毫秒）
    maxPages: 50, // 全量抓取最多翻多少页（防止死循环）
  },
}
