/**
 * Host API 集成自测：用假 ctx 挂载路由，然后按面板真实调用顺序打一遍接口。
 * 用法：node test/host-api-test.mjs
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'

const module = await import('../index.js')

const dir = await mkdtemp(join(tmpdir(), 'radar-api-'))
let handler = null
const disposers = []
const ctx = {
  webServer: {
    register(options) {
      handler = options.handler
      return () => {}
    },
  },
  tools: { register() { return () => {} } },
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
    return () => {}
  },
  logger: { info() {}, warn() {} },
}

module.apply(ctx, { dataDir: dir, autoCollect: false, requestTimeoutMs: 25000, maxItemsPerSource: 4, topicThreshold: 40 })

if (!handler) throw new Error('route handler not registered')

function call(method, path, body) {
  return new Promise((resolve, reject) => {
    const req = new PassThrough()
    req.method = method
    req.url = '/medtech-radar' + path
    const res = {
      status: 0,
      writeHead(status) {
        this.status = status
      },
      end(payload) {
        try {
          resolve({ status: this.status, data: JSON.parse(payload) })
        } catch (error) {
          reject(error)
        }
      },
    }
    handler(req, res).catch(reject)
    setImmediate(() => {
      if (body !== undefined) req.write(JSON.stringify(body))
      req.end()
    })
  })
}

let failures = 0
const check = (label, condition, detail) => {
  if (condition) console.log('  ok   ' + label)
  else {
    failures += 1
    console.log('  FAIL ' + label + (detail ? ' — ' + detail : ''))
  }
}

const state1 = await call('GET', '/api/state')
check('GET state', state1.status === 200 && state1.data.ok)
check('内置信源已播种', state1.data.state.sources.length >= 20, 'sources=' + state1.data.state.sources.length)
check('分类齐全', state1.data.state.categories.length === 6)

const collect = await call('POST', '/api/collect', { force: true, sourceId: 'src-nature-medicine' })
check('POST collect', collect.status === 200 && collect.data.ok, collect.data.error)
check('采集到素材', collect.data.state.items.length > 0, 'items=' + collect.data.state.items.length)

const afterCollect = collect.data.state
const firstItem = afterCollect.items[0]
check('素材带评分', typeof firstItem.score === 'number' && firstItem.score > 0, String(firstItem.score))
check('素材带分类', Boolean(firstItem.category))

const toggle = await call('POST', '/api/source', { action: 'toggle', id: 'src-pubmed-ai', enabled: false })
check('停用信源', toggle.status === 200 && toggle.data.state.sources.find((row) => row.id === 'src-pubmed-ai').enabled === false)

const add = await call('POST', '/api/source', {
  action: 'add',
  source: { name: '测试源', url: 'https://example.com/feed', kind: 'rss', category: 'research' },
})
check('新增信源', add.status === 200 && add.data.state.sources.some((row) => row.name === '测试源'))

const topics = add.data.state.topics
check('选题池有内容', topics.length > 0, 'topics=' + topics.length)

const topic = topics[0]
const research = await call('POST', '/api/research', { topicId: topic.id })
check('POST research', research.status === 200 && research.data.ok, research.data.error)
check('调研包含关键字段', research.data.ok && Array.isArray(research.data.report.findings) && typeof research.data.report.promptPack === 'string')

const viewReport = await call('POST', '/api/research/view', { id: research.data.report.id })
check('读取调研包全文', viewReport.status === 200 && Boolean(viewReport.data.report.promptPack))

const draft = await call('POST', '/api/draft', { topicId: topic.id, column: topic.category, theme: 'moyu-green' })
check('生成草稿', draft.status === 200 && draft.data.ok, draft.data.error)
check('草稿有 Markdown', draft.data.ok && draft.data.draft.markdown.length > 200)

const save = await call('POST', '/api/draft/save', { id: draft.data.draft.id, markdown: draft.data.draft.markdown + '\n\n补充一句。' })
check('保存草稿', save.status === 200 && save.data.state.drafts[0].markdown.includes('补充一句'))

const blocked = await call('POST', '/api/draft/status', { id: draft.data.draft.id, status: 'published' })
check('未审查发布被拒绝', blocked.data.ok === false && /审查/.test(blocked.data.error), JSON.stringify(blocked.data))

const afterBlocked = await call('GET', '/api/state')
const draftReview = afterBlocked.data.state.reviews.find((row) => row.kind === 'draft' && row.refId === draft.data.draft.id)
check('草稿不再自动送审', !draftReview)

// 唯一闸门是选题：先在面板通过选题
const selected = await call('POST', '/api/topic', { action: 'select', id: topic.id })
check('选中选题产生审查', selected.status === 200 && selected.data.ok !== false, JSON.stringify(selected.data))
const afterSelect = await call('GET', '/api/state')
const topicReview = afterSelect.data.state.reviews.find((row) => row.kind === 'topic' && row.refId === topic.id && row.status === 'pending')
check('选题审查在队列里', Boolean(topicReview))
const approved = await call('POST', '/api/review', { action: 'decide', id: topicReview.id, decision: 'approved' })
check('人工通过选题', approved.status === 200 && approved.data.review.status === 'approved')

const status = await call('POST', '/api/draft/status', { id: draft.data.draft.id, status: 'published' })
check('选题通过后发布成功', status.status === 200 && status.data.state.drafts[0].status === 'published')

const metrics = await call('POST', '/api/metrics', { id: draft.data.draft.id, reads: 1234, likes: 56 })
check('写入运营数据', metrics.status === 200 && metrics.data.state.metrics.some((row) => row.draftId === draft.data.draft.id && row.reads === 1234))

const weights = await call('POST', '/api/topic', { action: 'weights', weights: { reach: 30, innovation: 25, credibility: 25, freshness: 10, fit: 5, differentiation: 5 } })
check('更新权重并重算', weights.status === 200 && weights.data.state.weights.reach === 30)

// 任意素材都能开始写：按需建选题（已有则复用），重复调用不重复建
const st = await call('GET', '/api/state')
const anyItem = st.data.state.items[0]
const beforeTopic = st.data.state.topics.find((tp) => tp.itemId === anyItem.id) || null
const madeTopic = await call('POST', '/api/topic', { action: 'create', itemId: anyItem.id })
check('按需建选题接口可用', madeTopic.status === 200 && Boolean(madeTopic.data.topic) && madeTopic.data.topic.itemId === anyItem.id)
check('已有选题时复用不重复建', !beforeTopic || madeTopic.data.topic.id === beforeTopic.id)
const madeAgain = await call('POST', '/api/topic', { action: 'create', itemId: anyItem.id })
check('重复调用返回同一条选题', madeAgain.data.topic.id === madeTopic.data.topic.id)
const missingItem = await call('POST', '/api/topic', { action: 'create', itemId: 'nope' })
check('不存在的素材被拒绝', missingItem.data.ok === false && /素材不存在/.test(missingItem.data.error))

const bad = await call('POST', '/api/topic', { action: 'select', id: 'nope' })
check('错误返回 ok:false', bad.data.ok === false && /选题不存在/.test(bad.data.error))

for (const dispose of disposers.reverse()) {
  try {
    await dispose()
  } catch {
    /* ignore */
  }
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : '\n' + failures + ' CHECK(S) FAILED')
if (failures > 0) process.exit(1)
