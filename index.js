/**
 * Host half of `@local/dsh-medtech-radar` — 医疗 × AI × 科技公众号推文助手.
 *
 * 五件事：信源采集 → 事件聚合 → 选题评分 → 深度调研 → 草稿生成。
 * 数据落在 `$DSH_HOME/gzh-radar/radar.json`，浏览器半部通过 `/medtech-radar/api`
 * 读写；采集与评分全部在 Host 侧完成，面板只负责展示与编辑。
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

import { Store } from './lib/store.js'
import { CATEGORIES, SEED_SOURCES, seedSources, runCollection } from './lib/collect.js'
import { scoreAll, promoteTopics, keywordHeat, funnel } from './lib/score.js'
import { buildResearch } from './lib/research.js'
import { buildDraft, COLUMNS } from './lib/draft.js'
import { submitReview, reviewView } from './lib/review.js'
import { detectAiTells } from './lib/humanize.js'
import { createTranslator } from './lib/translate.js'
import { registerTools } from './lib/tools.js'

export const name = 'dsh-medtech-radar'
export const inject = ['webServer', 'tools']

/**
 * 插件配置。Schemastery 只在 DSH 安装目录里可用，因此这里用动态 import 拿：
 * 拿不到时退化成「无 schema + 内联默认值」，插件照样能加载（不会因为一个
 * 可选依赖缺失就整块 UI 消失）。
 */
const DEFAULT_CONFIG = {
  dataDir: '',
  autoCollect: true,
  intervalMinutes: 60,
  maxItemsPerSource: 20,
  requestTimeoutMs: 20000,
  githubToken: '',
  initialCollectDelayMs: 15000,
  topicThreshold: 75,
  translate: true,
  translateProvider: 'deepseek-account',
  translateModel: 'deepseek-flash',
  translateTimeoutMs: 30000,
}

let Schema = null
try {
  Schema = (await import('@deepseek-ai/schemastery')).default
} catch {
  Schema = null
}

export const Config = Schema
  ? Schema.object({
      dataDir: Schema.string().default(''),
      autoCollect: Schema.boolean().default(true),
      intervalMinutes: Schema.number().default(60),
      maxItemsPerSource: Schema.number().default(20),
      requestTimeoutMs: Schema.number().default(20000),
      githubToken: Schema.string().default(''),
      initialCollectDelayMs: Schema.number().default(15000),
      topicThreshold: Schema.number().default(75),
      translate: Schema.boolean().default(true),
      translateProvider: Schema.string().default('deepseek-account'),
      translateModel: Schema.string().default('deepseek-flash'),
      translateTimeoutMs: Schema.number().default(30000),
    })
  : undefined

const ROUTE = '/medtech-radar'

function resolveDataDir(config) {
  if (config.dataDir) return config.dataDir
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'gzh-radar')
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => {
      data += chunk
      if (data.length > 4 * 1024 * 1024) {
        reject(new Error('body too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

function publicState(store) {
  const state = store.state
  return {
    stats: store.stats(),
    sources: state.sources,
    items: state.items.slice(0, 300).map((item) => Object.assign({}, item, { summary: String(item.summary || '').slice(0, 800) })),
    topics: state.topics.slice(0, 120),
    events: state.events.slice(0, 60).map((event) => ({ id: event.id, title: event.title, count: event.count, keywords: event.keywords, lastSeen: event.lastSeen })),
    keywords: keywordHeat(store, 60),
    funnel: funnel(store),
    research: state.research.map((report) => {
      const copy = Object.assign({}, report)
      delete copy.mainText
      delete copy.promptPack
      copy.promptLength = (report.promptPack || '').length
      return copy
    }),
    drafts: state.drafts,
    metrics: state.metrics,
    reviews: state.reviews.slice(0, 100),
    weights: state.meta.weights,
    history: state.meta.collectionHistory || [],
    categories: CATEGORIES,
    columns: COLUMNS,
    meta: {
      lastCollect: state.meta.lastCollect,
      lastCollectSummary: state.meta.lastCollectSummary,
      seededAt: state.meta.seededAt,
      dataFile: store.file,
    },
  }
}

export function apply(ctx, userConfig) {
  const config = Object.assign({}, DEFAULT_CONFIG, userConfig || {})
  const store = new Store(join(resolveDataDir(config), 'radar.json'))
  const ready = store
    .load()
    .then(() => {
      seedSources(store)
      scoreAll(store)
      promoteTopics(store, { threshold: config.topicThreshold })
      return store.saveNow()
    })
    .catch((error) => {
      try {
        ctx.logger && ctx.logger.warn && ctx.logger.warn('dsh-medtech-radar: 数据初始化失败 ' + String(error && error.message))
      } catch {
        /* ignore */
      }
    })

  const collect = async (options) => {
    await ready
    const summary = await runCollection(store, config, options || {})
    scoreAll(store)
    promoteTopics(store, { threshold: config.topicThreshold })
    await store.saveNow()
    return summary
  }

  const translator = createTranslator(ctx, config)
  const statePayload = () => {
    const payload = publicState(store)
    payload.translateStats = translator.stats ? translator.stats() : null
    return payload
  }

  registerTools(ctx, {
    store,
    config,
    collect,
    translator,
    save: () => store.saveNow(),
    ready: () => ready,
  })

  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE,
      async handler(req, res) {
        const rawUrl = typeof req.url === 'string' ? req.url : ''
        const path = rawUrl.split('?')[0]
        const method = (req.method || 'GET').toUpperCase()
        try {
          await ready
          if (path === ROUTE + '/api/state' && method === 'GET') {
            sendJson(res, 200, { ok: true, state: statePayload() })
            return
          }

          if (path === ROUTE + '/api/collect' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const summary = await collect({ force: body.force !== false, sourceId: body.sourceId })
            sendJson(res, 200, { ok: true, summary, state: statePayload() })
            return
          }

          if (path === ROUTE + '/api/source' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const action = body.action
            const sources = store.state.sources
            if (action === 'toggle') {
              const source = sources.find((row) => row.id === body.id)
              if (!source) throw new Error('信源不存在')
              source.enabled = Boolean(body.enabled)
            } else if (action === 'test') {
              const summary = await collect({ sourceId: body.id })
              sendJson(res, 200, { ok: true, summary, state: statePayload() })
              return
            } else if (action === 'delete') {
              const index = sources.findIndex((row) => row.id === body.id)
              if (index >= 0) sources.splice(index, 1)
            } else if (action === 'add') {
              const input = body.source || {}
              if (!input.name || !input.url) throw new Error('名称和地址必填')
              sources.push({
                id: 'src-custom-' + Date.now().toString(36),
                name: String(input.name),
                category: input.category || 'research',
                kind: input.kind || 'rss',
                url: String(input.url),
                query: input.query || '',
                intervalMin: Number(input.intervalMin) || 120,
                enabled: true,
                lastRun: null,
                lastStatus: 'idle',
                lastCount: 0,
                lastError: '',
                lastHash: '',
                note: '手动添加',
              })
            } else if (action === 'reset') {
              store.state.sources = []
              seedSources(store)
            } else {
              throw new Error('未知操作：' + String(action))
            }
            await store.saveNow()
            sendJson(res, 200, { ok: true, state: statePayload() })
            return
          }

          if (path === ROUTE + '/api/topic' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const action = body.action
            if (action === 'weights') {
              const next = Object.assign({}, store.state.meta.weights, body.weights || {})
              const sum = Object.values(next).reduce((total, value) => total + Number(value || 0), 0)
              if (!(sum > 0)) throw new Error('权重之和必须大于 0')
              for (const key of Object.keys(next)) next[key] = Math.max(0, Number(next[key]) || 0)
              store.state.meta.weights = next
              scoreAll(store)
            } else if (action === 'create') {
              /* 从「发现」直接写这篇：素材还没进选题池时按需建一条选题（字段与自动入池一致） */
              const item = store.state.items.find((row) => row.id === body.itemId)
              if (!item) throw new Error('素材不存在')
              let created = store.topicByItem(item.id)
              if (!created) {
                created = store.addTopic({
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
                item.state = 'topic'
              }
              await store.saveNow()
              sendJson(res, 200, { ok: true, topic: created, state: statePayload() })
              return
            } else {
              const topic = store.state.topics.find((row) => row.id === body.id)
              if (!topic) throw new Error('选题不存在')
              if (action === 'select') {
                topic.status = 'selected'
                // 面板里点「选中」也要进审查队列：发布许可现在只看选题是否被人通过。
                submitReview(store, 'topic', topic.id, '面板选中，待人工确认')
                const item = store.state.items.find((row) => row.id === topic.itemId)
                if (item) {
                  item.state = 'topic'
                  if (!item.titleCn && translator.enabled) {
                    const zh = await translator.translate([item.title, String(item.summary || '').slice(0, 700)])
                    if (zh && zh[0]) {
                      item.titleCn = zh[0]
                      item.summaryCn = zh[1] || ''
                      topic.titleCn = zh[0]
                    }
                  }
                }
              } else if (action === 'drop') {
                topic.status = 'dropped'
              } else if (action === 'restore') {
                topic.status = 'candidate'
              } else if (action === 'score') {
                scoreAll(store)
              } else {
                throw new Error('未知操作：' + String(action))
              }
            }
            await store.saveNow()
            sendJson(res, 200, { ok: true, state: statePayload() })
            return
          }

          if (path === ROUTE + '/api/research' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const topic = store.state.topics.find((row) => row.id === body.topicId)
            if (!topic) throw new Error('选题不存在')
            const report = await buildResearch(store, topic, config, translator)
            topic.status = 'writing'
            const review = config.reviewResearch ? submitReview(store, 'research', report.id, '调研包已生成，待人工核对证据') : null
            await store.saveNow()
            sendJson(res, 200, { ok: true, report, review, state: statePayload() })
            return
          }

          if (path === ROUTE + '/api/draft' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const topic = store.state.topics.find((row) => row.id === body.topicId)
            if (!topic) throw new Error('选题不存在')
            let report = store.state.research.filter((row) => row.topicId === topic.id).pop()
            if (!report) {
              report = await buildResearch(store, topic, config)
              config.reviewResearch ? submitReview(store, 'research', report.id, '写作时补抓的调研包，待人工核对证据') : null
            }
            const draft = buildDraft(topic, report, { column: body.column, theme: body.theme })
            const saved = store.addDraft(draft)
            const review = config.reviewDraft ? submitReview(store, 'draft', saved.id, '初稿已生成，待人工审稿') : null
            currentTopicStatus(store, topic)
            await store.saveNow()
            sendJson(res, 200, { ok: true, draft: saved, review, state: statePayload() })
            return
          }

          if (path === ROUTE + '/api/draft/save' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const draft = store.state.drafts.find((row) => row.id === body.id)
            if (!draft) throw new Error('草稿不存在')
            if (typeof body.markdown === 'string') draft.markdown = body.markdown
            if (typeof body.title === 'string') draft.title = body.title
            if (typeof body.theme === 'string') draft.theme = body.theme
            if (typeof body.column === 'string') draft.column = body.column
            draft.updatedAt = new Date().toISOString()
            if (draft.status === 'approved' || draft.status === 'published') draft.status = 'draft'
            const review = config.reviewDraft ? submitReview(store, 'draft', draft.id, '编辑后重新送审') : null
            await store.saveNow()
            sendJson(res, 200, { ok: true, review, state: statePayload() })
            return
          }

          if (path === ROUTE + '/api/draft/status' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const draft = store.state.drafts.find((row) => row.id === body.id)
            if (!draft) throw new Error('草稿不存在')
            if (!['draft', 'review', 'approved', 'published'].includes(body.status)) throw new Error('非法状态')
            if (body.status === 'approved' || body.status === 'published') {
              const approval = store.approvalForPublish(draft.id, { draftReviewRequired: config.reviewDraft })
              if (!approval) {
                throw new Error(
                  config.reviewDraft
                    ? '尚未通过草稿人工审查，或审查后又被编辑过；请在「审查」里由人确认'
                    : '该草稿所属的选题还没有被人通过；请在「审查」里先通过选题',
                )
              }
            }
            draft.status = body.status
            draft.updatedAt = new Date().toISOString()
            await store.saveNow()
            sendJson(res, 200, { ok: true, state: statePayload() })
            return
          }

          if (path === ROUTE + '/api/metrics' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            if (!body.id) throw new Error('缺少草稿 id')
            store.setMetric(body.id, {
              reads: Number(body.reads) || 0,
              likes: Number(body.likes) || 0,
              shares: Number(body.shares) || 0,
              saves: Number(body.saves) || 0,
            })
            await store.saveNow()
            sendJson(res, 200, { ok: true, state: statePayload() })
            return
          }

          if (path === ROUTE + '/api/research/view' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const report = store.state.research.find((row) => row.id === body.id || row.topicId === body.topicId)
            if (!report) throw new Error('调研报告不存在')
            sendJson(res, 200, { ok: true, report })
            return
          }

          if (path === ROUTE + '/api/translate' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const item = store.state.items.find((row) => row.id === body.itemId)
            if (!item) throw new Error('素材不存在')
            if (!item.titleCn) {
              const zh = await translator.translate([item.title, String(item.summary || '').slice(0, 700)])
              if (!zh) throw new Error('翻译失败（模型或配置不可用）')
              item.titleCn = zh[0] || ''
              item.summaryCn = zh[1] || ''
              await store.saveNow()
            }
            sendJson(res, 200, { ok: true, item: { id: item.id, title: item.title, titleCn: item.titleCn, summaryCn: item.summaryCn } })
            return
          }

          if (path === ROUTE + '/api/humanize' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            let markdown = typeof body.markdown === 'string' ? body.markdown : ''
            if (!markdown && body.draftId) {
              const draft = store.state.drafts.find((row) => row.id === body.draftId)
              if (!draft) throw new Error('草稿不存在')
              markdown = draft.markdown
            }
            if (!markdown) throw new Error('请提供 markdown 或 draftId')
            sendJson(res, 200, { ok: true, result: detectAiTells(markdown) })
            return
          }

          if (path === ROUTE + '/api/review' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            if (body.action === 'submit') {
              const review = submitReview(store, body.kind, body.refId, body.note || '')
              await store.saveNow()
              sendJson(res, 200, { ok: true, review, state: statePayload() })
              return
            }
            if (body.action === 'decide') {
              const review = store.decideReview(body.id, body.decision, body.note || '')
              await store.saveNow()
              sendJson(res, 200, { ok: true, review, state: statePayload() })
              return
            }
            if (body.action === 'view') {
              const review = store.reviewById(body.id)
              if (!review) throw new Error('审查项不存在')
              sendJson(res, 200, { ok: true, review: reviewView(store, review) })
              return
            }
            throw new Error('未知 review 操作：' + String(body.action))
          }

          sendJson(res, 404, { ok: false, error: 'not found: ' + path })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: String((error && error.message) || error) })
        }
      },
    })
    return () => {
      try {
        dispose()
      } catch {
        /* already disposed */
      }
    }
  }, 'medtech-radar: api route')

  if (config.autoCollect) {
    ctx.effect(() => {
      const timer = setInterval(() => {
        collect({ force: false }).catch(() => {})
      }, Math.max(5, config.intervalMinutes || 60) * 60000)
      if (timer && typeof timer.unref === 'function') timer.unref()
      const kickoff = setTimeout(() => {
        if (!store.state.meta.lastCollect || store.state.items.length === 0) {
          collect({ force: false }).catch(() => {})
        }
      }, Math.max(2000, config.initialCollectDelayMs || 15000))
      if (kickoff && typeof kickoff.unref === 'function') kickoff.unref()
      return () => {
        clearInterval(timer)
        clearTimeout(kickoff)
      }
    }, 'medtech-radar: auto collect')
  }

  ctx.effect(() => () => store.dispose(), 'medtech-radar: data')

  try {
    if (ctx.logger && typeof ctx.logger.info === 'function') {
      ctx.logger.info('dsh-medtech-radar: 面板已加载，数据目录 ' + resolveDataDir(config))
    }
  } catch {
    /* logger 不可用时静默 */
  }
}

function currentTopicStatus(store, topic) {
  const hasDraft = store.state.drafts.some((draft) => draft.topicId === topic.id)
  if (hasDraft) topic.status = 'writing'
}
