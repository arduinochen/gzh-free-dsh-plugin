/**
 * 深度调研：把一条素材扩展成可追溯的资料包。
 *
 * 只做「取原文 → 抽取事实」这类确定性工作：正文提取、含数字的句子、
 * 局限性表述、来源清单。真正的解读与写作交给编辑/模型，避免把推断写成事实。
 */
import { httpGet, stripHtml, decodeEntities } from './collect.js'

const BLOCK_BREAK = /<\/(p|div|section|article|li|h[1-6]|tr|blockquote)>|<br\s*\/?>/gi

export function extractMainText(html) {
  let text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(nav|header|footer|aside|form|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(BLOCK_BREAK, '\n')
    .replace(/<[^>]+>/g, ' ')
  text = decodeEntities(text)
  const lines = text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 55)
  const seen = new Set()
  const unique = []
  for (const line of lines) {
    const key = line.slice(0, 80)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(line)
  }
  return unique.join('\n').slice(0, 60000)
}

export function sentences(text) {
  return String(text || '')
    .split(/(?<=[.!?。！？])\s+/)
    .map((line) => line.trim())
    .filter(Boolean)
}

const NUMBER_HINT =
  /(\d+(?:\.\d+)?\s*(?:%|percent|倍|x\b|mm|cm|days?|months?|weeks?|patients?|participants?|cases?|人|例|天|个月|周|倍|小时))|(\d+\.\d+)/i
const LIMIT_HINT = /limitation|future work|caveat|however,|small sample|retrospective|single.?cent|further stud|局限|不足|样本量|单中心|回顾性|未来研究|尚需/i
const CLAIM_HINT = /significant|improve|reduce|increase|outperform|achiev|显著|提升|降低|优于|达到|实现/i

function uniq(list) {
  return Array.from(new Set(list))
}

export function analyzeText(text) {
  const all = sentences(text)
  const dataPoints = uniq(all.filter((line) => NUMBER_HINT.test(line) && line.length >= 40)).slice(0, 8)
  const limitations = uniq(all.filter((line) => LIMIT_HINT.test(line) && line.length >= 40)).slice(0, 5)
  const claims = uniq(all.filter((line) => CLAIM_HINT.test(line) && !LIMIT_HINT.test(line) && line.length >= 50)).slice(0, 6)
  return { dataPoints, limitations, claims }
}

export function buildPromptPack(report) {
  const lines = []
  lines.push('# 公众号选题调研包')
  lines.push('')
  lines.push('## 选题')
  lines.push('- 原始标题：' + report.title)
  const zhTitle = report.titleCn || report.title
  if (zhTitle) lines.push('- 中文暂定标题：' + zhTitle)
  lines.push('- 栏目：' + report.categoryName)
  lines.push('- 来源：' + report.source + (report.peerReviewed ? '（来源标记为同行评审）' : '（未确认同行评审）'))
  if (report.doi) lines.push('- DOI：' + report.doi)
  if (report.url) lines.push('- 链接：' + report.url)
  lines.push('')
  lines.push('## 资料覆盖范围')
  lines.push(report.coverageNote || '历史资料包未记录抓取范围，请核对原文。')
  if (report.fetchError) lines.push('抓取错误：' + report.fetchError)
  lines.push('摘录为自动筛选候选句，尚未核验上下文、指标口径或因果关系。')
  lines.push('')
  lines.push('## 摘要/原文要点')
  lines.push(report.abstract ? report.abstract.slice(0, 2500) : '（未能抓取摘要，请补充原文）')
  lines.push('')
  if (report.findings.length) {
    lines.push('## 可核查的关键结论')
    for (const finding of report.findings) lines.push('- ' + finding)
    lines.push('')
  }
  if (report.dataPoints.length) {
    lines.push('## 关键数据（引用时逐条核对原文）')
    for (const point of report.dataPoints) lines.push('- ' + point)
    lines.push('')
  }
  if (report.limitations.length) {
    lines.push('## 局限与不确定性（必须写进文章）')
    for (const point of report.limitations) lines.push('- ' + point)
    lines.push('')
  }
  lines.push('## 写作要求')
  lines.push('1. 读者先看到内容：正文不解释资料从哪来、证据够不够、哪里待补；这些留在内部稿和对话里。')
  lines.push('2. 每条信息都要回答「这跟我有什么关系」：能用来判断什么、什么情况下要注意、常见误解是什么。')
  lines.push('3. 术语第一次出现就翻译成人话，给一句解释或一个生活化类比，然后再用这个词。')
  lines.push('4. 每个数字都要接着解释：它意味着什么、跟什么比、对普通人有多大差别。不解释的数字直接删。')
  lines.push('5. 结构跟着内容走：不凑章节数、不凑金句、不搞三段式；一段只讲一件事，一段不超过 5 行。')
  lines.push('6. 医疗内容要落到具体处境：谁在什么情况下会遇到、能做什么、不能做什么。不给个体诊疗建议，不承诺疗效。')
  lines.push('7. 【待补】只用于内部草稿，交付稿里必须清空。核心信息缺失就补查、换素材或缩小选题，不要拿占位符占版面。')
  lines.push('8. 事实与推测分开，但不写批注：「目前能确认的是……更远的还不清楚」这样讲即可，不写「这是我的判断」。')
  lines.push('9. 篇幅按要求写满，用具体细节填：场景、数字、对比、步骤。不用形容词和排比撑字数。')
  lines.push('10. 短句为主，一句话说完一个意思；不用「值得注意的是」「总的来说」「不仅……更是……」这类句式。')
  return lines.join('\n')
}

export async function buildResearch(store, topic, config, translator) {
  const item = topic.itemId ? store.state.items.find((row) => row.id === topic.itemId) : null
  const source = item || {
    title: topic.title,
    summary: '',
    url: topic.url,
    sourceName: topic.source,
    category: topic.category,
    peerReviewed: false,
    doi: '',
  }

  let abstract = String(source.summary || '')
  let mainText = ''
  let fetchError = ''

  if (source.url && /^https?:/.test(source.url)) {
    try {
      const html = await httpGet(source.url, { timeout: config.requestTimeoutMs })
      mainText = extractMainText(html)
    } catch (error) {
      fetchError = String((error && error.message) || error)
    }
  }

  // Analyze separately so a sentence never joins two different source locations.
  const summaryAnalysis = analyzeText(abstract)
  const pageAnalysis = analyzeText(mainText)
  const analysis = Object.fromEntries(['dataPoints', 'limitations', 'claims'].map((kind) => [
    kind, uniq([...summaryAnalysis[kind], ...pageAnalysis[kind]]).slice(0, kind === 'dataPoints' ? 8 : kind === 'limitations' ? 5 : 6),
  ]))
  const findings = uniq(sentences(abstract).filter((line) => line.length >= 40)).slice(0, 6)

  const related = store.state.items
    .filter((row) => row.id !== (item && item.id) && row.eventId && row.eventId === (item && item.eventId))
    .slice(0, 5)

  const categoryName = (topic.category || source.category || '').replace(/-/g, ' ')
  const report = {
    topicId: topic.id,
    itemId: item ? item.id : null,
    title: source.title || topic.title,
    titleCn: topic.titleCn || '',
    category: topic.category || source.category,
    categoryName: topic.category || categoryName,
    source: source.sourceName || topic.source,
    url: source.url || topic.url,
    doi: source.doi || '',
    peerReviewed: Boolean(source.peerReviewed),
    score: topic.score,
    abstract,
    mainTextLength: mainText.length,
    coverage: mainText ? 'page-extract' : abstract ? 'summary-only' : 'empty',
    coverageNote: mainText
      ? '已取得网页文本，但未确认是论文全文或完整报道；摘要页、导航和截断内容均可能混入。未抽取到不等于原文未报告。'
      : abstract ? '目前只有采集摘要，未取得可用网页正文；不能据此断言原文没有相关信息。' : '未取得摘要或可用网页正文，不足以支持写稿。',
    evidence: ['dataPoints', 'limitations', 'claims'].flatMap((kind) => analysis[kind].map((quote) => ({
      kind, quote, url: source.url || topic.url || '',
      location: abstract.includes(quote) ? 'summary' : 'page-extract',
      verified: false,
    }))),
    fetchError,
    findings,
    dataPoints: analysis.dataPoints,
    limitations: analysis.limitations,
    claims: analysis.claims,
    related: related.map((row) => ({ title: row.title, source: row.sourceName, url: row.url })),
  }
  if (translator && translator.enabled) {
    const payload = [report.title || '', report.abstract || ''].concat(report.findings || [], report.limitations || [])
    const zh = await translator.translate(payload)
    if (zh) {
      report.titleCn = zh[0] || ''
      report.abstractCn = zh[1] || ''
      report.findingsCn = zh.slice(2, 2 + (report.findings || []).length)
      report.limitationsCn = zh.slice(2 + (report.findings || []).length)
    }
  }
  report.promptPack = buildPromptPack(report)
  const saved = store.addResearch(report)
  store.save()
  return saved
}
