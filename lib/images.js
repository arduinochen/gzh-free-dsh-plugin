/**
 * 文章配图：三级取图链路（2026-11-30 第二版）。
 *
 * 实测结论（2026-11-30 复测）：
 *   - og:image：媒体站（TechCrunch / MIT TR / STAT）可用；PubMed 203 cookie 墙、
 *     MDPI 403、Springer 反爬页、Nature idp 拦截 —— 论文源头基本取不到。
 *   - Europe PMC 的「全文图片」路径（europepmc.org/articles/PMCxxx/bin/xxx、
 *     pmc.ncbi.nlm.nih.gov/.../bin/xxx）实测 403 / 404，构造出来的地址是死链，
 *     这一层已经删掉，不再返回不可用的图片。
 *   - Openverse（api.openverse.org）可用，按 license=cc0,pdm,by 过滤后能拿到真实照片，
 *     缺点是偶发 SSL 抖动，需要重试。
 *   - Wikimedia Commons 可用，但按关键词搜命中噪声大（比如搜 patient 会出军队照片），
 *     必须做「检索词 ∩ 文件标题」的相关性过滤。
 *
 * 因此链路是：①原文页 og:image → ②Openverse（授权过滤）→ ③Commons（相关性过滤）。
 * 每个候选地址都要先过 validateImageUrl（真实请求 + content-type 必须是 image/*），
 * 过不了就换下一个，绝不把死链或猜的地址写进正文。
 */
import { httpGet } from './collect.js'

const META_PATTERNS = [
  /<meta[^>]+property=["']og:image(?::url)?["'][^>]*content=["']([^"']+)["'][^>]*>/i,
  /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image(?::url)?["'][^>]*>/i,
  /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]*content=["']([^"']+)["'][^>]*>/i,
  /<meta[^>]+content=["']([^"']+)["'][^>]*name=["']twitter:image(?::src)?["'][^>]*>/i,
  /<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["'][^>]*>/i,
]

const STOPWORDS = new Set(
  (
    'a an the of in on for with and or to is are was were be been being by at from as via using used use new novel ' +
    'study studies research results report reported here we our this that these those its their it has have had ' +
    'improves improve improved based through into between among during after before more most less least first ' +
    'second third analysis approach method methods patients patient trial trials detection detect identifying ' +
    'identify toward towards beyond clinic clinical current future review flexible enabled high low'
  ).split(/\s+/),
)

/* ---------- 1 级：原文页 og:image ---------- */

export function extractImageUrl(html, baseUrl) {
  for (const pattern of META_PATTERNS) {
    const match = String(html || '').match(pattern)
    if (!match || !match[1]) continue
    const value = match[1].trim()
    if (!value || value.startsWith('data:')) continue
    try {
      return new URL(value, baseUrl).toString()
    } catch {
      continue
    }
  }
  return ''
}

export async function fetchPageImage(url, timeout = 15000) {
  const html = await httpGet(url, { timeout })
  const image = extractImageUrl(html, url)
  return { image, htmlLength: html.length }
}

/* ---------- 通用工具 ---------- */

function stripTags(text) {
  return String(text || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 去掉 Commons / Openverse 返回地址里的 utm 追踪参数。 */
export function cleanImageUrl(url) {
  try {
    const parsed = new URL(String(url))
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^utm_/i.test(key)) parsed.searchParams.delete(key)
    }
    parsed.search = parsed.searchParams.toString() ? '?' + parsed.searchParams.toString() : ''
    return parsed.toString()
  } catch {
    return String(url || '').split('?')[0]
  }
}

/**
 * 请求一次图片地址，报告它到底能不能当图用。
 * 只回答「能不能」，并带上判断依据，方便调用方把原因写进 trail / 报错，
 * 而不是只给一个 false 让人猜。
 */
export async function inspectImageUrl(url, timeout = 12000) {
  const target = String(url || '').trim()
  if (!/^https?:/i.test(target)) {
    return { ok: false, status: 0, type: '', reason: '不是 http(s) 地址' }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const response = await fetch(target, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36 MedTechRadar/0.4',
        accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
      },
    })
    const type = String(response.headers.get('content-type') || '').toLowerCase()
    try {
      if (response.body) await response.body.cancel()
    } catch {
      /* ignore */
    }
    if (!response.ok) {
      return { ok: false, status: response.status, type, reason: 'HTTP ' + response.status + (type ? '（' + type + '）' : '') }
    }
    if (!type.startsWith('image/')) {
      return { ok: false, status: response.status, type, reason: '返回的不是图片（content-type: ' + (type || '缺失') + '）' }
    }
    return { ok: true, status: response.status, type, reason: '' }
  } catch (error) {
    const aborted = error && (error.name === 'AbortError' || error.name === 'TimeoutError')
    return { ok: false, status: 0, type: '', reason: aborted ? '请求超时' : '请求失败：' + String((error && error.message) || error) }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 图片地址是否真的能打开：必须 2xx 且 content-type 是 image/*。
 * 这一步挡掉的是「构造出来的死链」——Europe PMC 那一批全是 403/404，
 * Wikimedia 的 SVG 缩略图路径也常常返回 400 + HTML 错误页。
 */
export async function validateImageUrl(url, timeout = 12000) {
  return (await inspectImageUrl(url, timeout)).ok
}

async function getJson(url, timeout, tries = 2) {
  let lastError = null
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      return await httpGet(url, { timeout, json: true })
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)))
    }
  }
  throw lastError
}

/**
 * 领域词表：标题里出现这些概念时，用「具体主题词」检索，而不是照抄标题词。
 * 实测差别很大：标题词抓到的是「wearable → IoT 会议合影」这类噪声，
 * 换成「breast ultrasound」就能命中真实的乳腺超声图。
 */
const DOMAIN_QUERIES = [
  [/breast.*ultrasound|ultrasound.*breast/i, 'breast ultrasound'],
  [/macular degeneration|retina|fundus/i, 'macular degeneration'],
  [/chest x-?ray|tuberculosis|covid/i, 'chest x-ray'],
  [/radiotherapy|radiation therapy|imrt|proton/i, 'radiotherapy'],
  [/crispr|cas13|cas9/i, 'CRISPR'],
  [/triboelectric|graphene/i, 'graphene'],
  [/prosthe|bionic/i, 'prosthetic hand'],
  [/wearable|sensor|sensing/i, 'wearable sensor'],
  [/ecg|electrocardiogra/i, 'electrocardiogram'],
  [/ultrasound|sonograph/i, 'ultrasound scan'],
  [/mri|magnetic resonance/i, 'MRI scan'],
  [/pathology|histolog/i, 'histopathology'],
  [/deep learning|machine learning|neural network|artificial intelligence/i, 'artificial intelligence'],
]

/** 从标题/标签里抽出可检索的英文关键词，最多 3 个检索式。 */
export function imageSearchQueries(item) {
  const queries = []
  const push = (value) => {
    const clean = String(value || '')
      .replace(/[^a-zA-Z0-9\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (clean && clean.length >= 3 && !queries.includes(clean)) queries.push(clean)
  }
  const title0 = String(item.title || '')
  for (const [pattern, query] of DOMAIN_QUERIES) {
    if (pattern.test(title0)) push(query)
  }
  const tags = (item.tags || []).filter((tag) => /^[a-zA-Z0-9\s-]+$/.test(tag))
  if (tags.length) push(tags.slice(0, 2).join(' '))
  const title = String(item.title || '')
  const using = title.match(/\busing\s+([^.;]+)/i)
  if (using) push(using[1].split(/\s+/).slice(0, 4).join(' '))
  const tokens = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token && token.length > 2 && !STOPWORDS.has(token))
  if (tokens.length >= 2) push(tokens.slice(-3).join(' '))
  if (tokens.length >= 2) push(tokens.slice(0, 3).join(' '))
  return queries.slice(0, 3)
}

/* ---------- 2 级：Openverse（授权过滤） ---------- */

const LICENSE_OK = /^(cc0|cc[- ]?by(-sa)?\b|public domain|pd\b|pdm|by\b)/i

export function licenseAllowed(shortName) {
  const name = stripTags(shortName)
  if (!name) return false
  if (/\bnc\b|non[- ]?commercial|\bnd\b|no[- ]?deriv/i.test(name)) return false
  return LICENSE_OK.test(name)
}

export async function searchOpenverse(query, timeout = 20000, limit = 5, stats) {
  const api =
    'https://api.openverse.org/v1/images/?q=' +
    encodeURIComponent(query) +
    '&page_size=' +
    limit +
    '&license=cc0,pdm,by'
  const payload = await getJson(api, timeout, 3)
  const rows = []
  for (const result of (payload || {}).results || []) {
    const license = stripTags(result.license || '')
    if (!licenseAllowed(license) && license) continue
    const url = cleanImageUrl(result.url || '')
    if (!url) continue
    const tags = Array.isArray(result.tags)
      ? result.tags.map((tag) => (tag && tag.name) || tag).filter(Boolean).join(' ')
      : ''
    const row = {
      title: stripTags(result.title || '').slice(0, 80),
      tags,
      image: url,
      pageUrl: result.foreign_landing_url || result.detail_url || '',
      credit: stripTags(result.creator || '') || 'Openverse',
      license: license ? license.toUpperCase() : 'CC0 / 公有领域',
      licenseUrl: result.license_url || '',
      provider: 'openverse',
      licenseOk: true,
    }
    if (!candidateMatchesQuery(row, query)) {
      if (stats) stats.dropped += 1
      continue
    }
    rows.push(row)
  }
  return rows
}

/* ---------- 3 级：Wikimedia Commons（相关性过滤） ---------- */

/**
 * 检索词与文件标题的相关性：要求「有意义检索词」至少一半出现在标题里。
 * 只共享一个通用词（learning / patient / model）不算——实测搜 patient 会命中军队照片。
 */
export function titleMatchesQuery(title, query) {
  const normalize = (text) =>
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
  const queryTokens = normalize(query).filter((token) => token.length > 2 && !STOPWORDS.has(token))
  if (!queryTokens.length) return false
  const titleTokens = new Set(normalize(title))
  const hits = queryTokens.filter((token) => titleTokens.has(token)).length
  return hits / queryTokens.length >= 0.75
}

/* 论文里的图版：「Figure 3 from …」「Fig. 2」「Table 1」——这些是插图扫描件，
   跟检索词的关系完全取决于它出自哪篇文章，不能当配图。 */
const PAPER_FIGURE_TITLE = /^\s*(figure|fig\.?|table|scheme|plate|supplementary)\s*[0-9ivx]/i

/* 文件名式标题：DSC_0001、IMG_2043、…001.jpg —— 这类标题没有语义，只能退回标签判断。 */
const FILE_NAME_TITLE = /^[a-z]{1,10}[ _-]?\d{3,}([ _-]|$)|\.[a-z]{3,4}$/i

/**
 * 候选图与检索词的相关性。关键词只能判断「这张图被标注成什么」，判断不了
 * 图里画的是什么，所以这里宁可严一点：宁可没有图，也不把跑题的图塞进正文。
 *
 * 三道关：
 *   1. 论文图版直接拒（实测：搜 radiotherapy 命中「颈动脉体瘤」的病理切片，
 *      它的标题里确实有 radiotherapy，标签里也有 —— 关键词拦不住，只能按图版特征拦）；
 *   2. 标题像一条新闻/论文标题（实质词 > 8 个）就不算命中，那多半是「这张图
 *      顺带出现在了某篇报道里」；
 *   3. 有实质标题的，标题自己要说得清（检索词至少 3/4 出现在标题里）；
 *      标题只是文件名（DSC_0001 之类）的，才退回看标签。
 */
export function candidateMatchesQuery(candidate, query) {
  const normalize = (text) =>
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
  const title = stripTags(candidate.title)
  if (PAPER_FIGURE_TITLE.test(title)) return false

  const queryTokens = normalize(query).filter((token) => token.length > 2 && !STOPWORDS.has(token))
  if (!queryTokens.length) return false

  const titleTokens = normalize(title)
  const meaningful = titleTokens.filter((token) => token.length > 2 && !STOPWORDS.has(token))
  if (meaningful.length > 8) return false

  const descriptive = meaningful.length >= 2 && !FILE_NAME_TITLE.test(title)
  const haystack = new Set(descriptive ? titleTokens : normalize(candidate.tags))
  const hits = queryTokens.filter((token) => haystack.has(token)).length
  return hits / queryTokens.length >= 0.75
}

export async function searchCommons(query, timeout = 20000, limit = 6) {
  const api =
    'https://commons.wikimedia.org/w/api.php?action=query&generator=search' +
    '&gsrsearch=' +
    encodeURIComponent(query + ' filetype:bitmap') +
    '&gsrnamespace=6&gsrlimit=' +
    limit +
    '&prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=1200&format=json'
  const payload = await getJson(api, timeout, 2)
  const pages = (((payload || {}).query || {}).pages) || {}
  const rows = []
  for (const page of Object.values(pages)) {
    const info = ((page.imageinfo || [])[0]) || {}
    const meta = info.extmetadata || {}
    const license = stripTags((meta.LicenseShortName || {}).value)
    const mime = String(info.mime || '')
    const title = String(page.title || '').replace(/^File:/, '')
    if (!info.thumburl && !info.url) continue
    if (mime && !/^image\/(jpeg|png|webp)$/.test(mime)) continue
    if (!licenseAllowed(license)) continue
    if (!titleMatchesQuery(title, query)) continue
    rows.push({
      title,
      image: cleanImageUrl(info.thumburl || info.url),
      pageUrl: info.descriptionurl || 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(page.title || ''),
      credit: stripTags((meta.Artist || {}).value).slice(0, 80),
      license,
      licenseUrl: stripTags((meta.LicenseUrl || {}).value),
      provider: 'wikimedia-commons',
      licenseOk: true,
    })
  }
  return rows
}

/* ---------- 编排 ---------- */

/**
 * 按 1→2→3 级找一张能真实打开的图。trail 记录每一级为什么失败。
 */
export async function resolveItemImage(item, options = {}) {
  const timeout = options.timeout || 15000
  const skipValidation = options.skipValidation === true
  const row = {
    itemId: item.id,
    title: item.title,
    url: item.url,
    image: '',
    status: 'no_image',
    provider: '',
    credit: '',
    license: '',
    licenseUrl: '',
    pageUrl: '',
    creditRequired: false,
    suggestedQueries: imageSearchQueries(item),
    error: '',
    trail: [],
  }

  if (!item.url || !/^https?:/.test(String(item.url))) {
    row.status = 'bad_url'
    return row
  }

  const accept = async (candidate, note) => {
    if (!candidate.image) return false
    if (!skipValidation) {
      const ok = await validateImageUrl(candidate.image, Math.max(8000, Math.min(timeout, 15000)))
      if (!ok) {
        row.trail.push(note + '：地址打不开（' + cleanImageUrl(candidate.image).slice(0, 60) + '）')
        return false
      }
    }
    Object.assign(row, candidate, { status: candidate.status || 'ok', creditRequired: true })
    row.trail.push(note)
    return true
  }

  // 1 级：原文页 og:image
  try {
    const { image } = await fetchPageImage(item.url, timeout)
    if (image) {
      const ok = await accept(
        {
          image,
          status: 'ok',
          provider: 'source-page',
          pageUrl: item.url,
          credit: (item.sourceName || '原文') + ' 配图',
          license: '版权归原媒体',
          licenseUrl: '',
        },
        'og:image 命中',
      )
      if (ok) return row
    } else {
      row.trail.push('og:image 缺失或页面被拦截')
    }
  } catch (error) {
    row.trail.push('og:image 失败：' + String((error && error.message) || error))
  }

  // 2 级：Openverse（按授权 + 相关性过滤）
  for (const query of row.suggestedQueries) {
    try {
      const stats = { dropped: 0 }
      const candidates = await searchOpenverse(query, Math.max(timeout, 20000), 5, stats)
      let accepted = false
      for (const candidate of candidates.slice(0, 4)) {
        accepted = await accept(
          {
            image: candidate.image,
            status: 'ok_fallback',
            provider: candidate.provider,
            credit: candidate.credit,
            license: candidate.license,
            licenseUrl: candidate.licenseUrl,
            pageUrl: candidate.pageUrl,
          },
          'Openverse 命中：' + query + ' → ' + candidate.title.slice(0, 40),
        )
        if (accepted) break
      }
      if (accepted) return row
      row.trail.push(
        'Openverse 无相关结果：' + query + (stats.dropped ? '（相关性过滤掉 ' + stats.dropped + ' 张）' : ''),
      )
    } catch (error) {
      row.trail.push('Openverse 失败（' + query + '）：' + String((error && error.message) || error))
    }
  }

  // 3 级：Wikimedia Commons（相关性过滤）
  for (const query of row.suggestedQueries) {
    try {
      const candidates = await searchCommons(query, Math.max(timeout, 20000))
      let accepted = false
      for (const candidate of candidates.slice(0, 4)) {
        accepted = await accept(
          {
            image: candidate.image,
            status: 'ok_fallback',
            provider: candidate.provider,
            credit: candidate.credit,
            license: candidate.license,
            licenseUrl: candidate.licenseUrl,
            pageUrl: candidate.pageUrl,
          },
          'Commons 命中：' + query + ' → ' + candidate.title.slice(0, 40),
        )
        if (accepted) break
      }
      if (accepted) return row
      row.trail.push('Commons 无合适结果：' + query)
    } catch (error) {
      row.trail.push('Commons 失败（' + query + '）：' + String((error && error.message) || error))
    }
  }

  return row
}

/** 串行取图，避免同时对同一站点开太多连接。 */
export async function fetchImagesForItems(items, timeout = 15000, onProgress) {
  const results = []
  for (const item of items) {
    let row
    try {
      row = await resolveItemImage(item, { timeout })
    } catch (error) {
      row = {
        itemId: item.id,
        title: item.title,
        url: item.url,
        image: '',
        status: 'error',
        provider: '',
        credit: '',
        license: '',
        pageUrl: '',
        suggestedQueries: imageSearchQueries(item),
        error: String((error && error.message) || error),
        trail: [],
      }
    }
    results.push(row)
    if (onProgress) onProgress(row)
  }
  return results
}

/* ---------- 正文插入 ---------- */

export function countImages(markdown) {
  return (String(markdown || '').match(/!\[[^\]]*\]\([^)]+\)/g) || []).length
}

const PROVIDER_LABEL = {
  'source-page': '原文配图',
  'wikimedia-commons': 'Wikimedia Commons',
  openverse: 'Openverse',
  manual: '指定配图',
}

function imageBlock(image) {
  let label = PROVIDER_LABEL[image.provider] || image.provider || '来源'
  // Openverse 的结果经常直接指向 Wikimedia 的图床，标签跟着实际域名走，别写错来源
  if (image.provider === 'openverse' && /wikimedia\.org/i.test(String(image.image || ''))) label = 'Wikimedia Commons'
  const credit = [image.credit || '图片来源见下', image.license || '授权未标注', image.pageUrl || ''].filter(Boolean).join(' · ')
  const lines = ['![图：' + label + '](' + image.image + ')', '', '> 配图：' + credit]
  if (image.license && /^版权归原媒体/.test(String(image.license))) {
    lines.push('> 版权提醒：此图取自原文页面，版权归原媒体，正文使用需标注来源，发布前建议换成授权图。')
  }
  return lines.join('\n')
}

/**
 * 把一张图插进草稿正文：默认插在标题与导语之后（第一段引文或第一个 ## 之前）。
 * 幂等：同一地址已在正文里就跳过。
 */
export function insertImageBlock(markdown, image, options = {}) {
  const text = String(markdown || '')
  if (!image || !image.image) return { markdown: text, inserted: false, reason: 'no_image' }
  if (text.includes(image.image)) return { markdown: text, inserted: false, reason: 'already_present' }
  const block = imageBlock(image)
  if (options.position === 'end') {
    return { markdown: text.replace(/\s*$/, '') + '\n\n' + block + '\n', inserted: true }
  }
  const lines = text.split('\n')
  let insertAt = lines.length
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    // 跳过标题和已有的导语引文块
    if (index === 0 && /^#\s/.test(line)) continue
    if (!line) continue
    if (/^>/.test(line)) continue
    insertAt = index
    break
  }
  const head = lines.slice(0, insertAt).join('\n').replace(/\s*$/, '')
  const tail = lines.slice(insertAt).join('\n')
  return { markdown: head + '\n\n' + block + '\n\n' + tail, inserted: true }
}
