/**
 * 文章草稿生成：把调研包装配成一篇「有骨架、有引用、可编辑」的 Markdown 初稿。
 *
 * 刻意不做自由发挥：中文骨架 + 原文证据分层呈现，没有资料的地方写【待补】，
 * 让编辑一眼看出哪些话还没有证据支撑。原文英文摘录作为「待改写素材」引用，
 * 避免把英文摘要直接当成公众号正文。写完由排版模块（9 套主题）转成可粘贴 HTML。
 */
import { imageSearchQueries, insertImageBlock } from './images.js'

export const COLUMNS = [
  {
    id: 'medical-ai',
    name: '医疗AI前沿',
    kicker: '医疗AI',
    outline: ['发生了什么', '技术是怎么做的', '对临床意味着什么', '还差什么'],
  },
  {
    id: 'medtech',
    name: '医疗黑科技',
    kicker: '黑科技',
    outline: ['一个具体场景', '黑科技拆解', '为什么是现在', '离普通人还有多远'],
  },
  {
    id: 'research',
    name: '科研新发现',
    kicker: '科研',
    outline: ['这项研究做了什么', '关键数据', '怎么理解这个结果', '局限与下一步'],
  },
  {
    id: 'device',
    name: '医疗器械创新',
    kicker: '器械',
    outline: ['器械/产品是什么', '创新点在哪', '审批与落地', '行业影响'],
  },
  {
    id: 'business',
    name: '医疗科技商业',
    kicker: '商业',
    outline: ['事件本身', '商业模式', '竞争格局', '我的判断'],
  },
  {
    id: 'opensource',
    name: '开源与技术',
    kicker: '开源',
    outline: ['项目是什么', '技术亮点', '怎么用起来', '适合谁'],
  },
]

export function columnById(id) {
  return COLUMNS.find((column) => column.id === id) || COLUMNS[0]
}

function oneLine(text, max = 260) {
  const value = String(text || '').replace(/\s+/g, ' ').trim()
  return value.length > max ? value.slice(0, max - 1) + '…' : value
}

function sourceList(report) {
  const rows = []
  if (report.url) rows.push('- [' + (report.source || '原文') + ' · 原文链接](' + report.url + ')')
  if (report.doi) rows.push('- DOI：' + report.doi)
  for (const related of report.related || []) {
    if (related.url) rows.push('- [' + (related.source || '相关报道') + '](' + related.url + ')')
  }
  return rows.length ? rows.join('\n') : '- 【待补：原文链接】'
}

export function buildDraft(topic, report, options = {}) {
  const column = columnById(options.column || topic.category)
  const title = (topic.titleCn || topic.title || report.title || '未命名选题').replace(/\.$/, '')
  const abstract = oneLine(report.abstract || '', 420)
  const findings = (report.findings || []).slice(0, 5)
  const dataPoints = (report.dataPoints || []).slice(0, 6)
  const limitations = (report.limitations || []).slice(0, 4)
  const claims = (report.claims || []).slice(0, 4)
  const outline = column.outline

  const lines = []
  lines.push('# ' + title)
  lines.push('')
  lines.push('> 【待补：一句中文导语，点出这项结果为什么值得读者读下去】')
  lines.push('')
  if (!report.peerReviewed) {
    lines.push('> 资料说明：当前资料未确认同行评审状态；先核实来源类型，不能把新闻或仓库一律写成预印本。')
    lines.push('')
  }

  // 配图：有图就插到导语下面并标注来源与授权；没图留检索建议，不编地址。
  const image = options.image || null
  if (!image || !image.image) {
    const queries = imageSearchQueries({
      title: report.title || topic.title || '',
      tags: report.tags || topic.tags || [],
    })
    lines.push('【配图待补：正文首图还没找到。建议检索词 ' + (queries.length ? queries.join(' / ') : '（按主题关键词）') + '，可在 Wikimedia Commons 或 Openverse 找 CC0 / CC BY 授权图；取到后替换本行】')
    lines.push('')
  }

  lines.push('## ' + outline[0])
  lines.push('')
  lines.push('【待补：用读者能看懂的话说清三件事——这是什么、对谁有用、最重要的一个结论。术语第一次出现要用一句人话解释。】')
  if (findings.length) {
    lines.push('')
    lines.push('原文关键句（改写素材，不直接引用）：')
    lines.push('')
    for (const finding of findings.slice(0, 3)) lines.push('> ' + finding)
  }
  lines.push('')

  lines.push('## ' + outline[1])
  lines.push('')
  if (claims.length) {
    lines.push('技术路线 / 方法要点（原文表述）：')
    lines.push('')
    for (const claim of claims) lines.push('> ' + claim)
    lines.push('')
    lines.push('【待补：把方法翻译成人话，最好给一个生活化类比；再说清它和现有做法差在哪、差多少。】')
  } else {
    lines.push('【待补：技术路线/方法的关键点；原文没有细节就删掉本节】')
  }
  lines.push('')

  lines.push('## ' + outline[2])
  lines.push('')
  if (dataPoints.length) {
    lines.push('关键数据（引用前请逐条回原文核对）：')
    lines.push('')
    for (const point of dataPoints) lines.push('- ' + point)
    lines.push('')
    lines.push('【待补：每个数字后面接一句「这意味着什么」——和什么比、对普通人有多大差别。没有解释的数字删掉。】')
  } else {
    lines.push('【待补：这项结果对临床/产业的具体影响，以及支撑它的数据】')
  }
  lines.push('')

  lines.push('## ' + outline[3])
  lines.push('')
  if (limitations.length) {
    for (const point of limitations) lines.push('- ' + point)
  } else {
    lines.push('【待补：样本量、随访时间、适用人群、单一中心等局限，未抓取到不等于原文未报告；先核对原文，缺口单列为编辑待办】')
  }
  lines.push('')

  lines.push('## 写在最后')
  lines.push('')
  lines.push('【待补：给读者一句能带走的话：一个判断、一个提醒，或一个可以做的动作。别复述前文，别写总结陈词。】')
  lines.push('')
  lines.push('---')
  lines.push('')
  lines.push('### 参考来源')
  lines.push('')
  lines.push(sourceList(report))
  lines.push('')

  let markdown = lines.join('\n')
  if (image && image.image) {
    const inserted = insertImageBlock(markdown, image)
    if (inserted.inserted) markdown = inserted.markdown
  }

  return {
    markdown,
    title,
    column: column.id,
    columnName: column.name,
    theme: options.theme || 'moyu-green',
    topicId: topic.id,
    reportId: report.id || null,
    status: 'draft',
  }
}
