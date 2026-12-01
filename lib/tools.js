/**
 * 暴露给 Agent 的工具面：把工作台的主要 UI 操作都变成可调用工具。
 *
 * 设计约束（和 SKILL.md 一起生效）：
 *   - 读工具随便用；
 *   - 写工具都能用，但「通过 / 退回审查」没有工具 —— 只有人能点；
 *   - 草稿要发布，必须存在一条人审查通过、且晚于草稿最后修改时间的记录。
 */
import { CATEGORIES } from './collect.js'
import { scoreAll, promoteTopics, keywordHeat, funnel } from './score.js'
import { buildResearch as buildResearchReport } from './research.js'
import { buildDraft, COLUMNS } from './draft.js'
import { submitReview, reviewView } from './review.js'
import { detectAiTells } from './humanize.js'
import { fetchImagesForItems, resolveItemImage, insertImageBlock, countImages, cleanImageUrl, inspectImageUrl } from './images.js'

const OUTPUT = { type: 'object', additionalProperties: true }

/**
 * 工具返回值的 JSON 安全化。宿主会对工具输出做无损 JSON 校验，
 * 只要带一个 undefined / NaN / Date，整次调用就变成 INVALID_TOOL_OUTPUT
 * （历史上 medtech_list_sources 就是这么挂的：部分信源没有 query / note 字段）。
 */
export function jsonSafe(value) {
  if (value === null) return null
  const type = typeof value
  if (type === 'string' || type === 'boolean') return value
  if (type === 'number') return Number.isFinite(value) ? value : null
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) {
    return value.map((row) => jsonSafe(row)).filter((row) => row !== undefined)
  }
  if (type === 'object') {
    const out = {}
    for (const [key, row] of Object.entries(value)) {
      const clean = jsonSafe(row)
      if (clean !== undefined) out[key] = clean
    }
    return out
  }
  return undefined
}

const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]

const STR = (description) => ({ type: 'string', description })
const NUM = (description) => ({ type: 'number', description })
const BOOL = (description) => ({ type: 'boolean', description })

function itemBrief(item) {
  return {
    id: item.id,
    title: item.title,
    titleCn: item.titleCn || '',
    score: item.score,
    category: item.category,
    source: item.sourceName,
    publishedAt: item.publishedAt,
    collectedAt: item.collectedAt,
    tags: item.tags,
    url: item.url,
    status: item.state,
  }
}

function readUsage(events, fromIndex) {
  const totals = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  }
  let messages = 0
  for (let i = fromIndex; i < events.length; i += 1) {
    const event = events[i]
    if (!event || event.type !== 'assistant/message') continue
    const data = event.data || event
    let usage = data.usage
    if (!usage && Array.isArray(data.stream)) {
      for (let j = data.stream.length - 1; j >= 0; j -= 1) {
        const chunk = data.stream[j]
        if (chunk && chunk.usage) {
          usage = chunk.usage
          break
        }
      }
    }
    if (!usage) continue
    messages += 1
    totals.inputTokens += Number(usage.inputTokens || 0)
    totals.outputTokens += Number(usage.outputTokens || 0)
    totals.cacheReadTokens += Number(usage.cacheReadTokens || 0)
    totals.cacheWriteTokens += Number(usage.cacheWriteTokens || 0)
    totals.reasoningTokens += Number(usage.reasoningTokens || 0)
  }
  totals.totalTokens = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens + totals.outputTokens
  return Object.assign(totals, { messages })
}

export function registerTools(ctx, deps) {
  if (!ctx.tools || typeof ctx.tools.register !== 'function') return { defs: [], dispose: () => {}, promote: () => 0 }
  const { store, config, collect, save, ready, translator } = deps

  const tool = (name, description, parameters, execute) => ({
    name,
    description,
    parameters,
    output: { schema: OUTPUT, render },
    async execute(args, exec) {
      if (typeof ready === 'function') await ready()
      const result = await execute(args || {}, exec)
      return jsonSafe(result)
    },
  })

  const defs = [
    tool(
      'medtech_overview',
      'MedTech Radar 工作台总览（只读）：素材/选题/草稿/审查数量、采集漏斗、信源健康度、上次采集摘要。开工前先调它了解现状。',
      { type: 'object', properties: {}, additionalProperties: false },
      async () => {
        const stats = store.stats()
        const health = { ok: 0, empty: 0, error: 0, idle: 0 }
        for (const source of store.state.sources) {
          if (!source.enabled) continue
          health[source.lastStatus] = (health[source.lastStatus] || 0) + 1
        }
        return {
          stats,
          funnel: funnel(store),
          lastCollect: store.state.meta.lastCollect,
          lastCollectSummary: store.state.meta.lastCollectSummary,
          sourceHealth: health,
          sourceErrors: store.state.sources
            .filter((source) => source.lastStatus === 'error')
            .map((source) => ({ name: source.name, error: source.lastError })),
          topTopics: store.state.topics
            .slice()
            .sort((a, b) => b.score - a.score)
            .slice(0, 5)
            .map((topic) => ({ id: topic.id, title: topic.title, score: topic.score, status: topic.status })),
          pendingReviews: store.state.reviews.filter((review) => review.status === 'pending').length,
        }
      },
    ),

    tool(
      'medtech_collect',
      '立即跑一轮信源采集（RSS/API/网页监控），采集后自动评分并把高分素材放进选题池。force=true 时忽略间隔限制。返回新增条数与失败信源。',
      {
        type: 'object',
        properties: {
          force: BOOL('忽略信源间隔，立刻全部重采；默认 true'),
          sourceId: STR('只采某一条信源（用于测试单个信源）'),
        },
        additionalProperties: false,
      },
      async (args) => {
        const summary = await collect({ force: args.force !== false, sourceId: args.sourceId })
        return {
          added: summary.added,
          sources: summary.sources,
          errors: summary.errors,
          durationMs: summary.durationMs,
          details: summary.details.filter((row) => !row.ok || row.added > 0),
          stats: store.stats(),
        }
      },
    ),

    tool(
      'medtech_fetch_images',
      '给素材找配图：三级链路——①原文页 og:image / twitter:image；②Openverse 按授权过滤（cc0/pdm/by）；③Wikimedia Commons（做检索词与标题的相关性过滤）。每个候选地址都会先验证能真实打开（2xx 且 content-type 为 image/*），死链不返回。取到的图缓存到素材上，生成草稿会自动插入；取不到就如实标 no_image 并给建议检索词。',
      {
        type: 'object',
        properties: {
          itemIds: { type: 'array', items: { type: 'string' }, description: '素材 id 列表（最多 8 条）' },
          timeoutMs: NUM('单页超时，默认 15000'),
        },
        required: ['itemIds'],
        additionalProperties: false,
      },
      async (args) => {
        const ids = Array.isArray(args.itemIds) ? args.itemIds.slice(0, 8) : []
        if (!ids.length) throw new Error('itemIds 不能为空')
        const items = ids.map((id) => store.state.items.find((row) => row.id === id)).filter(Boolean)
        if (!items.length) throw new Error('没有找到对应素材')
        const results = await fetchImagesForItems(items, Math.min(Number(args.timeoutMs) || 15000, 30000))
        for (const row of results) {
          const item = store.state.items.find((entry) => entry.id === row.itemId)
          if (item && row.image) {
            item.imageMeta = {
              image: row.image,
              provider: row.provider,
              credit: row.credit,
              license: row.license,
              pageUrl: row.pageUrl,
              status: row.status,
            }
          }
        }
        await save()
        return {
          found: results.filter((row) => row.image).length,
          total: results.length,
          results: results.map((row) => ({
            itemId: row.itemId,
            title: row.title,
            image: row.image,
            status: row.status,
            provider: row.provider,
            credit: row.credit,
            license: row.license,
            pageUrl: row.pageUrl,
            suggestedQueries: row.suggestedQueries,
            trail: row.trail,
            error: row.error,
            url: row.url,
          })),
          hint: 'image 为空的不要编造地址；suggestedQueries 可拿去人工检索。取到的图已缓存到素材，下次生成草稿会自动插入。',
        }
      },
    ),

    tool(
      'medtech_translate',
      '把英文素材的标题与摘要翻成中文（调用插件配置的模型），结果缓存到素材的 titleCn / summaryCn，供人工审查时快速判断。翻译失败会返回 ok:false，不会阻塞其他流程。',
      {
        type: 'object',
        properties: {
          itemIds: { type: 'array', items: { type: 'string' }, description: '素材 id 列表（最多 10 条）' },
        },
        required: ['itemIds'],
        additionalProperties: false,
      },
      async (args) => {
        if (!translator || !translator.enabled) throw new Error('翻译未启用（配置 translate: false）')
        const ids = Array.isArray(args.itemIds) ? args.itemIds.slice(0, 10) : []
        if (!ids.length) throw new Error('itemIds 不能为空')
        const rows = []
        for (const id of ids) {
          const item = store.state.items.find((row) => row.id === id)
          if (!item) {
            rows.push({ itemId: id, ok: false, error: '素材不存在' })
            continue
          }
          if (item.titleCn) {
            rows.push({ itemId: item.id, ok: true, cached: true, title: item.title, titleCn: item.titleCn, summaryCn: item.summaryCn || '' })
            continue
          }
          const zh = await translator.translate([item.title, String(item.summary || '').slice(0, 700)])
          if (!zh || !zh[0]) {
            rows.push({ itemId: item.id, ok: false, error: '翻译失败（模型或配置不可用）' })
            continue
          }
          item.titleCn = zh[0]
          item.summaryCn = zh[1] || ''
          rows.push({ itemId: item.id, ok: true, cached: false, title: item.title, titleCn: item.titleCn, summaryCn: item.summaryCn })
        }
        await save()
        return { ok: rows.some((row) => row.ok), items: rows }
      },
    ),

    tool(
      'medtech_humanize_check',
      '中文「AI 味」自检：按 Humanizer-zh 的 31 条模式给稿子打分并列出命中项（假对比、起跑式铺垫、意义拔高、AI 高频词、破折号、套话收尾等）。传 markdown 或 draftId 二选一。只做检查，不改稿；命中是线索不是判决，改不改由人看上下文决定。',
      {
        type: 'object',
        properties: {
          markdown: STR('待检查的 Markdown 文本'),
          draftId: STR('草稿 id（与 markdown 二选一）'),
          limit: NUM('最多返回多少条命中，默认 10'),
        },
        additionalProperties: false,
      },
      async (args) => {
        let markdown = typeof args.markdown === 'string' ? args.markdown : ''
        if (!markdown && args.draftId) {
          const draft = store.state.drafts.find((row) => row.id === args.draftId)
          if (!draft) throw new Error('草稿不存在：' + args.draftId)
          markdown = draft.markdown
        }
        if (!markdown) throw new Error('请提供 markdown 或 draftId')
        const result = detectAiTells(markdown)
        const limit = Math.min(Number(args.limit) || 10, 20)
        return {
          score: result.score,
          level: result.level,
          total: result.total,
          chars: result.chars,
          density: result.density,
          summary: result.summary,
          hits: result.hits.slice(0, limit).map((hit) => ({
            id: hit.id,
            label: hit.label,
            count: hit.count,
            quote: hit.quote,
            advice: hit.advice,
          })),
          next: result.score >= 85 ? '分数仅作表达规则参考，不代表事实准确或可发布；结合上下文处理命中项，并核对来源、数字口径、推断边界与待办事项。' : '按命中项改写后重跑本检查，再送审（目标 ≥ 85 分）',
        }
      },
    ),

    tool(
      'medtech_token_usage',
      '统计本次会话（或本轮）的 token 消耗：输入、输出、缓存读/写、推理、合计，以及模型调用次数。每次按栏目跑完内容后调用它，把数字如实汇报给用户。scope=turn 只统计最近一条用户消息之后的消耗；scope=session 统计整个会话。',
      {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['turn', 'session'], description: '默认 turn' },
        },
        additionalProperties: false,
      },
      async (args, exec) => {
        const scope = args.scope === 'session' ? 'session' : 'turn'
        const agent = exec && exec.agent
        const session = agent && agent.session
        if (!session || typeof session.snapshotEvents !== 'function') {
          return { scope, error: '当前环境拿不到会话日志，无法统计 token', inputTokens: 0, outputTokens: 0, totalTokens: 0, messages: 0 }
        }
        const events = session.snapshotEvents()
        let fromIndex = 0
        if (scope === 'turn') {
          // 只认「真人输入」的 user/message；插件注入的上下文与技能目录提醒也会
          // 走 user 角色，但它们不该重置统计窗口。
          let human = -1
          let anyUser = -1
          for (let i = events.length - 1; i >= 0; i -= 1) {
            const event = events[i]
            if (!event || event.type !== 'user/message') continue
            const data = event.data || event
            const source = data.source || {}
            if (anyUser < 0) anyUser = i
            if (source.kind === 'user') {
              human = i
              break
            }
          }
          fromIndex = human >= 0 ? human : anyUser >= 0 ? anyUser : 0
        }
        const usage = readUsage(events, fromIndex)
        return Object.assign({ scope, windowEvents: events.length - fromIndex }, usage, usage.messages === 0 ? { note: '本窗口内没有带 usage 的模型调用（适配器未上报）' } : {})
      },
    ),

    tool(
      'medtech_list_sources',
      '列出信源（只读）：id、名称、栏目、采集方式、启用状态、上次运行状态与错误、间隔。用它决定要不要测试/启停某个源。',
      {
        type: 'object',
        properties: { enabledOnly: BOOL('只看已启用信源') },
        additionalProperties: false,
      },
      async (args) => ({
        sources: store.state.sources
          .filter((source) => (args.enabledOnly ? source.enabled : true))
          .map((source) => ({
            id: source.id,
            name: source.name,
            category: source.category,
            kind: source.kind,
            enabled: source.enabled,
            intervalMin: source.intervalMin,
            lastRun: source.lastRun || '',
            lastStatus: source.lastStatus || '',
            lastCount: Number(source.lastCount) || 0,
            lastError: source.lastError || '',
            url: source.url || '',
            query: source.query || '',
            note: source.note || '',
          })),
        categories: CATEGORIES,
      }),
    ),

    tool(
      'medtech_add_source',
      '新增一条信源（RSS/Atom/论文 API/网页监控等）。kind 取 rss|atom|pubmed|europepmc|biorxiv|arxiv|hackernews|github|web|clinicaltrials|openfda；论文类信源用 query 指定检索词。添加后建议立刻用 medtech_test_source 验证。',
      {
        type: 'object',
        properties: {
          name: STR('信源名称'),
          url: STR('RSS/Atom 地址或 API 端点'),
          kind: STR('采集类型，默认 rss'),
          category: STR('栏目 id：medical-ai|medtech|research|device|business|opensource'),
          query: STR('检索词（pubmed/europepmc/arxiv/github/hackernews/clinicaltrials/openfda 用）'),
          intervalMin: NUM('采集间隔分钟，默认 120'),
        },
        required: ['name', 'url'],
        additionalProperties: false,
      },
      async (args) => {
        if (!args.name || !args.url) throw new Error('name 与 url 必填')
        const source = {
          id: 'src-custom-' + Date.now().toString(36),
          name: String(args.name),
          url: String(args.url),
          kind: args.kind || 'rss',
          category: args.category || 'research',
          query: args.query || '',
          intervalMin: Number(args.intervalMin) || 120,
          enabled: true,
          lastRun: null,
          lastStatus: 'idle',
          lastCount: 0,
          lastError: '',
          lastHash: '',
          note: 'agent 添加',
        }
        store.state.sources.push(source)
        await save()
        return { source }
      },
    ),

    tool(
      'medtech_set_source_enabled',
      '启用或停用一条信源。停用后不再参与定时采集。',
      {
        type: 'object',
        properties: { id: STR('信源 id'), enabled: BOOL('true 启用，false 停用') },
        required: ['id', 'enabled'],
        additionalProperties: false,
      },
      async (args) => {
        const source = store.state.sources.find((row) => row.id === args.id)
        if (!source) throw new Error('信源不存在：' + args.id)
        source.enabled = Boolean(args.enabled)
        await save()
        return { source: { id: source.id, name: source.name, enabled: source.enabled } }
      },
    ),

    tool(
      'medtech_update_source',
      '修改一条信源的地址/检索词/间隔/名称/栏目。信源 URL 漂移时（例如期刊 RSS 换了域名）用它原地修正，避免重复添加。',
      {
        type: 'object',
        properties: {
          id: STR('信源 id'),
          url: STR('新的地址'),
          query: STR('新的检索词'),
          intervalMin: NUM('新的采集间隔分钟'),
          name: STR('新名称'),
          category: STR('新栏目 id'),
          kind: STR('新采集类型：rss|atom|pubmed|europepmc|biorxiv|arxiv|crossref|hackernews|github|web|clinicaltrials|openfda'),
        },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const source = store.state.sources.find((row) => row.id === args.id)
        if (!source) throw new Error('信源不存在：' + args.id)
        for (const key of ['url', 'query', 'name', 'category', 'kind']) {
          if (typeof args[key] === 'string') source[key] = args[key]
        }
        if (typeof args.intervalMin === 'number') source.intervalMin = Math.max(1, args.intervalMin)
        source.lastStatus = 'idle'
        source.lastError = ''
        await save()
        return {
          source: {
            id: source.id,
            name: source.name,
            url: source.url,
            query: source.query || '',
            intervalMin: Number(source.intervalMin) || 0,
            category: source.category,
            kind: source.kind,
            enabled: Boolean(source.enabled),
          },
        }
      },
    ),

    tool(
      'medtech_test_source',
      '立刻测试一条信源：采集一次并返回新增条数 / 错误原因。用于验证新增信源是否可用。',
      {
        type: 'object',
        properties: { id: STR('信源 id') },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const summary = await collect({ sourceId: args.id })
        const detail = (summary.details || [])[0]
        return {
          ok: Boolean(detail && detail.ok),
          added: detail ? Number(detail.added) || 0 : 0,
          error: String((detail && detail.error) || ''),
          summary: summary.details,
        }
      },
    ),

    tool(
      'medtech_remove_source',
      '删除一条信源（不影响已采集的历史素材）。',
      {
        type: 'object',
        properties: { id: STR('信源 id') },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const index = store.state.sources.findIndex((row) => row.id === args.id)
        if (index < 0) throw new Error('信源不存在：' + args.id)
        const [removed] = store.state.sources.splice(index, 1)
        await save()
        return { removed: { id: removed.id, name: removed.name } }
      },
    ),

    tool(
      'medtech_list_items',
      '列出采集到的素材（只读），可按栏目/关键词/最低分/状态过滤。默认按评分降序，返回 20 条。选题前先看这里。',
      {
        type: 'object',
        properties: {
          category: STR('栏目 id'),
          query: STR('标题/摘要关键词'),
          minScore: NUM('最低综合分'),
          status: STR('new|topic|dropped'),
          limit: NUM('返回条数，默认 20，最大 100'),
          offset: NUM('偏移，用于翻页'),
        },
        additionalProperties: false,
      },
      async (args) => {
        const keyword = String(args.query || '').toLowerCase()
        const rows = store.state.items
          .filter((item) => {
            if (args.category && item.category !== args.category) return false
            if (args.status && item.state !== args.status) return false
            if (typeof args.minScore === 'number' && item.score < args.minScore) return false
            if (keyword && !(item.title + ' ' + (item.summary || '')).toLowerCase().includes(keyword)) return false
            return true
          })
          .sort((a, b) => b.score - a.score)
        const offset = Number(args.offset) || 0
        const limit = Math.min(Number(args.limit) || 20, 100)
        return {
          total: rows.length,
          offset,
          limit,
          items: rows.slice(offset, offset + limit).map(itemBrief),
        }
      },
    ),

    tool(
      'medtech_get_item',
      '读取一条素材的完整内容（标题、摘要、标签、评分拆解、来源、链接、所属事件）。',
      {
        type: 'object',
        properties: { id: STR('素材 id') },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const item = store.state.items.find((row) => row.id === args.id)
        if (!item) throw new Error('素材不存在：' + args.id)
        return Object.assign({}, item, { summary: String(item.summary || '').slice(0, 3000) })
      },
    ),

    tool(
      'medtech_keyword_heat',
      '热点雷达（只读）：近窗口内出现频次最高的技术名词，用于发现新主题、扩展关键词库。',
      {
        type: 'object',
        properties: { limit: NUM('返回条数，默认 30') },
        additionalProperties: false,
      },
      async (args) => ({ keywords: keywordHeat(store, Math.min(Number(args.limit) || 30, 100)) }),
    ),

    tool(
      'medtech_list_events',
      '事件聚合列表（只读）：同一项成果被多少条素材覆盖。曝光度高的事件在「内容差异化」上会被压分。',
      {
        type: 'object',
        properties: { limit: NUM('返回条数，默认 20') },
        additionalProperties: false,
      },
      async (args) => ({
        events: store.state.events.slice(0, Math.min(Number(args.limit) || 20, 60)).map((event) => ({
          id: event.id,
          title: event.title,
          count: event.count,
          keywords: event.keywords,
          lastSeen: event.lastSeen,
        })),
      }),
    ),

    tool(
      'medtech_list_topics',
      '列出选题池（只读）。status 可为 candidate|selected|writing|dropped。评分与六维拆解都在里面。',
      {
        type: 'object',
        properties: { status: STR('选题状态'), limit: NUM('默认 30') },
        additionalProperties: false,
      },
      async (args) => ({
        topics: store.state.topics
          .filter((topic) => (args.status ? topic.status === args.status : true))
          .slice(0, Math.min(Number(args.limit) || 30, 100))
          .map((topic) => ({
            id: topic.id,
            title: topic.title,
            score: topic.score,
            status: topic.status,
            category: topic.category,
            source: topic.source,
            breakdown: topic.breakdown,
            note: topic.note,
            review: (store.latestReview('topic', topic.id) || {}).status || null,
          })),
      }),
    ),

    tool(
      'medtech_get_topic',
      '读取一条选题的完整信息（评分、拆解、来源、关联素材、审查状态）。',
      {
        type: 'object',
        properties: { id: STR('选题 id') },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const topic = store.state.topics.find((row) => row.id === args.id)
        if (!topic) throw new Error('选题不存在：' + args.id)
        const item = store.state.items.find((row) => row.id === topic.itemId)
        const review = store.latestReview('topic', topic.id)
        return { topic, item: item ? itemBrief(item) : null, review: review ? { id: review.id, status: review.status } : null }
      },
    ),

    tool(
      'medtech_topic_action',
      '对选题执行动作：select=选中（会创建一条待人工审查的「选题审查」），drop=丢弃，restore=恢复候选。注意：select 之后仍需要人在面板「审查」里通过，Agent 不拥有决定权。',
      {
        type: 'object',
        properties: { id: STR('选题 id'), action: { type: 'string', enum: ['select', 'drop', 'restore'], description: '动作' } },
        required: ['id', 'action'],
        additionalProperties: false,
      },
      async (args) => {
        const topic = store.state.topics.find((row) => row.id === args.id)
        if (!topic) throw new Error('选题不存在：' + args.id)
        if (args.action === 'select') {
          topic.status = 'selected'
          const item = store.state.items.find((row) => row.id === topic.itemId)
          if (item) {
            item.state = 'topic'
            if (!item.titleCn && translator && translator.enabled) {
              const zh = await translator.translate([item.title, String(item.summary || '').slice(0, 700)])
              if (zh && zh[0]) {
                item.titleCn = zh[0]
                item.summaryCn = zh[1] || ''
                topic.titleCn = zh[0]
              }
            }
          }
        } else if (args.action === 'drop') {
          topic.status = 'dropped'
        } else if (args.action === 'restore') {
          topic.status = 'candidate'
        } else {
          throw new Error('action 只能是 select / drop / restore')
        }
        const review = args.action === 'select' ? submitReview(store, 'topic', topic.id, 'agent 选中，待人工确认') : null
        await save()
        return { topic: { id: topic.id, status: topic.status }, review: review ? { id: review.id, status: review.status, hint: '请让用户在面板「审查」里通过后再继续' } : null }
      },
    ),

    tool(
      'medtech_set_weights',
      '调整六维评分权重并立即重算所有素材与选题。权重是相对值，总和不必为 100。',
      {
        type: 'object',
        properties: {
          reach: NUM('传播潜力'),
          innovation: NUM('创新程度'),
          credibility: NUM('信息可信度'),
          freshness: NUM('时效性'),
          fit: NUM('账号契合度'),
          differentiation: NUM('内容差异化'),
        },
        additionalProperties: false,
      },
      async (args) => {
        const next = Object.assign({}, store.state.meta.weights)
        for (const key of ['reach', 'innovation', 'credibility', 'freshness', 'fit', 'differentiation']) {
          if (typeof args[key] === 'number') next[key] = Math.max(0, args[key])
        }
        store.state.meta.weights = next
        scoreAll(store)
        await save()
        return { weights: next }
      },
    ),

    tool(
      'medtech_create_research',
      '针对一条选题生成深度调研包：抓原文、抽关键结论/数据点/局限性、生成可复制提示词。按当前配置（reviewResearch=false，默认）不创建审查，生成后可直接写作；需要复核时把 reviewResearch 打开，或手动 medtech_submit_review。',
      {
        type: 'object',
        properties: { topicId: STR('选题 id') },
        required: ['topicId'],
        additionalProperties: false,
      },
      async (args) => {
        const topic = store.state.topics.find((row) => row.id === args.topicId)
        if (!topic) throw new Error('选题不存在：' + args.topicId)
        const report = await buildResearchReport(store, topic, config, translator)
        topic.status = 'writing'
        const review = config.reviewResearch ? submitReview(store, 'research', report.id, '调研包已生成，待人工核对证据') : null
        await save()
        return {
          report: {
            id: report.id,
            topicId: report.topicId,
            title: report.title,
            titleCn: report.titleCn || '',
            abstractCn: report.abstractCn || '',
            peerReviewed: report.peerReviewed,
            findings: report.findings,
            findingsCn: report.findingsCn || [],
            dataPoints: report.dataPoints,
            limitations: report.limitations,
            limitationsCn: report.limitationsCn || [],
            fetchError: report.fetchError,
            promptPack: report.promptPack,
          },
          review: review ? { id: review.id, status: review.status } : null,
          next: config.reviewResearch
            ? '把结论/数据/局限给用户看，请他在面板「审查」里确认后再生成初稿。'
            : '调研包已就绪（当前策略不需要调研审查），可以直接 medtech_generate_draft 出稿；缺证据的地方照旧写【待补】。',
        }
      },
    ),

    tool(
      'medtech_list_research',
      '列出已有调研包摘要（只读）。',
      { type: 'object', properties: {}, additionalProperties: false },
      async () => ({
        research: store.state.research.map((report) => ({
          id: report.id,
          topicId: report.topicId,
          title: report.title,
          peerReviewed: report.peerReviewed,
          findings: (report.findings || []).length,
          dataPoints: (report.dataPoints || []).length,
          limitations: (report.limitations || []).length,
          createdAt: report.createdAt,
        })),
      }),
    ),

    tool(
      'medtech_get_research',
      '读取一份调研包全文（含提示词）。按 id 或 topicId 查。',
      {
        type: 'object',
        properties: { id: STR('调研包 id'), topicId: STR('选题 id') },
        additionalProperties: false,
      },
      async (args) => {
        const report = store.state.research.find((row) => row.id === args.id || (args.topicId && row.topicId === args.topicId))
        if (!report) throw new Error('调研包不存在')
        const review = store.latestReview('research', report.id)
        return {
          report,
          review: review ? { id: review.id, status: review.status } : null,
          coverage: report.coverage || '',
          coverageNote: report.coverageNote || '历史资料包未记录抓取范围，引用前请核对原文。',
          evidence: report.evidence || [],
        }
      },
    ),

    tool(
      'medtech_generate_draft',
      '按选题生成中文骨架初稿（证据缺口写【待补】，交付前需清理为编辑待办）。column 取六个栏目 id；theme 取 moyu-green|red-white|graphite-minimal|zen-whitespace|moyu-ticket|olive-journal|daily-brief|infographic|business-brief。是否创建草稿审查由配置 reviewDraft 决定。',
      {
        type: 'object',
        properties: {
          topicId: STR('选题 id'),
          column: STR('栏目 id，默认沿用选题栏目'),
          theme: STR('排版主题，默认 moyu-green'),
        },
        required: ['topicId'],
        additionalProperties: false,
      },
      async (args) => {
        const topic = store.state.topics.find((row) => row.id === args.topicId)
        if (!topic) throw new Error('选题不存在：' + args.topicId)
        let report = store.state.research.filter((row) => row.topicId === topic.id).pop()
        let researchReview = null
        if (!report) {
          report = await buildResearchReport(store, topic, config, translator)
          researchReview = config.reviewResearch
            ? submitReview(store, 'research', report.id, '写作时补抓的调研包，待人工核对证据')
            : null
        }
        // 配图：优先用素材上缓存的图，没有就现场按三级链路找一次；失败不阻塞出稿。
        const item = store.state.items.find((row) => row.id === topic.itemId)
        let image = item && item.imageMeta ? item.imageMeta : null
        let imageNote = ''
        if (item && !image) {
          try {
            const resolved = await resolveItemImage(item, { timeout: 12000 })
            if (resolved.image) {
              image = {
                image: resolved.image,
                provider: resolved.provider,
                credit: resolved.credit,
                license: resolved.license,
                pageUrl: resolved.pageUrl,
                status: resolved.status,
              }
              item.imageMeta = image
              imageNote = '已自动取到配图（' + resolved.provider + '），正文已插入，发布前请核对授权与来源。'
            } else {
              imageNote = '未取到配图，正文留了【配图待补】+ 建议检索词：' + (resolved.suggestedQueries || []).join(' / ')
            }
          } catch (error) {
            imageNote = '取图失败：' + String((error && error.message) || error) + '；正文留【配图待补】'
          }
        }
        const draft = buildDraft(topic, report, {
          column: args.column || topic.category,
          theme: args.theme || 'moyu-green',
          image,
        })
        const saved = store.addDraft(draft)
        const review = config.reviewDraft ? submitReview(store, 'draft', saved.id, '初稿已生成，待人工审稿') : null
        await save()
        return {
          draft: { id: saved.id, title: saved.title, column: saved.column, theme: saved.theme, markdown: saved.markdown, status: saved.status },
          image: image ? { url: image.image, provider: image.provider, license: image.license, credit: image.credit, pageUrl: image.pageUrl } : null,
          imageNote,
          review: review ? { id: review.id, status: review.status } : null,
          researchReview: researchReview ? { id: researchReview.id, status: researchReview.status } : null,
          next: '把初稿要点和【待补】清单给用户看，请他在面板「审查」里审稿；通过前不要发布。',
        }
      },
    ),

    tool(
      'medtech_list_drafts',
      '列出文章草稿及审查状态（只读）。',
      {
        type: 'object',
        properties: { status: STR('draft|review|approved|published') },
        additionalProperties: false,
      },
      async (args) => ({
        drafts: store.state.drafts
          .filter((draft) => (args.status ? draft.status === args.status : true))
          .map((draft) => {
            const review = store.latestReview('draft', draft.id)
            return {
              id: draft.id,
              title: draft.title,
              status: draft.status,
              column: draft.column,
              theme: draft.theme,
              updatedAt: draft.updatedAt,
              review: review ? { id: review.id, status: review.status, decidedAt: review.decidedAt } : null,
              canPublish: Boolean(store.approvalForPublish(draft.id, { draftReviewRequired: config.reviewDraft })),
            }
          }),
      }),
    ),

    tool(
      'medtech_get_draft',
      '读取一篇草稿全文（Markdown）与审查状态。',
      {
        type: 'object',
        properties: { id: STR('草稿 id') },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const draft = store.state.drafts.find((row) => row.id === args.id)
        if (!draft) throw new Error('草稿不存在：' + args.id)
        const review = store.latestReview('draft', draft.id)
        return { draft, review: review ? { id: review.id, status: review.status, decidedAt: review.decidedAt } : null, canPublish: Boolean(store.approvalForPublish(draft.id, { draftReviewRequired: config.reviewDraft })) }
      },
    ),

    tool(
      'medtech_save_draft',
      '保存编辑后的草稿正文/标题/主题。默认不再创建草稿审查（reviewDraft=false）；发布只看选题是否被人通过。需要回归旧流程就把 reviewDraft 打开。',
      {
        type: 'object',
        properties: {
          id: STR('草稿 id'),
          markdown: STR('新的 Markdown 正文'),
          title: STR('新标题'),
          theme: STR('排版主题'),
          column: STR('栏目 id'),
        },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const draft = store.state.drafts.find((row) => row.id === args.id)
        if (!draft) throw new Error('草稿不存在：' + args.id)
        if (typeof args.markdown === 'string') draft.markdown = args.markdown
        if (typeof args.title === 'string') draft.title = args.title
        if (typeof args.theme === 'string') draft.theme = args.theme
        if (typeof args.column === 'string') draft.column = args.column
        draft.updatedAt = new Date().toISOString()
        if (draft.status === 'approved' || draft.status === 'published') draft.status = 'draft'
        const review = config.reviewDraft ? submitReview(store, 'draft', draft.id, '编辑后重新送审') : null
        await save()
        const images = countImages(draft.markdown)
        return {
          draft: { id: draft.id, status: draft.status, updatedAt: draft.updatedAt },
          review: review ? { id: review.id, status: review.status } : null,
          canPublish: Boolean(store.approvalForPublish(draft.id, { draftReviewRequired: config.reviewDraft })),
          images,
          imageWarning: images === 0 ? '草稿里还没有配图：发布前用 medtech_attach_images 补（itemIds 自动取图，或直接给 imageUrl），或者明确告诉用户为什么这篇没有图。' : '',
        }
      },
    ),

    tool(
      'medtech_attach_images',
      '把配图插进已有草稿。给 itemIds 会按三级链路取图（og:image → Openverse → Commons），也可直接给 imageUrl（比如 GitHub 仓库社交卡、已核实的原图）。每个地址插入前都会验证能打开；同一地址已在正文里则跳过。草稿没有图时，发布前用这个补。',
      {
        type: 'object',
        properties: {
          draftId: STR('草稿 id'),
          itemIds: { type: 'array', items: { type: 'string' }, description: '素材 id 列表（最多 5 条，按顺序取第一张可用的）' },
          imageUrl: STR('直接指定图片地址（会先验证可访问）'),
          caption: STR('图注（可选，默认用 provider）'),
          credit: STR('署名（可选，默认用取图结果里的 credit）'),
          license: STR('授权（可选）'),
          pageUrl: STR('图片来源页（可选）'),
          position: { type: 'string', enum: ['top', 'end'], description: '插入位置：top=导语后（默认），end=文末' },
        },
        required: ['draftId'],
        additionalProperties: false,
      },
      async (args) => {
        const draft = store.state.drafts.find((row) => row.id === args.draftId)
        if (!draft) throw new Error('草稿不存在：' + args.draftId)
        const picked = []
        if (args.imageUrl) {
          /* 直链也要过同一道关：Wikimedia 的 SVG 缩略图路径会返回 400 + HTML 错误页，
             以前这里不校验，坏图直接进正文。 */
          const url = cleanImageUrl(String(args.imageUrl).trim())
          const check = await inspectImageUrl(url, 15000)
          if (check.ok) {
            picked.push({
              image: url,
              provider: args.caption || 'manual',
              credit: args.credit || '用户提供',
              license: args.license || '',
              pageUrl: args.pageUrl || '',
            })
          } else {
            picked.push({
              manual: true,
              missing: true,
              image: url,
              error: '地址没通过校验，未插入：' + check.reason,
            })
          }
        }
        const ids = Array.isArray(args.itemIds) ? args.itemIds.slice(0, 5) : []
        for (const id of ids) {
          const item = store.state.items.find((row) => row.id === id)
          if (!item) continue
          try {
            const resolved = await resolveItemImage(item, { timeout: 12000 })
            if (resolved.image) {
              picked.push({
                image: resolved.image,
                provider: resolved.provider,
                credit: resolved.credit,
                license: resolved.license,
                pageUrl: resolved.pageUrl,
              })
              item.imageMeta = {
                image: resolved.image,
                provider: resolved.provider,
                credit: resolved.credit,
                license: resolved.license,
                pageUrl: resolved.pageUrl,
                status: resolved.status,
              }
            } else {
              picked.push({ itemId: id, missing: true, suggestedQueries: resolved.suggestedQueries, trail: resolved.trail })
            }
          } catch (error) {
            picked.push({ itemId: id, missing: true, error: String((error && error.message) || error) })
          }
        }
        let markdown = draft.markdown
        const inserted = []
        const skipped = []
        for (const row of picked) {
          if (row.missing) continue
          const result = insertImageBlock(markdown, row, { position: args.position || 'top' })
          if (result.inserted) {
            markdown = result.markdown
            inserted.push(row.image)
          } else {
            skipped.push({ image: row.image, reason: result.reason })
          }
        }
        if (inserted.length) {
          draft.markdown = markdown
          draft.updatedAt = new Date().toISOString()
          await save()
        }
        return {
          draft: { id: draft.id, images: countImages(draft.markdown) },
          inserted,
          skipped,
          unresolved: picked.filter((row) => row.missing),
          hint: inserted.length
            ? '图片已插入正文（含来源与授权行）；发布前请确认授权与署名。'
            : picked.some((row) => row.missing && row.manual)
              ? '给的地址没通过校验，没有插入：' + picked.filter((row) => row.missing && row.manual).map((row) => row.error).join('；')
              : '没有插入任何图：检查 unresolved 里的失败原因。',
        }
      },
    ),

    tool(
      'medtech_prune_topics',
      '清理选题池：把得分最低的候选选题批量标记为 dropped（可 restore 恢复，不删数据）。用于候选池被灌满后瘦身。只动 status=candidate 的选题，已选/写作中/已丢弃的一概不碰。',
      {
        type: 'object',
        properties: {
          keep: NUM('保留得分最高的前 N 条候选，默认 80'),
          maxScore: NUM('可选：只清理得分低于该值的候选（更保守）'),
          dryRun: BOOL('只统计不落盘，默认 false'),
        },
        additionalProperties: false,
      },
      async (args) => {
        const keep = Math.max(1, Math.floor(Number(args.keep) || 80))
        const maxScore = Number.isFinite(args.maxScore) ? Number(args.maxScore) : null
        const candidates = store.state.topics
          .filter((row) => row.status === 'candidate')
          .sort((a, b) => (b.score || 0) - (a.score || 0))
        const victims = candidates
          .slice(keep)
          .filter((row) => (maxScore === null ? true : (row.score || 0) < maxScore))
        const preview = victims.slice(0, 10).map((row) => ({ id: row.id, score: row.score, title: String(row.title || '').slice(0, 60) }))
        if (!args.dryRun) {
          for (const row of victims) row.status = 'dropped'
          if (victims.length) await save()
        }
        return {
          candidatesBefore: candidates.length,
          kept: candidates.length - victims.length,
          dropped: victims.length,
          dryRun: Boolean(args.dryRun),
          preview,
          hint: victims.length ? '被标记为 dropped 的选题可在面板「选题中心 → 已丢弃」里恢复。' : '没有需要清理的候选。',
        }
      },
    ),

    tool(
      'medtech_delete_draft',
      '删除一条草稿（连同它的审查记录）。用于清理重复/废弃的占位草稿。已发布的不删，除非显式 force=true——那种情况建议保留历史。',
      {
        type: 'object',
        properties: {
          id: STR('草稿 id'),
          force: BOOL('允许删除已发布草稿，默认 false'),
        },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const draft = store.state.drafts.find((row) => row.id === args.id)
        if (!draft) throw new Error('草稿不存在：' + args.id)
        if (draft.status === 'published' && !args.force) {
          throw new Error('草稿已发布，默认不删除；确认要删请传 force=true')
        }
        const before = store.state.drafts.length
        store.state.drafts = store.state.drafts.filter((row) => row.id !== args.id)
        const removedReviews = store.state.reviews.filter((row) => row.kind === 'draft' && row.refId === args.id).length
        store.state.reviews = store.state.reviews.filter((row) => !(row.kind === 'draft' && row.refId === args.id))
        await save()
        return { removed: before - store.state.drafts.length, removedReviews, title: draft.title }
      },
    ),

    tool(
      'medtech_submit_review',
      '把选题 / 调研包 / 草稿提交人工审查（同目标已有待审记录时复用）。kind=topic|research|draft。',
      {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['topic', 'research', 'draft'], description: '审查类型' },
          refId: STR('目标 id'),
          note: STR('给审查人的说明'),
        },
        required: ['kind', 'refId'],
        additionalProperties: false,
      },
      async (args) => {
        const review = submitReview(store, args.kind, args.refId, args.note || '')
        await save()
        return { review: { id: review.id, status: review.status, kind: review.kind, refId: review.refId, title: review.title }, hint: '请让用户打开侧边栏「MedTech Radar → 审查」完成确认' }
      },
    ),

    tool(
      'medtech_list_reviews',
      '查看人工审查队列（只读）。pending 表示还等人点；approved/rejected 是人已经处理过的。',
      {
        type: 'object',
        properties: { status: { type: 'string', enum: ['pending', 'approved', 'rejected'], description: '默认全部' } },
        additionalProperties: false,
      },
      async (args) => ({
        reviews: store.state.reviews
          .filter((review) => (args.status ? review.status === args.status : true))
          .slice(0, 50)
          .map((review) => ({
            id: review.id,
            kind: review.kind,
            refId: review.refId,
            title: review.title,
            summary: review.summary,
            status: review.status,
            createdAt: review.createdAt,
            decidedAt: review.decidedAt,
            decidedBy: review.decidedBy,
          })),
      }),
    ),

    tool(
      'medtech_get_review',
      '读取一条审查项的完整内容（草稿正文 / 调研提示词 / 选题信息）与处理结果。',
      {
        type: 'object',
        properties: { id: STR('审查项 id') },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const review = store.reviewById(args.id)
        if (!review) throw new Error('审查项不存在：' + args.id)
        const view = reviewView(store, review)
        return { review: view }
      },
    ),

    tool(
      'medtech_publish_draft',
      '把草稿标记为已发布。默认要求该草稿所属的「选题」被人通过过；reviewDraft 打开时改回要求草稿本身通过审查。不满足时报错，引导用户去面板审查。',
      {
        type: 'object',
        properties: { id: STR('草稿 id') },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const draft = store.state.drafts.find((row) => row.id === args.id)
        if (!draft) throw new Error('草稿不存在：' + args.id)
        const approval = store.approvalForPublish(draft.id, { draftReviewRequired: config.reviewDraft })
        if (!approval) throw new Error(
          config.reviewDraft
            ? '尚未通过草稿人工审查（或审查后又被编辑过），不能发布。请在面板「审查」里由人确认。'
            : '该草稿所属的选题还没有被人通过，不能发布。请在面板「审查」里先通过选题。',
        )
        draft.status = 'published'
        draft.updatedAt = new Date().toISOString()
        await save()
        return { draft: { id: draft.id, status: draft.status }, approvedBy: approval.decidedBy, approvedAt: approval.decidedAt }
      },
    ),

    tool(
      'medtech_record_metrics',
      '回填已发布文章的运营数据（阅读/点赞/分享/收藏）。只能由人提供的数字，禁止编造。',
      {
        type: 'object',
        properties: {
          id: STR('草稿 id'),
          reads: NUM('阅读量'),
          likes: NUM('点赞'),
          shares: NUM('分享'),
          saves: NUM('收藏'),
        },
        required: ['id'],
        additionalProperties: false,
      },
      async (args) => {
        const draft = store.state.drafts.find((row) => row.id === args.id)
        if (!draft) throw new Error('草稿不存在：' + args.id)
        const row = store.setMetric(args.id, {
          reads: Number(args.reads) || 0,
          likes: Number(args.likes) || 0,
          shares: Number(args.shares) || 0,
          saves: Number(args.saves) || 0,
        })
        await save()
        return { metric: row }
      },
    ),

    tool(
      'medtech_list_columns',
      '列出六个内容栏目与各自的文章骨架（只读），用于给用户确认栏目方向。',
      { type: 'object', properties: {}, additionalProperties: false },
      async () => ({ columns: COLUMNS }),
    ),
  ]

  const dispose = ctx.effect(
    () => {
      const disposers = defs.map((definition) => ctx.tools.register(definition))
      return () => {
        for (const fn of disposers.reverse()) {
          try {
            fn()
          } catch {
            /* already disposed */
          }
        }
      }
    },
    'medtech-radar: agent tools',
  )

  return { defs, dispose, promote: () => promoteTopics(store, { threshold: config.topicThreshold }) }
}
