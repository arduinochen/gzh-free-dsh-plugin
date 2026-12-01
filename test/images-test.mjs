/**
 * 配图链路的离线单测（不联网）：授权过滤、检索词抽取、URL 清洗。
 * 联网部分（og:image / Europe PMC / Commons）靠 medtech_fetch_images 手动验证。
 */
import assert from 'node:assert/strict'
import { imageSearchQueries, licenseAllowed, cleanImageUrl, resolveItemImage, titleMatchesQuery, candidateMatchesQuery, inspectImageUrl, insertImageBlock, countImages } from '../lib/images.js'

let pass = 0
const ok = (name) => {
  pass += 1
  console.log('  ok   ' + name)
}

// 1. 授权白名单：可商用的才放行
for (const license of ['CC0', 'Public domain', 'CC BY 4.0', 'CC BY-SA 4.0', 'PDM 1.0']) {
  assert.equal(licenseAllowed(license), true, license + ' 应放行')
}
ok('可商用授权放行（CC0 / PD / CC BY / CC BY-SA）')

for (const license of ['CC BY-NC-ND 4.0', 'by-nc 2.0', 'GFDL 1.2', 'CC BY-ND 4.0', '']) {
  assert.equal(licenseAllowed(license), false, license + ' 应拦截')
}
ok('非商用授权与空授权拦截')

// 2. 检索词：标签优先，其次 using 之后的技术词，最后标题首尾三词
const crispr = {
  title: 'Amplification-Free On-Site Rapid Detection of Hendra Virus Using CRISPR and Field-Effect Transistors',
  tags: ['crispr'],
}
const crisprQueries = imageSearchQueries(crispr)
assert.equal(crisprQueries[0].toLowerCase(), 'crispr')
assert.ok(!crisprQueries.includes('')) 
ok('领域词优先进入检索词')

const amd = {
  title: 'Augmented reality-based visual aid improves visual function in age-related macular degeneration',
  tags: [],
}
const amdQueries = imageSearchQueries(amd)
assert.ok(amdQueries.some((query) => /macular degeneration/i.test(query)), '领域词/标题词应进检索式：' + JSON.stringify(amdQueries))
ok('标题尾词进入检索式')

assert.ok(imageSearchQueries({ title: 'x', tags: [] }).length <= 3)
ok('检索式最多 3 个')

// 3. URL 清洗：去掉 Commons 的 utm 参数
assert.equal(
  cleanImageUrl('https://thumb.wikimedia.org/a/b/c.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo'),
  'https://thumb.wikimedia.org/a/b/c.jpg',
)
ok('图片地址去 utm')

// 4. 无 URL 的素材直接退回 bad_url，不发网络请求
const bad = await resolveItemImage({ id: 'x', title: 't', url: '' })
assert.equal(bad.status, 'bad_url')
assert.equal(bad.image, '')
ok('空 URL 直接标 bad_url')

// 5. Commons 相关性：只共享一个通用词不算命中
const relevance = [
  ['machine learning patient', 'Learning to lift 121814-A-TU438-001.jpg', false],
  ['macular degeneration', 'Eye disease simulation, age-related macular degeneration.jpg', true],
  ['deep learning', 'Deep Learning.jpg', true],
  ['crispr', 'Cas13.png', false],
]
for (const [query, title, expected] of relevance) {
  assert.equal(titleMatchesQuery(title, query), expected, query + ' vs ' + title)
}
ok('Commons 相关性过滤（挡掉噪声图）')

// 6. 图片插入：插在导语后、可重复调用（幂等）
const base = '# 标题\n\n> 导语一句。\n\n## 第一节\n\n正文。\n'
const image = { image: 'https://example.com/a.jpg', provider: 'openverse', credit: 'Jane', license: 'CC0', pageUrl: 'https://example.com/p' }
const once = insertImageBlock(base, image)
assert.equal(once.inserted, true)
assert.ok(once.markdown.indexOf('![图：Openverse](https://example.com/a.jpg)') > once.markdown.indexOf('> 导语一句。'))
assert.equal(countImages(once.markdown), 1)
const twice = insertImageBlock(once.markdown, image)
assert.equal(twice.inserted, false)
assert.equal(twice.reason, 'already_present')
ok('图片插入位置正确且幂等')

const ended = insertImageBlock(base, image, { position: 'end' })
assert.ok(ended.markdown.trim().endsWith('https://example.com/p'))
ok('position=end 插到文末')

const noImage = insertImageBlock(base, { image: '' })
assert.equal(noImage.inserted, false)
ok('空地址不插入')

// 7. Openverse 相关性：标题/标签里没有检索词就不能用
const ovCases = [
  // 实测翻车案例：搜 radiotherapy 命中颈动脉体瘤的病理切片（标题里还真有 radiotherapy）
  [{ title: "Figure 3 from 'Bilateral Carotid Paraganglioma: Surgery and Radiotherapy'", tags: 'carotid radiotherapy tumor' }, 'radiotherapy', false],
  [{ title: 'Radiotherapy treatment room', tags: '' }, 'radiotherapy', true],
  // 标题是文件名、但标签对得上：仍然可用
  [{ title: 'DSC_0001', tags: 'radiotherapy linear accelerator' }, 'radiotherapy', true],
  // 只共享一个词（learning），另一个（machine）没有 → 不算命中
  [{ title: 'Learning to lift 121814-A-TU438-001.jpg', tags: '' }, 'machine learning patient', false],
  [{ title: 'Sleep hypnogram', tags: 'sleep stages' }, 'sleep', true],
  // 新闻式长标题：这张图只是被报道顺带带上，不算命中
  [{ title: 'Judge defers decision on Neon Roberts radiotherapy case until 18 December', tags: 'radiotherapy court' }, 'radiotherapy', false],
]
for (const [candidate, query, expected] of ovCases) {
  assert.equal(candidateMatchesQuery(candidate, query), expected, query + ' vs ' + candidate.title)
}
ok('Openverse 相关性过滤（挡掉跑题图）')

// 8. 地址体检：非 http(s) 不发请求直接拒，且带原因
const badUrl = await inspectImageUrl('not-a-url')
assert.equal(badUrl.ok, false)
assert.match(badUrl.reason, /http/)
ok('非 http(s) 地址直接拒并说明原因')

const fileUrl = await inspectImageUrl('file:///tmp/a.jpg')
assert.equal(fileUrl.ok, false)
ok('file:// 不走网络，直接判不可用')

console.log('\nALL IMAGE CHECKS PASSED (' + pass + ')')
