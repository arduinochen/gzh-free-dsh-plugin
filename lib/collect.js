/**
 * 信源采集：RSS / Atom / 论文 API / 网页变化监控。
 *
 * 设计原则：能用确定性程序拿到的，就不交给模型。每条信源按 kind 分派到对应
 * collector，返回统一结构 { title, url, summary, publishedAt, tags, peerReviewed, doi }。
 * 单条信源失败只影响它自己（记录 lastStatus），不会中断整轮采集。
 */
import { createHash } from 'node:crypto'

export const CATEGORIES = [
  { id: 'medical-ai', name: '医疗AI前沿', color: '#059669' },
  { id: 'medtech', name: '医疗黑科技', color: '#7C3AED' },
  { id: 'research', name: '科研新发现', color: '#2563EB' },
  { id: 'device', name: '医疗器械创新', color: '#0891B2' },
  { id: 'business', name: '医疗科技商业', color: '#D97706' },
  { id: 'opensource', name: '开源与技术', color: '#DC2626' },
]

export const CATEGORY_NAME = Object.fromEntries(CATEGORIES.map((row) => [row.id, row.name]))

/** 信源种子：一手信源优先（期刊 / 官方 / 企业 Blog），国内平台留待人工接入。 */
export const SEED_SOURCES = [
  // 科研论文
  { id: 'src-nature-medicine', name: 'Nature Medicine', category: 'medical-ai', kind: 'crossref', url: 'https://api.crossref.org/journals/1078-8956/works', intervalMin: 120, enabled: true },
  { id: 'src-nature-bme', name: 'Nature Biomedical Engineering', category: 'device', kind: 'crossref', url: 'https://api.crossref.org/journals/2157-846X/works', intervalMin: 180, enabled: true },
  { id: 'src-lancet-digital', name: 'The Lancet Digital Health', category: 'medical-ai', kind: 'rss', url: 'https://www.thelancet.com/rssfeed/landig_current.xml', intervalMin: 180, enabled: true },
  { id: 'src-science-news', name: 'Science News', category: 'research', kind: 'rss', url: 'https://www.science.org/rss/news_current.xml', intervalMin: 120, enabled: true },
  { id: 'src-pubmed-ai', name: 'PubMed · 医疗AI', category: 'research', kind: 'pubmed', url: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils', query: '(medical artificial intelligence) OR (clinical machine learning) OR (medical large language model)', intervalMin: 240, enabled: true },
  { id: 'src-pubmed-device', name: 'PubMed · 医疗器械', category: 'device', kind: 'pubmed', url: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils', query: '(medical device) AND (wearable OR biosensor OR surgical robot)', intervalMin: 360, enabled: true },
  { id: 'src-europepmc', name: 'Europe PMC · 医疗AI', category: 'medical-ai', kind: 'europepmc', url: 'https://www.ebi.ac.uk/europepmc/webservices/rest/search', query: '"medical artificial intelligence" OR "clinical large language model"', intervalMin: 240, enabled: true },
  { id: 'src-biorxiv', name: 'bioRxiv 预印本', category: 'research', kind: 'biorxiv', url: 'https://api.biorxiv.org/details/biorxiv', intervalMin: 360, enabled: true },
  { id: 'src-arxiv', name: 'arXiv · 医疗视觉', category: 'opensource', kind: 'arxiv', url: 'https://export.arxiv.org/api/query', query: 'cat:cs.CV AND (medical OR clinical OR radiology)', intervalMin: 360, enabled: true },

  // 海外科技/行业媒体
  { id: 'src-mit-tr', name: 'MIT Technology Review', category: 'medtech', kind: 'rss', url: 'https://www.technologyreview.com/feed/', intervalMin: 120, enabled: true },
  { id: 'src-techcrunch', name: 'TechCrunch', category: 'business', kind: 'rss', url: 'https://techcrunch.com/feed/', intervalMin: 120, enabled: true },
  { id: 'src-stat', name: 'STAT News', category: 'medical-ai', kind: 'rss', url: 'https://www.statnews.com/feed/', intervalMin: 120, enabled: true },
  { id: 'src-medtechdive', name: 'MedTech Dive', category: 'device', kind: 'rss', url: 'https://www.medtechdive.com/feeds/news/', intervalMin: 180, enabled: true },
  { id: 'src-mit-news-devices', name: 'MIT News · 医疗器械', category: 'medtech', kind: 'rss', url: 'https://news.mit.edu/rss/topic/medical-devices', intervalMin: 240, enabled: true, note: '工程与可穿戴研究；用于发现选题，结论回论文核实' },
  { id: 'src-nibib', name: 'NIH NIBIB · Newsroom', category: 'device', kind: 'rss', url: 'https://www.nibib.nih.gov/rss', intervalMin: 360, enabled: true, note: '医学影像 / 生物工程方向；该源 RSS 无单条发布时间，只有整站 lastBuildDate，界面会显示「发表时间未知」' },
  { id: 'src-fierce-healthcare', name: 'Fierce Healthcare', category: 'business', kind: 'rss', url: 'https://www.fiercehealthcare.com/rss/xml', intervalMin: 240, enabled: true, note: '医院与数字医疗落地场景、商业问题' },

  // 企业与研究机构
  { id: 'src-google-research', name: 'Google Research', category: 'medical-ai', kind: 'rss', url: 'https://research.google/blog/rss/', intervalMin: 240, enabled: true },
  { id: 'src-deepmind', name: 'Google DeepMind', category: 'research', kind: 'rss', url: 'https://deepmind.google/blog/rss.xml', intervalMin: 240, enabled: true },
  { id: 'src-nvidia', name: 'NVIDIA Blog', category: 'medtech', kind: 'rss', url: 'https://blogs.nvidia.com/feed/', intervalMin: 240, enabled: true },
  { id: 'src-msr', name: 'Microsoft Research', category: 'medical-ai', kind: 'rss', url: 'https://www.microsoft.com/en-us/research/feed/', intervalMin: 360, enabled: true },

  // 监管 / 临床
  { id: 'src-fda-ai-devices', name: 'FDA AI 医疗器械清单', category: 'device', kind: 'web', url: 'https://www.fda.gov/medical-devices/software-medical-device-samd/artificial-intelligence-enabled-medical-devices', intervalMin: 720, enabled: true, note: '网页变化监控：新增获批产品' },
  { id: 'src-clinicaltrials', name: 'ClinicalTrials.gov', category: 'business', kind: 'clinicaltrials', url: 'https://api.clinicaltrials.gov/v2/studies', query: 'artificial intelligence', intervalMin: 360, enabled: false, note: '当前网络 TLS 受限，可在信源管理中启用后测试' },
  { id: 'src-openfda', name: 'openFDA 510(k)', category: 'device', kind: 'openfda', url: 'https://api.open.fda.gov/devices/510k.json', query: 'artificial intelligence', intervalMin: 720, enabled: false, note: '当前网络 TLS 受限，可在信源管理中启用后测试' },
  { id: 'src-nmpa', name: 'NMPA 国家药监局', category: 'device', kind: 'web', url: 'https://www.nmpa.gov.cn/', intervalMin: 720, enabled: false, note: '2026-11-30 实测返回 412（反爬），默认停用；需镜像或人工接入后再启用' },
  { id: 'src-cmde', name: 'CMDE 器审中心', category: 'device', kind: 'web', url: 'https://www.cmde.org.cn/', intervalMin: 720, enabled: false, note: '2026-11-30 实测返回 202 挑战页、无可读正文，默认停用；先验证列表与正文再启用' },
  { id: 'src-npj-digital-med', name: 'npj Digital Medicine', category: 'medical-ai', kind: 'rss', url: 'https://www.nature.com/npjdigitalmed.rss', intervalMin: 360, enabled: false, note: '与 PubMed 覆盖重叠，默认停用；启用前先做 DOI 去重' },

  // 开源社区
  { id: 'src-hackernews', name: 'Hacker News', category: 'opensource', kind: 'hackernews', url: 'https://hn.algolia.com/api/v1/search', query: 'medical', intervalMin: 180, enabled: true },
  { id: 'src-github', name: 'GitHub · 医疗AI', category: 'opensource', kind: 'github', url: 'https://api.github.com/search/repositories', query: 'medical imaging AI', intervalMin: 720, enabled: true, note: '未配置 token 时受 GitHub 速率限制' },
]

/* ---------- 术语库：用于打标签、热点聚合与选题匹配 ---------- */

export const TERMS = [
  'artificial intelligence', 'machine learning', 'deep learning', 'neural network', 'large language model',
  'ai', 'algorithm', 'healthcare', 'biotech', 'medical', 'clinical', 'diagnosis', 'patient', 'hospital',
  'chatgpt', 'gpt', 'transformer', 'computer vision', 'nlp', 'generative ai', 'ai model', 'ai tool',
  'medical ai', 'medical llm', 'clinical ai', 'ai diagnosis', 'ai agent', 'foundation model', 'digital pathology',
  'medical imaging', 'radiology', 'pathology', 'precision medicine', 'wearable', 'biosensor', 'continuous monitoring',
  'surgical robot', 'robotic surgery', 'medical robot', 'brain computer interface', 'bci', 'neural implant',
  'organoid', 'tissue engineering', '3d bioprinting', 'organ transplant', 'machine perfusion', 'drug discovery',
  'protein design', 'ai drug', 'biomarker', 'genomics', 'single cell', 'crispr', 'mrna', 'digital health',
  'telemedicine', 'remote patient monitoring', 'smart sensor', 'nanomedicine', 'implantable', 'dialysis',
  'cardiology', 'oncology', 'neurology', 'orthopedics', 'pediatrics', 'ophthalmology', 'dentistry',
  'fda clearance', 'ce mark', 'clinical trial', 'randomized', 'peer reviewed', 'preprint', 'dataset',
  'open source', 'github', 'hugging face', 'large language model', 'multimodal', 'diffusion model',
  '医疗ai', '医疗大模型', '辅助诊断', '医学影像', '数字病理', '手术机器人', '脑机接口', '可穿戴',
  '生物传感器', '连续监测', '器官移植', '再生医学', '类器官', '3d打印', 'ai制药', '药物研发',
  '蛋白质设计', '基因组', '单细胞', '精准医疗', '数字医疗', '远程医疗', '临床试验', '医疗器械',
  '创新器械', '获批', '融资', '数据集', '开源', '大模型', '多模态', '智能硬件', '传感器', '诊断',
]

const TERM_SET = TERMS.map((term) => term.toLowerCase())

export function extractTags(...texts) {
  const haystack = texts.filter(Boolean).join(' ').toLowerCase()
  const tags = []
  for (const term of TERM_SET) {
    if (haystack.includes(term)) tags.push(term)
  }
  return Array.from(new Set(tags)).slice(0, 8)
}

/* ---------- HTTP ---------- */

export async function httpGet(url, options = {}) {
  try {
    return await httpOnce(url, options)
  } catch (error) {
    if (error && error.name === 'AbortError') return httpOnce(url, Object.assign({}, options, { timeout: (options.timeout || 20000) * 2 }))
    throw error
  }
}

async function httpOnce(url, options = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeout || 20000)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: Object.assign(
        {
          'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36 MedTechRadar/0.1',
          accept: 'application/rss+xml, application/atom+xml, application/xml, application/json, text/html;q=0.9, */*;q=0.8',
        },
        options.headers || {},
      ),
    })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    const text = await response.text()
    if (options.json) return JSON.parse(text)
    return text
  } finally {
    clearTimeout(timeout)
  }
}

/* ---------- 文本处理 ---------- */

export function decodeEntities(text) {
  return String(text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

export function stripHtml(html) {
  const unwrapped = decodeEntities(String(html || ''))
  return unwrapped
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function absoluteUrl(href, base) {
  try {
    return new URL(href, base).toString()
  } catch {
    return href || ''
  }
}

function parseDate(value) {
  if (!value) return null
  const raw = String(value).trim()
  let date = new Date(raw)
  if (Number.isNaN(date.getTime())) {
    // 有些订阅源写成 "Nov 25, 2026 10:43am"（am 前不带空格），V8 解析不了
    const normalized = raw.replace(/(\d)\s*(am|pm)\b/i, '$1 $2')
    date = new Date(normalized)
  }
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export function parseFeed(xml, baseUrl) {
  const entries = []
  const isAtom = /<entry[\s>]/.test(xml) && !/<item[\s>]/.test(xml)
  const blocks = xml.split(isAtom ? /<entry[\s>]/ : /<item[\s>]/).slice(1)
  for (const block of blocks) {
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    if (!titleMatch) continue
    const title = stripHtml(titleMatch[1])
    if (!title) continue
    let link = ''
    const atomLink = block.match(/<link[^>]*href="([^"]+)"[^>]*\/?>/i)
    if (atomLink) link = atomLink[1]
    if (!link) {
      const plainLink = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)
      if (plainLink) link = stripHtml(plainLink[1])
    }
    if (!link) {
      const guid = block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i)
      if (guid && /^https?:/.test(stripHtml(guid[1]))) link = stripHtml(guid[1])
    }
    const summaryMatch = block.match(/<(description|summary|content:encoded)[^>]*>([\s\S]*?)<\/\1>/i)
    const summary = summaryMatch ? stripHtml(summaryMatch[2]).slice(0, 800) : ''
    const dateMatch =
      block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) ||
      block.match(/<published[^>]*>([\s\S]*?)<\/published>/i) ||
      block.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i) ||
      block.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i)
    entries.push({
      title,
      url: absoluteUrl(stripHtml(link), baseUrl),
      summary,
      publishedAt: dateMatch ? parseDate(stripHtml(dateMatch[1])) : null,
      tags: extractTags(title, summary),
    })
  }
  return entries
}

/* ---------- collectors ---------- */

const MAX = 20

async function collectRss(source, config) {
  const xml = await httpGet(source.url, { timeout: config.requestTimeoutMs })
  return parseFeed(xml, source.url).slice(0, config.maxItemsPerSource || MAX)
}

async function collectPubmed(source, config) {
  const base = source.url
  const limit = Math.min(config.maxItemsPerSource || MAX, 20)
  const searchUrl =
    base + '/esearch.fcgi?db=pubmed&retmode=json&sort=date&retmax=' + limit + '&term=' + encodeURIComponent(source.query || 'medical artificial intelligence')
  const search = await httpGet(searchUrl, { timeout: config.requestTimeoutMs, json: true })
  const ids = (search && search.esearchresult && search.esearchresult.idlist) || []
  if (!ids.length) return []
  const summaryUrl = base + '/esummary.fcgi?db=pubmed&retmode=json&id=' + ids.join(',')
  const summary = await httpGet(summaryUrl, { timeout: config.requestTimeoutMs, json: true })
  const result = (summary && summary.result) || {}
  let abstracts = {}
  try {
    const xml = await httpGet(base + '/efetch.fcgi?db=pubmed&retmode=xml&id=' + ids.join(','), { timeout: config.requestTimeoutMs })
    const blocks = xml.split(/<PubmedArticle[\s>]/).slice(1)
    for (const block of blocks) {
      const pmidMatch = block.match(/<PMID[^>]*>([^<]+)<\/PMID>/)
      const abstractMatch = block.match(/<Abstract>([\s\S]*?)<\/Abstract>/)
      if (!pmidMatch || !abstractMatch) continue
      const parts = []
      const textPattern = /<AbstractText[^>]*>([\s\S]*?)<\/AbstractText>/g
      let match
      while ((match = textPattern.exec(abstractMatch[1]))) parts.push(stripHtml(match[1]))
      abstracts[pmidMatch[1].trim()] = parts.filter(Boolean).join(' ')
    }
  } catch {
    /* 摘要抓取失败时保留元数据摘要 */
  }
  const rows = []
  for (const uid of result.uids || []) {
    const entry = result[uid]
    if (!entry || !entry.title) continue
    rows.push({
      title: stripHtml(entry.title).replace(/\.$/, ''),
      url: 'https://pubmed.ncbi.nlm.nih.gov/' + uid + '/',
      summary:
        (abstracts[String(uid).trim()] || '').slice(0, 1500) ||
        [entry.source, entry.pubdate, (entry.authors || []).slice(0, 3).map((a) => a.name).join(', ')].filter(Boolean).join(' · '),
      publishedAt: parseDate(entry.sortpubdate || entry.pubdate),
      tags: extractTags(entry.title),
      peerReviewed: true,
      doi: ((entry.articleids || []).find((id) => id.idtype === 'doi') || {}).value || '',
    })
  }
  return rows
}

async function collectEuropePmc(source, config) {
  const limit = Math.min(config.maxItemsPerSource || MAX, 25)
  const url =
    source.url +
    '?query=' + encodeURIComponent(source.query || 'medical artificial intelligence') +
    '&format=json&pageSize=' + limit + '&sort=P_PDATE_D%20desc&resultType=lite'
  const data = await httpGet(url, { timeout: config.requestTimeoutMs, json: true })
  const rows = ((data && data.resultList && data.resultList.result) || []).map((entry) => ({
    title: stripHtml(entry.title).replace(/\.$/, ''),
    url: entry.doi ? 'https://doi.org/' + entry.doi : 'https://europepmc.org/article/' + (entry.source || 'MED') + '/' + entry.id,
    summary: stripHtml(entry.abstractText || '').slice(0, 800),
    publishedAt: parseDate(entry.firstPublicationDate),
    tags: extractTags(entry.title, entry.abstractText),
    peerReviewed: !/preprint/i.test(String(entry.pubType || '')),
    doi: entry.doi || '',
  }))
  return rows.filter((row) => row.title)
}

async function collectBiorxiv(source, config) {
  const now = new Date()
  const from = new Date(now.getTime() - 3 * 86400000).toISOString().slice(0, 10)
  const to = now.toISOString().slice(0, 10)
  const url = source.url + '/' + from + '/' + to + '/0'
  const data = await httpGet(url, { timeout: config.requestTimeoutMs, json: true })
  const rows = ((data && data.collection) || []).slice(0, config.maxItemsPerSource || MAX).map((entry) => ({
    title: stripHtml(entry.title).replace(/\.$/, ''),
    url: 'https://www.biorxiv.org/content/' + entry.doi + 'v1',
    summary: stripHtml(entry.abstract || '').slice(0, 800),
    publishedAt: parseDate(entry.date),
    tags: extractTags(entry.title, entry.abstract, entry.category),
    peerReviewed: false,
    doi: entry.doi || '',
  }))
  return rows.filter((row) => row.title)
}

async function collectArxiv(source, config) {
  const limit = Math.min(config.maxItemsPerSource || MAX, 25)
  const url =
    source.url +
    '?search_query=' + encodeURIComponent(source.query || 'cat:cs.CV AND medical') +
    '&sortBy=submittedDate&sortOrder=descending&max_results=' + limit
  const xml = await httpGet(url, { timeout: config.requestTimeoutMs })
  return parseFeed(xml, 'https://arxiv.org').map((entry) => Object.assign(entry, { peerReviewed: false }))
}

async function collectCrossref(source, config) {
  const limit = Math.min(config.maxItemsPerSource || MAX, 25)
  const url =
    source.url +
    '?rows=' + limit +
    '&sort=published&order=desc' +
    '&select=DOI,title,published,URL,abstract,container-title,created'
  const data = await httpGet(url, {
    timeout: config.requestTimeoutMs,
    json: true,
    headers: { 'user-agent': 'MedTechRadar/0.1 (mailto:medtech-radar@example.com)' },
  })
  const rows = ((data && data.message && data.message.items) || []).map((entry) => {
    const title = stripHtml((entry.title || [''])[0] || '').replace(/\.$/, '')
    const published = entry.published && entry.published['date-parts'] && entry.published['date-parts'][0]
    const date = Array.isArray(published) && published.length
      ? published[0] + '-' + String(published[1] || 1).padStart(2, '0') + '-' + String(published[2] || 1).padStart(2, '0')
      : null
    return {
      title,
      url: entry.URL || (entry.DOI ? 'https://doi.org/' + entry.DOI : source.url),
      summary: stripHtml(entry.abstract || '').slice(0, 1200) || (entry['container-title'] || [''])[0],
      publishedAt: parseDate(date),
      tags: extractTags(title, entry.abstract),
      peerReviewed: true,
      doi: entry.DOI || '',
    }
  })
  return rows.filter((row) => row.title)
}

async function collectHackerNews(source, config) {
  const limit = Math.min(config.maxItemsPerSource || MAX, 30)
  const url =
    source.url + '?query=' + encodeURIComponent(source.query || 'medical') + '&tags=story&numericFilters=points%3E40&hitsPerPage=' + limit
  const data = await httpGet(url, { timeout: config.requestTimeoutMs, json: true })
  const hits = (data && data.hits) || []
  return hits
    .filter((hit) => hit.title && (hit.points || 0) >= 20)
    .map((hit) => ({
      title: hit.title,
      url: hit.url || 'https://news.ycombinator.com/item?id=' + hit.objectID,
      summary: (hit.points || 0) + ' points · ' + (hit.num_comments || 0) + ' comments',
      publishedAt: parseDate(hit.created_at),
      tags: extractTags(hit.title),
    }))
}

async function collectGithub(source, config) {
  const limit = Math.min(config.maxItemsPerSource || MAX, 15)
  const url =
    source.url + '?q=' + encodeURIComponent(source.query || 'medical imaging AI') + '&sort=stars&order=desc&per_page=' + limit
  const data = await httpGet(url, {
    timeout: config.requestTimeoutMs,
    json: true,
    headers: config.githubToken ? { authorization: 'Bearer ' + config.githubToken } : {},
  })
  return ((data && data.items) || []).map((repo) => ({
    title: repo.full_name + (repo.description ? ' — ' + repo.description : ''),
    url: repo.html_url,
    summary: (repo.description || '') + ' · ★ ' + (repo.stargazers_count || 0) + ' · ' + (repo.language || ''),
    publishedAt: parseDate(repo.created_at),
    tags: extractTags(repo.full_name, repo.description, (repo.topics || []).join(' ')),
  }))
}

async function collectClinicalTrials(source, config) {
  const url =
    source.url + '?query.term=' + encodeURIComponent(source.query || 'artificial intelligence') + '&pageSize=' + Math.min(config.maxItemsPerSource || MAX, 20)
  const data = await httpGet(url, { timeout: config.requestTimeoutMs, json: true })
  return ((data && data.studies) || []).map((study) => {
    const protocol = study.protocolSection || {}
    const identification = protocol.identificationModule || {}
    const status = protocol.statusModule || {}
    return {
      title: identification.briefTitle || identification.officialTitle || 'Clinical trial',
      url: 'https://clinicaltrials.gov/study/' + (identification.nctId || ''),
      summary: [status.overallStatus, (status.startDateStruct || {}).date, protocol.designModule && protocol.designModule.enrollmentInfo ? 'n=' + protocol.designModule.enrollmentInfo.count : ''].filter(Boolean).join(' · '),
      publishedAt: parseDate((status.studyFirstPostDateStruct || {}).date),
      tags: extractTags(identification.briefTitle, identification.officialTitle),
      peerReviewed: false,
    }
  })
}

async function collectOpenFda(source, config) {
  const url = source.url + '?search_term=' + encodeURIComponent(source.query || 'artificial intelligence') + '&limit=' + Math.min(config.maxItemsPerSource || MAX, 20)
  const data = await httpGet(url, { timeout: config.requestTimeoutMs, json: true })
  return ((data && data.results) || []).map((row) => ({
    title: (row.device_name || 'FDA 510(k)') + ' · 510(k) ' + (row.k_number || ''),
    url: 'https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfPMN/pmn.cfm?ID=' + (row.k_number || ''),
    summary: [row.applicant, row.decision_date, row.product_code].filter(Boolean).join(' · '),
    publishedAt: parseDate(row.decision_date),
    tags: extractTags(row.device_name, row.statement_or_summary),
    peerReviewed: false,
  }))
}

function collectLinksFromPage(html, baseUrl, keywords) {
  const rows = []
  const seen = new Set()
  const pattern = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]{3,240}?)<\/a>/gi
  let match
  while ((match = pattern.exec(html))) {
    const href = match[1]
    const text = stripHtml(match[2])
    if (!text || text.length < 12 || text.length > 180) continue
    if (!/^https?:|^\//.test(href)) continue
    if (!keywords.test(text)) continue
    const url = absoluteUrl(href, baseUrl)
    if (seen.has(url)) continue
    seen.add(url)
    rows.push({ title: text, url, summary: '来源页面：' + baseUrl, publishedAt: null, tags: extractTags(text) })
  }
  return rows
}

async function collectWeb(source, config) {
  const html = await httpGet(source.url, { timeout: config.requestTimeoutMs })
  const keyword = /artificial|intelligence|robot|device|sensor|medical|health|AI|器械|诊断|医疗/i
  const rows = collectLinksFromPage(html, source.url, keyword)
  const hash = createHash('sha1').update(html).digest('hex')
  return {
    changed: source.lastHash !== hash,
    hash,
    items: rows.slice(0, config.maxItemsPerSource || MAX),
  }
}

/* ---------- 编排 ---------- */

const COLLECTORS = {
  rss: collectRss,
  atom: collectRss,
  pubmed: collectPubmed,
  europepmc: collectEuropePmc,
  biorxiv: collectBiorxiv,
  arxiv: collectArxiv,
  crossref: collectCrossref,
  hackernews: collectHackerNews,
  github: collectGithub,
  clinicaltrials: collectClinicalTrials,
  openfda: collectOpenFda,
  web: collectWeb,
}

function seededCopy(source) {
  return Object.assign({}, source, {
    lastRun: null,
    lastStatus: 'idle',
    lastCount: 0,
    lastError: '',
    lastHash: '',
  })
}

export function seedSources(store) {
  if (!store.state.sources.length) {
    store.state.sources = SEED_SOURCES.map(seededCopy)
    store.state.meta.seededAt = new Date().toISOString()
    return
  }
  /* 增量补齐：只追加本地还没有的内置信源（按 id 与 url 双重去重），不动用户改过的配置 */
  const haveIds = new Set(store.state.sources.map((source) => source.id))
  const haveUrls = new Set(store.state.sources.map((source) => source.url))
  for (const source of SEED_SOURCES) {
    if (haveIds.has(source.id) || haveUrls.has(source.url)) continue
    store.state.sources.push(seededCopy(source))
  }
}

function due(source, config, force) {
  if (force) return true
  if (!source.enabled) return false
  if (!source.lastRun) return true
  const interval = (source.intervalMin || config.intervalMinutes || 60) * 60000
  return Date.now() - new Date(source.lastRun).getTime() >= interval
}

export async function collectSource(store, source, config) {
  const collector = COLLECTORS[source.kind]
  if (!collector) throw new Error('不支持的信源类型：' + source.kind)
  const result = await collector(source, config)
  const rows = Array.isArray(result) ? result : result.items
  const summary = { source, added: 0, skipped: 0, items: [] }

  if (!Array.isArray(result) && result && result.hash) source.lastHash = result.hash

  for (const row of rows) {
    const prepared = Object.assign({}, row, {
      sourceId: source.id,
      sourceName: source.name,
      category: source.category,
    })
    const item = store.addItem(prepared)
    if (!item) {
      summary.skipped += 1
      continue
    }
    store.recordKeywords(item.tags, item.category)
    store.assignEvent(item)
    summary.added += 1
    summary.items.push(item)
  }

  source.lastRun = new Date().toISOString()
  source.lastStatus = summary.added > 0 ? 'ok' : 'empty'
  source.lastCount = summary.added
  source.lastError = ''
  return summary
}

export async function runCollection(store, config, options = {}) {
  const force = Boolean(options.force)
  const only = options.sourceId ? store.state.sources.filter((source) => source.id === options.sourceId) : store.state.sources
  const queue = only.filter((source) => due(source, config, force && !options.sourceId) || (options.sourceId && source.id === options.sourceId))
  const started = Date.now()
  const summary = { startedAt: new Date(started).toISOString(), sources: queue.length, added: 0, errors: 0, details: [] }

  const results = await Promise.all(
    queue.map(async (source) => {
      if (!source.enabled && !options.sourceId) return null
      try {
        return await collectSource(store, source, config)
      } catch (error) {
        source.lastRun = new Date().toISOString()
        source.lastStatus = 'error'
        source.lastError = String((error && error.message) || error)
        summary.errors += 1
        summary.details.push({ source: source.name, ok: false, error: source.lastError })
        return null
      }
    }),
  )

  for (const result of results) {
    if (!result) continue
    summary.added += result.added
    summary.details.push({ source: result.source.name, ok: true, added: result.added, skipped: result.skipped })
  }

  summary.finishedAt = new Date().toISOString()
  summary.durationMs = Date.now() - started
  store.state.meta.lastCollect = summary.finishedAt
  store.state.meta.lastCollectSummary = {
    added: summary.added,
    errors: summary.errors,
    sources: summary.sources,
    durationMs: summary.durationMs,
  }
  store.state.meta.collectionHistory.unshift({
    at: summary.finishedAt,
    added: summary.added,
    errors: summary.errors,
    sources: summary.sources,
  })
  if (store.state.meta.collectionHistory.length > 60) store.state.meta.collectionHistory.length = 60
  store.save()
  return summary
}
