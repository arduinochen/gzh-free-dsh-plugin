/**
 * Host half of `@local/dsh-medtech-radar` — 医疗 × AI × 科技公众号推文助手.
 *
 * 五件事：信源采集 → 事件聚合 → 选题评分 → 深度调研 → 草稿生成。
 * 数据落在 `$DSH_HOME/gzh-radar/radar.json`，浏览器半部通过 `/medtech-radar/api`
 * 读写；采集与评分全部在 Host 侧完成，面板只负责展示与编辑。
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setDefaultResultOrder } from 'node:dns'

/*
 * 2026-12-01 实测：本机 IPv6 不通（AAAA 记录在，但连不上），Node 默认优先 IPv6，
 * 取图与采集里的 fetch 会先把超时等满再报 "fetch failed"。
 * 改成优先 IPv4；只有 AAAA 的主机仍会回退，不影响正常解析。
 */
try {
  setDefaultResultOrder('ipv4first')
} catch {
  /* 旧版 Node 没有这个 API，忽略 */
}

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
  subagentProvider: '',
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
      subagentProvider: Schema.string().default(''),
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

  /* ---------- 「写这篇」→ 派子 Agent ---------- */

  const commissions = new Map()

  /*
   * agents / subagents 都是可选服务：用 ctx.inject 捕获，拿不到也不影响插件其余功能。
   * 委托链路（本版 DSH 0.2.2 已核对）：
   *   ctx.subagents.startActivation({ provider, label, prompt:ContentBlock[], parent, signal, delivery })
   *   → { childId, name, messageId, result, dispose }
   * 其中 parent 必须是活的 Agent，取自 ctx.agents.get(sessionId)。
   */
  let agentRuntime = null
  let subagentRuntime = null
  try {
    ctx.inject(['agents', 'subagents'], (scopedCtx) => {
      agentRuntime = scopedCtx.agents || agentRuntime
      subagentRuntime = scopedCtx.subagents || subagentRuntime
      return () => {
        agentRuntime = null
        subagentRuntime = null
      }
    })
  } catch {
    /* 服务不存在时保持 null；委托接口会给出可读错误 */
  }
  try {
    if (!agentRuntime && typeof ctx.get === 'function') agentRuntime = ctx.get('agents') || null
    if (!subagentRuntime && typeof ctx.get === 'function') subagentRuntime = ctx.get('subagents') || null
  } catch {
    /* ignore */
  }

  /* 服务没有公开「列出 provider」的方法，只能按名字探测；Config.subagentProvider 可显式指定 */
  const SUBAGENT_PROVIDERS = ['spawn', 'fork', 'dsh-sdk', 'acp', 'codex', 'claude-code']

  const resolveSubagents = () => {
    let runtime = subagentRuntime
    if (!runtime && typeof ctx.get === 'function') {
      try {
        runtime = ctx.get('subagents')
      } catch {
        runtime = null
      }
    }
    return runtime && typeof runtime.startActivation === 'function' ? runtime : null
  }

  const resolveAgents = () => {
    let registry = agentRuntime
    if (!registry && typeof ctx.get === 'function') {
      try {
        registry = ctx.get('agents')
      } catch {
        registry = null
      }
    }
    return registry && typeof registry.get === 'function' ? registry : null
  }

  const pickSubagentProvider = (runtime) => {
    const configured = String(config.subagentProvider || '').trim()
    if (configured) {
      const found = typeof runtime.getProvider === 'function' ? runtime.getProvider(configured) : undefined
      if (!found) throw new Error('配置的 subagent provider「' + configured + '」没有注册')
      return configured
    }
    for (const candidate of SUBAGENT_PROVIDERS) {
      if (typeof runtime.getProvider === 'function' && runtime.getProvider(candidate)) return candidate
    }
    const map = runtime.providers
    if (map && typeof map.keys === 'function') {
      const first = [...map.keys()][0]
      if (first) return first
    }
    throw new Error('没有已注册的子 Agent provider（可在插件配置 subagentProvider 指定）')
  }

  /* 委托开始后才出现的草稿，就是这次写作的产物 */
  const freshDraftOf = (record) => {
    if (!Array.isArray(record.baseline)) return undefined
    return store.state.drafts.find(
      (row) => row.topicId === record.topicId && !record.baseline.includes(row.id),
    )
  }

  /* 草稿一落地就算写成，即使子 Agent 还在收尾 */
  const settleCommission = (record) => {
    const fresh = freshDraftOf(record)
    if (!fresh) return false
    if (record.status !== 'done') {
      record.status = 'done'
      record.draftId = fresh.id
      record.note = '草稿：' + fresh.title
    }
    return true
  }

  /* AbortController 不能进 JSON，对外只给可序列化字段 */
  const publicCommission = (record) => {
    const { controller: _controller, ...rest } = record
    return rest
  }

  const trackCommission = (record, activation) => {
    Promise.resolve(activation.result)
      .then((result) => {
        const stop = String((result && result.stopReason) || 'unknown')
        const text = Array.isArray(result && result.output)
          ? result.output
              .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
              .map((block) => block.text)
              .join('\n')
              .trim()
          : ''
        if (record.status === 'running') {
          if (text) record.note = text.slice(0, 500)
          if (stop === 'completed') {
            record.status = 'done'
            if (!text) record.note = '子 Agent 已结束，但没有创建草稿'
          } else {
            record.status = 'failed'
            record.error = String((result && result.diagnostic) || ('子 Agent 结束原因：' + stop))
          }
        }
        settleCommission(record)
      })
      .catch((error) => {
        if (record.status !== 'running') return
        record.status = 'failed'
        record.error = String((error && error.message) || error)
      })
      .then(() => activation.dispose())
      .catch(() => {
        /* 释放失败不影响已记录的结果 */
      })
  }

  const buildCommissionPrompt = ({ item, topic, column }) => {
    const lines = [
      '用 medtech-columns 技能写这篇文章。',
      '',
      '素材标题：' + (item.titleCn || item.title),
      '原文链接：' + (item.url || '（无）'),
      '素材 id：' + item.id,
      '选题 id：' + topic.id,
      '来源：' + (item.sourceName || '未知') + ' · 发布：' + (item.publishedAt || '未知'),
      '',
      '面板选中的是「' + column.name + '」（插件里的素材类别 id=' + column.id + '）。',
      '它**不是** medtech-columns 里的 10 个编辑栏目之一。你必须先读一遍那 10 个栏目的',
      '素材来源/骨架/篇幅/主题，自己判断这篇最该走哪个栏目，并在交付里写明选了哪个栏目、',
      '用了它的哪套骨架、主题 id、目标篇幅。栏目选错，后面的骨架和读者价值标准会全错。',
      '',
      '要求：',
      '1. 先加载 medtech-columns 与 medtech-radar 两个技能，按选中栏目的骨架与写作规范写；',
      '2. 用 medtech_create_research 抓取证据（已有调研包就直接复用），核对覆盖范围、数据与局限；',
      '3. 只写调研包支持的事实；缺证据不要编数字、不要编来源；',
      '4. 【待补】只能留在内部：正文（包括「局限/还差什么」章节）不许出现【待补】、资料覆盖范围、',
      '   核实过程这类内部批注；证据缺口写进交付的「编辑待办」清单，正文用自然语言表达边界',
      '   （「目前能确认的是……，更远的还不清楚」）；',
      '5. 可读性按硬要求做：术语首次出现给一句人话解释；每段不超过 5 行；每个关键数字后面',
      '   跟一句「这意味着什么」；加粗只用于真正需要跳读的少数几处（不超过 4 处），不要逐段高亮；',
      '   结尾给读者一句能带走的话，不写总结陈词；',
      '6. 配图：先 medtech_fetch_images；取不到就用 medtech_attach_images 给已核实能打开的地址，',
      '   兜底图必须在图注里写明「示意图，与本文研究无直接关系」；都没有就不配图，把',
      '   「配图待补：<画什么>」写进编辑待办；',
      '7. 写完后保存为草稿：优先 medtech_generate_draft（topicId=' + topic.id + '，column=' + column.id + '），',
      '   再按需 medtech_save_draft 修改；保存后调 medtech_humanize_check 复核；',
      '8. 不要发布，不要替人做审查决定；',
      '9. 最后按 medtech-columns 的交付模板回报：栏目 / 产物 / 审查 / 待办 / 表达检查 / token 消耗。',
    ]
    return lines.join('\n')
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

          if (path === ROUTE + '/api/commission' && method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const item = store.state.items.find((row) => row.id === body.itemId)
            if (!item) throw new Error('素材不存在')
            const sessionId = String(body.sessionId || '')
            const column = COLUMNS.find((row) => row.id === body.column) || COLUMNS[0]

            let topic = store.topicByItem(item.id)
            if (!topic) {
              topic = store.addTopic({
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
              await store.saveNow()
            }

            const baseline = store.state.drafts.filter((row) => row.topicId === topic.id).map((row) => row.id)
            const prompt = buildCommissionPrompt({ item, topic, column })

            /*
             * 接缝：ctx.subagents.startActivation（DSH 0.2.2-rc.5 已核对本机源码）。
             * delivery: 'caller' —— 只把结果交回本插件，绝不往当前会话/回合里注入消息，
             * 因此不会打扰正在跑的对话，也不会触发会话格式校验。
             */
            const runtime = resolveSubagents()
            if (!runtime) throw new Error('当前环境没有 subagents 服务，无法派子 Agent')
            const registry = resolveAgents()
            if (!registry) throw new Error('当前环境没有 agents 注册表，无法解析父 Agent')
            const parent = sessionId ? registry.get(sessionId) : undefined
            if (!parent) throw new Error('拿不到面板所属的会话（sessionId=' + (sessionId || '空') + '），无法委托')
            const provider = pickSubagentProvider(runtime)

            const controller = new AbortController()
            const activation = await runtime.startActivation({
              provider,
              label: '写作：' + column.name,
              prompt: [{ type: 'text', text: prompt }],
              parent,
              signal: controller.signal,
              delivery: 'caller',
            })

            const commissionId = 'cm-' + Date.now().toString(36)
            const record = {
              id: commissionId,
              status: 'running',
              mode: 'subagent',
              itemId: item.id,
              topicId: topic.id,
              column: column.id,
              draftId: '',
              error: '',
              note: '',
              baseline,
              provider,
              childId: String(activation.childId || ''),
              childName: String(activation.name || ''),
              startedAt: new Date().toISOString(),
              controller,
            }
            commissions.set(commissionId, record)
            trackCommission(record, activation)
            sendJson(res, 200, {
              ok: true,
              commission: { ...publicCommission(record), prompt },
              state: statePayload(),
            })
            return
          }

          /* 派发失败时给人复制的兜底文本：与真正发出去的是同一个函数生成，不会漂移 */
          if (path === ROUTE + '/api/commission/prompt' && method === 'GET') {
            const asked = new URL(rawUrl, 'http://localhost').searchParams
            const item = store.state.items.find((row) => row.id === asked.get('itemId'))
            if (!item) throw new Error('素材不存在')
            const column = COLUMNS.find((row) => row.id === asked.get('column')) || COLUMNS[0]
            const topic = store.topicByItem(item.id) || { id: '（写作时自动创建）' }
            sendJson(res, 200, { ok: true, prompt: buildCommissionPrompt({ item, topic, column }) })
            return
          }

          if (path === ROUTE + '/api/commission' && method === 'GET') {
            const asked = new URL(rawUrl, 'http://localhost').searchParams.get('id') || ''
            const record = commissions.get(asked)
            if (!record) throw new Error('委托不存在或已过期')
            const fresh = settleCommission(record)
            if (fresh && record.status === 'done' && record.error) record.error = ''
            sendJson(res, 200, { ok: true, commission: publicCommission(record), state: statePayload() })
            return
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
