/**
 * MedTech Radar 的本地存储（JSON 文件，原子写入）。
 *
 * 有意不用 SQLite：插件在 DSH 进程内运行，数据量是「每天几百条素材」级别，
 * JSON 快照 + 去抖写入足够，也避免为一个 UI 插件引入原生依赖。
 * 数据模型与设计文档一致：sources / raw_articles / events / topic_pool /
 * research_reports / article_drafts / published_articles / article_metrics。
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { dirname } from 'node:path'

const VERSION = 1

export function emptyState() {
  return {
    version: VERSION,
    sources: [],
    items: [],
    events: [],
    topics: [],
    research: [],
    drafts: [],
    metrics: [],
    reviews: [],
    keywords: {},
    meta: {
      seq: {},
      weights: { reach: 25, innovation: 20, credibility: 20, freshness: 15, fit: 10, differentiation: 10 },
      lastCollect: null,
      lastCollectSummary: null,
      collectionHistory: [],
    },
  }
}

export function nextId(state, prefix) {
  const seq = state.meta.seq
  const n = (seq[prefix] || 0) + 1
  seq[prefix] = n
  return prefix + '-' + String(n).padStart(4, '0')
}

export function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .slice(0, 160)
}

export class Store {
  constructor(file) {
    this.file = file
    this.state = emptyState()
    this._saving = null
    this._timer = null
  }

  async load() {
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        this.state = Object.assign(emptyState(), parsed)
        this.state.meta = Object.assign(emptyState().meta, parsed.meta || {})
      }
    } catch (error) {
      if (error && error.code !== 'ENOENT') throw error
    }
    return this.state
  }

  saveNow() {
    if (this._saving) return this._saving
    const snapshot = JSON.stringify(this.state)
    this._saving = (async () => {
      await mkdir(dirname(this.file), { recursive: true })
      const tmp = this.file + '.tmp'
      await writeFile(tmp, snapshot, 'utf8')
      await rename(tmp, this.file)
    })().finally(() => {
      this._saving = null
    })
    return this._saving
  }

  save() {
    if (this._timer) clearTimeout(this._timer)
    this._timer = setTimeout(() => {
      this._timer = null
      this.saveNow().catch(() => {})
    }, 500)
  }

  dispose() {
    if (this._timer) {
      clearTimeout(this._timer)
      this._timer = null
    }
    return this.saveNow().catch(() => {})
  }

  /* ---------- 素材 ---------- */

  hasTitle(title) {
    const key = normalizeTitle(title)
    if (!key) return true
    return this.state.items.some((item) => item.key === key)
  }

  addItem(input) {
    const key = normalizeTitle(input.title)
    if (!key || this.hasTitle(input.title)) return null
    const item = {
      id: nextId(this.state, 'it'),
      key,
      sourceId: input.sourceId,
      sourceName: input.sourceName,
      category: input.category,
      title: input.title,
      summary: input.summary || '',
      url: input.url || '',
      publishedAt: input.publishedAt || null,
      collectedAt: new Date().toISOString(),
      tags: input.tags || [],
      score: input.score || 0,
      eventId: null,
      state: 'new',
      peerReviewed: Boolean(input.peerReviewed),
      doi: input.doi || '',
    }
    this.state.items.unshift(item)
    if (this.state.items.length > 4000) this.state.items.length = 4000
    return item
  }

  /* ---------- 事件 ---------- */

  assignEvent(item) {
    const tags = item.tags || []
    let best = null
    let bestOverlap = 0
    for (const event of this.state.events) {
      const overlap = tags.filter((tag) => event.keywords.includes(tag)).length
      if (overlap > bestOverlap) {
        bestOverlap = overlap
        best = event
      }
    }
    if (best && bestOverlap >= 2) {
      best.count += 1
      best.items.push(item.id)
      best.lastSeen = item.collectedAt
      item.eventId = best.id
      return best
    }
    const event = {
      id: nextId(this.state, 'ev'),
      title: item.title,
      category: item.category,
      keywords: tags.slice(0, 6),
      items: [item.id],
      count: 1,
      firstSeen: item.collectedAt,
      lastSeen: item.collectedAt,
    }
    this.state.events.unshift(event)
    if (this.state.events.length > 1200) this.state.events.length = 1200
    item.eventId = event.id
    return event
  }

  eventById(id) {
    return this.state.events.find((event) => event.id === id) || null
  }

  /* ---------- 关键词 ---------- */

  recordKeywords(tags, category) {
    const now = new Date().toISOString()
    for (const tag of tags) {
      const entry = this.state.keywords[tag] || { term: tag, count: 0, category: category || '', lastSeen: now, promoted: false }
      entry.count += 1
      entry.lastSeen = now
      this.state.keywords[tag] = entry
    }
  }

  /* ---------- 选题 ---------- */

  topicByItem(itemId) {
    return this.state.topics.find((topic) => topic.itemId === itemId) || null
  }

  addTopic(input) {
    const topic = {
      id: nextId(this.state, 'tp'),
      itemId: input.itemId || null,
      eventId: input.eventId || null,
      title: input.title,
      titleCn: input.titleCn || '',
      category: input.category,
      source: input.source,
      url: input.url,
      score: input.score,
      breakdown: input.breakdown || {},
      status: 'candidate',
      createdAt: new Date().toISOString(),
      note: input.note || '',
    }
    this.state.topics.unshift(topic)
    if (this.state.topics.length > 500) this.state.topics.length = 500
    return topic
  }

  /* ---------- 调研 / 草稿 / 指标 ---------- */

  addResearch(report) {
    const existing = this.state.research.find((row) => row.topicId === report.topicId)
    if (existing) {
      Object.assign(existing, report, { updatedAt: new Date().toISOString() })
      return existing
    }
    const row = Object.assign({ id: nextId(this.state, 'rs') }, report, { createdAt: new Date().toISOString() })
    this.state.research.unshift(row)
    return row
  }

  addDraft(draft) {
    const row = Object.assign({ id: nextId(this.state, 'dr') }, draft, {
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    this.state.drafts.unshift(row)
    return row
  }

  setMetric(draftId, patch) {
    let row = this.state.metrics.find((metric) => metric.draftId === draftId)
    if (!row) {
      row = { draftId, reads: 0, likes: 0, shares: 0, saves: 0, updatedAt: null }
      this.state.metrics.push(row)
    }
    Object.assign(row, patch, { updatedAt: new Date().toISOString() })
    return row
  }

  /* ---------- 人工审查 ---------- */

  addReview(input) {
    const review = {
      id: nextId(this.state, 'rv'),
      kind: input.kind,
      refId: input.refId,
      title: input.title || '',
      summary: input.summary || '',
      note: input.note || '',
      payload: input.payload || {},
      status: 'pending',
      createdAt: new Date().toISOString(),
      decidedAt: null,
      decidedBy: null,
      decisionNote: '',
    }
    this.state.reviews.unshift(review)
    if (this.state.reviews.length > 500) this.state.reviews.length = 500
    return review
  }

  latestReview(kind, refId) {
    return this.state.reviews.find((review) => review.kind === kind && review.refId === refId) || null
  }

  reviewById(id) {
    return this.state.reviews.find((review) => review.id === id) || null
  }

  /**
   * 一条草稿只有在「修改时间之后」通过了人工审查，才允许标记发布。
   * 编辑草稿会刷新 updatedAt，从而让旧审批自动失效。
   */
  approvalForDraft(draftId) {
    const draft = this.state.drafts.find((row) => row.id === draftId)
    if (!draft) return null
    const review = this.latestReview('draft', draftId)
    if (!review || review.status !== 'approved') return null
    if (!review.decidedAt) return null
    return new Date(review.decidedAt).getTime() >= new Date(draft.updatedAt).getTime() ? review : null
  }

  /**
   * 发布许可。默认只有一道闸门：草稿所属的「选题」被人通过过即可发布。
   * 调研包与草稿不再需要人工审查（2026-11-30 用户要求）。
   * options.draftReviewRequired=true 时退回旧规则：草稿本身必须有一条晚于修改时间的人工通过记录。
   */
  approvalForPublish(draftId, options = {}) {
    const draft = this.state.drafts.find((row) => row.id === draftId)
    if (!draft) return null
    if (options.draftReviewRequired) return this.approvalForDraft(draftId)
    const topicApproved = (this.state.reviews || []).filter(
      (row) =>
        row.kind === 'topic' &&
        row.refId === draft.topicId &&
        row.status === 'approved' &&
        row.decidedBy === 'human(ui)',
    )
    if (topicApproved.length) return topicApproved[topicApproved.length - 1]
    // 兼容：政策切换到「只审选题」之前，人点过通过的那些草稿审查仍算数，
    // 不再要求晚于最后修改时间（新规则下编辑草稿本来就不该重新进审查）。
    const legacy = (this.state.reviews || []).filter(
      (row) => row.kind === 'draft' && row.refId === draftId && row.status === 'approved' && row.decidedBy === 'human(ui)',
    )
    return legacy.length ? legacy[legacy.length - 1] : null
  }

  decideReview(id, decision, note) {
    const review = this.reviewById(id)
    if (!review) throw new Error('审查项不存在')
    if (review.status !== 'pending') throw new Error('该审查项已处理')
    if (decision !== 'approved' && decision !== 'rejected') throw new Error('decision 只能是 approved / rejected')
    review.status = decision
    review.decidedAt = new Date().toISOString()
    review.decidedBy = 'human(ui)'
    review.decisionNote = note || ''

    if (review.kind === 'draft') {
      const draft = this.state.drafts.find((row) => row.id === review.refId)
      if (draft) draft.status = decision === 'approved' ? 'approved' : 'draft'
    } else if (review.kind === 'topic') {
      const topic = this.state.topics.find((row) => row.id === review.refId)
      if (topic) topic.status = decision === 'approved' ? 'selected' : 'dropped'
    }
    return review
  }

  /* ---------- 统计 ---------- */

  stats() {
    const items = this.state.items
    const today = new Date().toISOString().slice(0, 10)
    const todayItems = items.filter((item) => String(item.collectedAt || '').slice(0, 10) === today)
    return {
      sources: this.state.sources.filter((source) => source.enabled).length,
      sourcesTotal: this.state.sources.length,
      todayItems: todayItems.length,
      totalItems: items.length,
      candidates: this.state.topics.filter((topic) => topic.status === 'candidate').length,
      selected: this.state.topics.filter((topic) => topic.status === 'selected' || topic.status === 'writing').length,
      research: this.state.research.length,
      drafts: this.state.drafts.filter((draft) => draft.status === 'draft' || draft.status === 'review').length,
      published: this.state.drafts.filter((draft) => draft.status === 'published').length,
      reviewsPending: this.state.reviews.filter((review) => review.status === 'pending').length,
      events: this.state.events.length,
      keywords: Object.keys(this.state.keywords).length,
      filtered: items.filter((item) => item.score >= 60).length,
      researchCandidates: items.filter((item) => item.score >= 80).length,
      lastCollect: this.state.meta.lastCollect,
      lastCollectSummary: this.state.meta.lastCollectSummary,
    }
  }
}
