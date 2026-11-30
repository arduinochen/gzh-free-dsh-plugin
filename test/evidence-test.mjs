import assert from 'node:assert/strict'
import { buildResearch } from '../lib/research.js'
import { buildDraft } from '../lib/draft.js'
import { submitReview } from '../lib/review.js'

const quote = 'In external validation with 100 patients, accuracy reached 66 percent under the reported experimental conditions.'
const originalFetch = globalThis.fetch
const makeStore = (summary = quote) => ({
  state: { items: [{ id: 'item', title: 'Study', summary, url: 'https://example.com/study' }] },
  addResearch: (report) => ({ id: 'research', ...report }), save() {},
})
try {
  globalThis.fetch = async () => { throw new Error('unavailable') }
  const topic = { id: 'topic', itemId: 'item', title: 'Study', category: 'research' }
  const summary = await buildResearch(makeStore(), topic, { requestTimeoutMs: 100 })
  assert.equal(summary.coverage, 'summary-only')
  assert.match(summary.fetchError, /unavailable/)
  assert.equal(summary.evidence[0].location, 'summary')
  assert.equal(summary.evidence[0].verified, false)
  assert.equal(summary.evidence[0].url, 'https://example.com/study')
  assert.match(summary.promptPack, /目前只有采集摘要/)
  const empty = await buildResearch(makeStore(''), topic, { requestTimeoutMs: 100 })
  assert.equal(empty.coverage, 'empty')
  globalThis.fetch = async () => new Response('<article><p>' + quote + '</p></article>')
  const extracted = await buildResearch(makeStore(''), topic, { requestTimeoutMs: 100 })
  assert.equal(extracted.coverage, 'page-extract')
  assert.equal(extracted.evidence[0].location, 'page-extract')
  assert.match(extracted.coverageNote, /未确认是论文全文/)
  assert.match(extracted.promptPack, /未确认同行评审/)
  assert.doesNotMatch(extracted.promptPack, /（预印本\/非同行评审）/)
  assert.match(buildDraft(topic, extracted).markdown, /不能把新闻或仓库一律写成预印本/)
  const store = {
    state: { drafts: [{ id: 'draft', markdown: '- 研究：[PubMed](https://example.com/1) · DOI 10.1/a' }], reviews: [] },
    addReview: (review) => review,
  }
  assert.equal(submitReview(store, 'draft', 'draft').payload.checks.sources, 1)
  console.log('Evidence coverage, provenance, missing-data handling and source counting passed')
} finally {
  globalThis.fetch = originalFetch
}
