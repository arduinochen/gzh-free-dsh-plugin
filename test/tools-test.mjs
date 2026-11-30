/**
 * Agent 工具 + 人工审查闸门的集成自测。
 * 用法：node test/tools-test.mjs
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'

const module = await import('../index.js')

const dir = await mkdtemp(join(tmpdir(), 'radar-tools-'))
let handler = null
const tools = new Map()
const ctx = {
  webServer: { register(options) { handler = options.handler; return () => {} } },
  tools: { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
  effect(fn) { const d = fn(); return () => {} },
  logger: { info() {}, warn() {} },
}

module.apply(ctx, { dataDir: dir, autoCollect: false, requestTimeoutMs: 25000, maxItemsPerSource: 3, topicThreshold: 30 })

function call(method, path, body) {
  return new Promise((resolve, reject) => {
    const req = new PassThrough()
    req.method = method
    req.url = '/medtech-radar' + path
    const res = {
      status: 0,
      writeHead(status) { this.status = status },
      end(payload) { try { resolve({ status: this.status, data: JSON.parse(payload) }) } catch (e) { reject(e) } },
    }
    handler(req, res).catch(reject)
    setImmediate(() => { if (body !== undefined) req.write(JSON.stringify(body)); req.end() })
  })
}

let failures = 0
const check = (label, condition, detail) => {
  if (condition) console.log('  ok   ' + label)
  else { failures += 1; console.log('  FAIL ' + label + (detail ? ' — ' + detail : '')) }
}
const tool = async (name, args) => {
  const definition = tools.get(name)
  if (!definition) throw new Error('missing tool: ' + name)
  return definition.execute(args || {})
}

// 工具已注册
check('工具数量 ≥ 20', tools.size >= 20, 'tools=' + tools.size)
for (const name of ['medtech_overview', 'medtech_collect', 'medtech_list_items', 'medtech_create_research', 'medtech_generate_draft', 'medtech_publish_draft', 'medtech_list_reviews']) {
  check('已注册 ' + name, tools.has(name))
}

const overview = await tool('medtech_overview')
check('overview 有 stats', Boolean(overview.stats))

const collect = await tool('medtech_collect', { force: true, sourceId: 'src-nature-medicine' })
check('采集工具返回新增数', collect.added > 0, 'added=' + collect.added)

const list = await tool('medtech_list_items', { limit: 5 })
check('素材列表非空', list.items.length > 0)
const firstItem = list.items[0]

const topicSelect = await call('POST', '/api/topic', { action: 'select', id: (await tool('medtech_list_topics', { limit: 1 })).topics[0]?.id })
check('直接选中文档外接口仍可用', topicSelect.status === 200)

// 唯一的闸门：选题。调研与草稿不再送审（reviewResearch / reviewDraft 默认 false）
const topics = (await tool('medtech_list_topics', {})).topics
if (!topics.length) throw new Error('no topics')
const topicAction = await tool('medtech_topic_action', { id: topics[0].id, action: 'select' })
check('选题 select 产生审查', topicAction.review && topicAction.review.status === 'pending')

const research = await tool('medtech_create_research', { topicId: topics[0].id })
check('调研工具返回报告', Boolean(research.report && research.report.promptPack))
check('调研不再自动送审', research.review === null)

const draft = await tool('medtech_generate_draft', { topicId: topics[0].id, column: 'research', theme: 'red-white' })
check('草稿工具返回正文', draft.draft.markdown.length > 200)
check('草稿不再自动送审', draft.review === null)

// 选题还没被人通过时，不能发布
let publishError = ''
try { await tool('medtech_publish_draft', { id: draft.draft.id }) } catch (error) { publishError = String(error.message || error) }
check('选题未通过时发布被拒绝', /选题/.test(publishError), publishError)

const early = await call('POST', '/api/draft/status', { id: draft.draft.id, status: 'approved' })
check('API 同样阻止选题未通过时发布', early.data.ok === false && /选题/.test(early.data.error), JSON.stringify(early.data))

// 人在 UI 里通过选题
const pending = (await tool('medtech_list_reviews', { status: 'pending' })).reviews
const topicReview = pending.find((row) => row.kind === 'topic' && row.refId === topics[0].id)
check('选题审查在队列里', Boolean(topicReview))
const decide = await call('POST', '/api/review', { action: 'decide', id: topicReview.id, decision: 'approved', note: '选题方向确认' })
check('UI 通过选题', decide.status === 200 && decide.data.review.status === 'approved')

// 选题通过后，草稿直接可发布（不需要草稿审查）
const published = await tool('medtech_publish_draft', { id: draft.draft.id })
check('选题通过后可直接发布', published.draft.status === 'published', JSON.stringify(published))

// 编辑草稿不再产生审查，也不影响发布权
const saved = await tool('medtech_save_draft', { id: draft.draft.id, markdown: draft.draft.markdown + '\n\n编辑一行。' })
check('保存草稿不产生审查', saved.review === null)
check('保存后仍可发布', saved.canPublish === true)
const republished = await tool('medtech_publish_draft', { id: draft.draft.id })
check('编辑后仍可发布', republished.draft.status === 'published')

// 选题被退回：状态回到 dropped，且该选题下的草稿不能再发布
const another = topics.find((row) => row.id !== topics[0].id)
if (another) {
  const picked = await tool('medtech_topic_action', { id: another.id, action: 'select' })
  const reject = await call('POST', '/api/review', { action: 'decide', id: picked.review.id, decision: 'rejected', note: '方向不合适' })
  check('退回后选题回到 dropped', reject.data.state.topics.find((row) => row.id === another.id).status === 'dropped')
  const draft2 = await tool('medtech_generate_draft', { topicId: another.id, column: 'research', theme: 'red-white' })
  let publishBlocked = ''
  try { await tool('medtech_publish_draft', { id: draft2.draft.id }) } catch (error) { publishBlocked = String(error.message || error) }
  check('退回选题的草稿不能发布', /选题/.test(publishBlocked), publishBlocked)
}

// 选题池瘦身：只动候选，保留高分，可 dryRun
const pruneDry = await tool('medtech_prune_topics', { keep: 3, dryRun: true })
check('瘦身 dryRun 不落盘', pruneDry.dryRun === true && pruneDry.dropped >= 0)
const prune = await tool('medtech_prune_topics', { keep: 8 })
check('瘦身把多余候选标为 dropped', prune.dropped >= 0 && prune.kept <= 8, JSON.stringify({ kept: prune.kept, dropped: prune.dropped }))

// 删除草稿：连同审查记录一起清掉
const tempDraft = await tool('medtech_generate_draft', { topicId: topics[0].id, column: 'research', theme: 'red-white' })
const del = await tool('medtech_delete_draft', { id: tempDraft.draft.id })
check('删除草稿', del.removed === 1)
check('删除草稿后查不到', !(await tool('medtech_list_drafts', {})).drafts.some((row) => row.id === tempDraft.draft.id))

// 信源工具
// 工具输出必须是「无损 JSON」：不能出现 undefined / NaN / Date（宿主会直接判 INVALID_TOOL_OUTPUT）
const walkBad = (value, path = '$') => {
  if (value === undefined) return path + ' = undefined'
  if (typeof value === 'number' && !Number.isFinite(value)) return path + ' = ' + value
  if (value instanceof Date) return path + ' = Date'
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const bad = walkBad(value[index], path + '[' + index + ']')
      if (bad) return bad
    }
    return null
  }
  if (value && typeof value === 'object') {
    for (const [key, row] of Object.entries(value)) {
      const bad = walkBad(row, path + '.' + key)
      if (bad) return bad
    }
  }
  return null
}
const sourceList = await tool('medtech_list_sources', {})
check('信源列表可用', Array.isArray(sourceList.sources))
check('信源列表是无损 JSON', walkBad(sourceList) === null, String(walkBad(sourceList)))
const sources = (await tool('medtech_list_sources', {})).sources
check('信源列表 ≥ 20', sources.length >= 20)
const toggled = await tool('medtech_set_source_enabled', { id: 'src-pubmed-ai', enabled: false })
check('停用信源', toggled.source.enabled === false)
const added = await tool('medtech_add_source', { name: '工具测试源', url: 'https://example.com/feed', kind: 'rss', category: 'research' })
check('新增信源', Boolean(added.source && added.source.id))
const removed = await tool('medtech_remove_source', { id: added.source.id })
check('删除信源', removed.removed.id === added.source.id)

// 权重
const weights = await tool('medtech_set_weights', { reach: 30, innovation: 25 })
check('权重更新', weights.weights.reach === 30)

// 指标
const metrics = await tool('medtech_record_metrics', { id: draft.draft.id, reads: 321, likes: 12 })
check('运营回填', metrics.metric.reads === 321)

console.log(failures === 0 ? '\nALL CHECKS PASSED' : '\n' + failures + ' CHECK(S) FAILED')
if (failures > 0) process.exit(1)
