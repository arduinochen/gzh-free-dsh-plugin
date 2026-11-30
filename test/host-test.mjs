/**
 * Host 半部离线自测：用真实网络跑一轮小规模采集 → 评分 → 调研 → 草稿。
 * 用法：node test/host-test.mjs
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Store } from '../lib/store.js'
import { seedSources, runCollection, SEED_SOURCES } from '../lib/collect.js'
import { scoreAll, promoteTopics, funnel, keywordHeat } from '../lib/score.js'
import { buildResearch } from '../lib/research.js'
import { buildDraft } from '../lib/draft.js'

const config = {
  requestTimeoutMs: 25000,
  maxItemsPerSource: 6,
  intervalMinutes: 60,
  githubToken: '',
  topicThreshold: 70,
}

const dir = await mkdtemp(join(tmpdir(), 'medtech-radar-'))
const store = new Store(join(dir, 'radar.json'))
await store.load()
seedSources(store)
console.log('sources seeded:', store.state.sources.length)

// 只跑几条不同协议的信源，覆盖 rss / atom / pubmed / hackernews / web
const picked = ['src-nature-medicine', 'src-arxiv', 'src-hackernews', 'src-pubmed-ai', 'src-mit-tr']
const results = []
for (const id of picked) {
  try {
    const summary = await runCollection(store, config, { sourceId: id })
    results.push({ id, added: summary.added, errors: summary.errors })
  } catch (error) {
    results.push({ id, error: String(error.message || error) })
  }
}
console.log('collect:', JSON.stringify(results, null, 2))

scoreAll(store)
promoteTopics(store, { threshold: config.topicThreshold })
console.log('items:', store.state.items.length, 'topics:', store.state.topics.length)
console.log('funnel:', funnel(store))

const topItem = store.state.items.slice().sort((a, b) => b.score - a.score)[0]
if (!topItem) throw new Error('no items collected')
console.log('top item:', topItem.score, topItem.title, '|', topItem.sourceName)
console.log('breakdown:', topItem.breakdown)

const topic = store.state.topics.find((row) => row.itemId === topItem.id) || store.state.topics[0]
if (!topic) throw new Error('no topic promoted')

const report = await buildResearch(store, topic, config)
console.log('research:', {
  findings: report.findings.length,
  dataPoints: report.dataPoints.length,
  limitations: report.limitations.length,
  mainTextLength: report.mainTextLength,
  fetchError: report.fetchError,
})

const draft = buildDraft(topic, report, { column: topic.category, theme: 'moyu-green' })
console.log('draft markdown length:', draft.markdown.length)
console.log('draft head:\n' + draft.markdown.split('\n').slice(0, 12).join('\n'))

const keywords = keywordHeat(store, 8)
console.log('keywords:', keywords.map((row) => row.term + '×' + row.count).join(', '))

await store.saveNow()
console.log('saved to', store.file)
console.log('ALL CHECKS PASSED')
