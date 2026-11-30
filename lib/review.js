import { detectAiTells } from './humanize.js'

/**
 * 人工审查队列。
 *
 * 规则：Agent 可以「提交」审查，但**没有**决定权——通过/退回只能在面板里由人点。
 * 因此所有会改变发布状态的动作（approved / published）都必须先有
 * decidedBy === 'human(ui)' 且时间晚于内容最后修改时间的审查记录。
 */

function draftChecks(markdown) {
  const text = String(markdown || '')
  const sources = (text.match(/^\s*[-*+]\s+.*\[[^\]]+\]\(https?:\/\/[^\s]+\)/gm) || []).length
  const numbers = (text.match(/\d+(?:\.\d+)?\s*(?:%|人|例|天|个月|倍)/g) || []).length
  const todo = (text.match(/【待补/g) || []).length
  const absolute = (text.match(/治愈|包治|100%|彻底|最强|第一|根治/g) || []).length
  return { sources, numbers, todo, absolute }
}

function summarize(store, kind, refId) {
  if (kind === 'topic') {
    const topic = store.state.topics.find((row) => row.id === refId)
    if (!topic) throw new Error('选题不存在：' + refId)
    const linked = topic.itemId ? store.state.items.find((row) => row.id === topic.itemId) : null
    return {
      title: topic.titleCn || (linked && linked.titleCn) || topic.title,
      summary: '选题评分 ' + Math.round(topic.score || 0) + ' 分 · ' + (topic.source || '') + ' · ' + (topic.category || '') +
        (linked && linked.titleCn ? '' : ' · 英文原标题，可在「资讯」里点翻译'),
      payload: {
        topicId: topic.id,
        score: topic.score,
        breakdown: topic.breakdown || {},
        category: topic.category,
        source: topic.source,
        url: topic.url,
        note: topic.note,
      },
    }
  }
  if (kind === 'research') {
    const report = store.state.research.find((row) => row.id === refId || row.topicId === refId)
    if (!report) throw new Error('调研报告不存在：' + refId)
    return {
      title: report.titleCn || report.title,
      summary:
        '结论 ' + (report.findings || []).length + ' 条 · 数据 ' + (report.dataPoints || []).length + ' 条 · 局限 ' + (report.limitations || []).length + ' 条 · ' + (report.peerReviewed ? '同行评审（来源标记）' : '未确认同行评审') +
        (report.abstractCn ? ' · ' + String(report.abstractCn).slice(0, 60) : ''),
      payload: {
        researchId: report.id,
        topicId: report.topicId,
        source: report.source,
        url: report.url,
        doi: report.doi,
        peerReviewed: report.peerReviewed,
        findings: (report.findings || []).slice(0, 6),
        findingsCn: (report.findingsCn || []).slice(0, 6),
        dataPoints: (report.dataPoints || []).slice(0, 6),
        limitations: (report.limitations || []).slice(0, 5),
        limitationsCn: (report.limitationsCn || []).slice(0, 5),
        abstractCn: report.abstractCn || '',
        fetchError: report.fetchError,
        coverage: report.coverage,
        coverageNote: report.coverageNote,
        evidence: report.evidence || [],
      },
    }
  }
  if (kind === 'draft') {
    const draft = store.state.drafts.find((row) => row.id === refId)
    if (!draft) throw new Error('草稿不存在：' + refId)
    const checks = draftChecks(draft.markdown)
    const aiTells = detectAiTells(draft.markdown)
    return {
      title: draft.title,
      summary: '正文 ' + String(draft.markdown || '').length + ' 字 · 来源 ' + checks.sources + ' 条 · 数据 ' + checks.numbers + ' 处 · 待补 ' + checks.todo + ' 处 · 风格参考 ' + aiTells.score + ' 分',
      payload: {
        draftId: draft.id,
        title: draft.title,
        column: draft.column,
        theme: draft.theme,
        excerpt: String(draft.markdown || '').slice(0, 1600),
        checks,
        absoluteWording: checks.absolute,
        aiTells: {
          score: aiTells.score,
          level: aiTells.level,
          total: aiTells.total,
          top: aiTells.hits.slice(0, 5).map((hit) => hit.id + ' ' + hit.label + ' ×' + hit.count),
        },
      },
    }
  }
  throw new Error('未知审查类型：' + kind)
}

/**
 * 提交审查：同一目标已有 pending 审查时直接复用，避免重复堆叠。
 */
export function submitReview(store, kind, refId, note) {
  if (!['topic', 'research', 'draft'].includes(kind)) throw new Error('kind 只能是 topic / research / draft')
  const info = summarize(store, kind, refId)
  const existing = store.state.reviews.find((review) => review.kind === kind && review.refId === refId && review.status === 'pending')
  if (existing) {
    existing.title = info.title
    existing.summary = info.summary
    existing.payload = info.payload
    existing.note = note || existing.note
    return existing
  }
  return store.addReview({
    kind,
    refId,
    title: info.title,
    summary: info.summary,
    note: note || '',
    payload: info.payload,
  })
}

export function reviewView(store, review) {
  const base = { id: review.id, kind: review.kind, refId: review.refId, title: review.title, summary: review.summary, status: review.status, createdAt: review.createdAt, decidedAt: review.decidedAt, decidedBy: review.decidedBy, decisionNote: review.decisionNote, note: review.note }
  if (review.kind === 'draft') {
    const draft = store.state.drafts.find((row) => row.id === review.refId)
    return Object.assign(base, { content: draft ? draft.markdown : '（草稿已删除）', draft })
  }
  if (review.kind === 'research') {
    const report = store.state.research.find((row) => row.id === review.refId || row.topicId === review.refId)
    return Object.assign(base, { content: report ? report.promptPack : '（调研包已删除）', report })
  }
  const topic = store.state.topics.find((row) => row.id === review.refId)
  return Object.assign(base, { content: topic ? topic.title : '（选题已删除）', topic })
}
