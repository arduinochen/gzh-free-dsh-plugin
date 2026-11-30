/**
 * 选题价值评分：六个维度各 0~100，按可配置权重加权成综合分。
 *
 * 全部是确定性启发式 —— 同样一篇素材每次评分一致，方便回溯「为什么这条进了
 * 选题池」。高传播但可信度存疑的素材会被硬性压分（hype 词、预印本、无 DOI）。
 */
import { CATEGORY_NAME } from './collect.js'

const CONSUMER = [/patient/i, /hospital/i, /doctor/i, /clinical/i, /consumer/i, /wearable/i, /home/i, /患者/, /医生/, /医院/, /居家/, /可穿戴/]
const INNOVATION = [/first/i, /novel/i, /breakthrough/i, /new\s/i, /discover/i, /state-of-the-art/i, /outperform/i, /首次/, /首创/, /突破/, /新方法/, /新发现/]
const HYPE = [/miracle/i, /cure\s/i, /revolution/i, /game.?chang/i, /治愈/, /颠覆/, /革命性/, /100%/]
const BRANDS = [/google/i, /deepmind/i, /openai/i, /nvidia/i, /microsoft/i, /neuralink/i, /intuitive/i, /medtronic/i, /abbott/i, /siemens/i, /philips/i, /isomorphic/i]
const CREDIBLE = /nature|science|lancet|nejm|cell|pubmed|europe pmc/i

const CATEGORY_FIT = {
  'medical-ai': 92,
  medtech: 88,
  research: 85,
  device: 86,
  business: 78,
  opensource: 74,
}

const clamp = (value, low = 0, high = 100) => Math.max(low, Math.min(high, Math.round(value)))

function matches(list, text) {
  let count = 0
  for (const pattern of list) if (pattern.test(text)) count += 1
  return count
}

function freshness(publishedAt) {
  if (!publishedAt) return 60
  const days = (Date.now() - new Date(publishedAt).getTime()) / 86400000
  if (!Number.isFinite(days) || days < 0) return 75
  if (days <= 1) return 100
  if (days <= 3) return 92
  if (days <= 7) return 82
  if (days <= 14) return 70
  if (days <= 30) return 58
  return 40
}

export function scoreItem(item, state) {
  const text = String(item.title || '') + ' ' + String(item.summary || '')
  const reasons = []

  const consumerHits = matches(CONSUMER, text)
  const brandHits = matches(BRANDS, text)
  const reach = clamp(48 + Math.min(consumerHits, 3) * 9 + Math.min(brandHits, 2) * 6 + (/[?？]/.test(item.title) ? 4 : 0))
  if (consumerHits) reasons.push('面向患者/临床场景')
  if (brandHits) reasons.push('涉及知名机构')

  const innovationHits = matches(INNOVATION, text)
  const innovation = clamp(42 + Math.min(innovationHits, 4) * 11 + (item.peerReviewed ? 4 : 0))
  if (innovationHits >= 2) reasons.push('含明确技术突破表述')

  const hypeHits = matches(HYPE, text)
  let credibility = 52
  if (CREDIBLE.test(item.sourceName || '')) credibility += 18
  if (item.peerReviewed) credibility += 10
  if (item.doi) credibility += 8
  if (String(item.summary || '').length > 300) credibility += 5
  if (item.peerReviewed === false && /bioRxiv|medRxiv|arXiv/i.test(item.sourceName || '')) {
    credibility -= 15
    reasons.push('预印本，需标注未经同行评审')
  }
  if (hypeHits) {
    credibility -= 22
    reasons.push('含夸大用语，需人工核实')
  }
  credibility = clamp(credibility)

  const fresh = freshness(item.publishedAt)
  if (fresh >= 90) reasons.push('时效性强')

  const fit = clamp(CATEGORY_FIT[item.category] || 75)

  const event = state.events.find((row) => row.id === item.eventId)
  let differentiation = 70
  if (event) {
    if (event.count === 1) differentiation = 72
    else if (event.count <= 3) differentiation = 84
    else differentiation = 66
    if (event.count > 3) reasons.push('已被多家媒体覆盖')
  }
  if ((item.tags || []).length <= 1) differentiation += 6
  differentiation = clamp(differentiation)

  const weights = state.meta.weights
  const total =
    (reach * weights.reach +
      innovation * weights.innovation +
      credibility * weights.credibility +
      fresh * weights.freshness +
      fit * weights.fit +
      differentiation * weights.differentiation) /
    Math.max(1, Object.values(weights).reduce((sum, value) => sum + value, 0))

  return {
    score: Math.round(total * 10) / 10,
    breakdown: {
      reach,
      innovation,
      credibility,
      freshness: fresh,
      fit,
      differentiation,
    },
    reasons,
  }
}

export function scoreAll(store) {
  for (const item of store.state.items) {
    const result = scoreItem(item, store.state)
    item.score = result.score
    item.breakdown = result.breakdown
    item.reasons = result.reasons
  }
  for (const topic of store.state.topics) {
    if (topic.itemId) {
      const item = store.state.items.find((row) => row.id === topic.itemId)
      if (item) {
        topic.score = item.score
        topic.breakdown = item.breakdown
      }
    }
  }
}

/** 评分后把高分素材自动放进选题池（不覆盖人工选择/丢弃状态）。 */
export function promoteTopics(store, options = {}) {
  const threshold = options.threshold || 75
  const limit = options.limit || 30
  let created = 0
  for (const item of store.state.items) {
    if (created >= limit) break
    if (item.state !== 'new') continue
    if (item.score < threshold) continue
    if (store.topicByItem(item.id)) continue
    store.addTopic({
      itemId: item.id,
      eventId: item.eventId,
      title: item.title,
      category: item.category,
      source: item.sourceName,
      url: item.url,
      score: item.score,
      breakdown: item.breakdown,
      note: (item.reasons || []).join(' · '),
    })
    created += 1
  }
  return created
}

export function keywordHeat(store, limit = 40) {
  return Object.values(store.state.keywords)
    .filter((entry) => entry.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map((entry) => Object.assign({}, entry, { categoryName: CATEGORY_NAME[entry.category] || '' }))
}

export function funnel(store) {
  const items = store.state.items
  return {
    raw: items.length,
    deduped: items.length,
    filtered: items.filter((item) => item.score >= 60).length,
    scored: items.filter((item) => item.score >= 75).length,
    researchCandidates: items.filter((item) => item.score >= 80).length,
    selected: store.state.topics.filter((topic) => topic.status === 'selected' || topic.status === 'writing').length,
  }
}
