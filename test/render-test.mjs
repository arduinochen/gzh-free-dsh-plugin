/**
 * Client 半部无头自测：不安装 React，用 stub 加载 lazy-CJS 工厂，
 * 验证 6 套主题渲染、平台红线校验与审核清单逻辑。
 * 用法：node test/render-test.mjs
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const code = await readFile(join(here, '..', 'client.js'), 'utf8')

let definition = null
globalThis.window = {
  __ModuleLoader__: {
    load(input) {
      definition = input
    },
  },
  localStorage: { getItem: () => null, setItem: () => {} },
}
globalThis.document = { createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} } }
try { Object.defineProperty(globalThis, 'navigator', { value: { clipboard: null }, configurable: true }) } catch { /* node 24 只读 navigator */ }

class Component {
  constructor(props) {
    this.props = props
    this.state = {}
  }
}
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Component,
  useState: (value) => [value, () => {}],
  useMemo: (fn) => fn(),
  useEffect: () => {},
  useRef: () => ({ current: null }),
}

const requireStub = (name) => {
  if (name === 'react') return React
  throw new Error('unexpected require: ' + name)
}

// 执行 bundle：只注册工厂，不物化
new Function('window', code)(globalThis.window)
if (!definition) throw new Error('bundle did not register a module factory')
if (definition.id !== '@local/dsh-medtech-radar') throw new Error('unexpected module id: ' + definition.id)

const module = definition.factory(requireStub)
const api = module.__test
if (!api) throw new Error('missing __test exports')
if (typeof module.apply !== 'function') throw new Error('missing apply')

let failures = 0
const check = (label, condition, detail) => {
  if (condition) {
    console.log('  ok   ' + label)
  } else {
    failures += 1
    console.log('  FAIL ' + label + (detail ? ' — ' + detail : ''))
  }
}

console.log('module:', definition.id)
console.log('themes:', api.THEMES.map((theme) => theme.id).join(', '))
check('九套主题', api.THEMES.length >= 9, 'themes=' + api.THEMES.length)

const md = api.SAMPLE_MD
check('示例文章非空', typeof md === 'string' && md.length > 200)

const parsed = api.parseMarkdown(md)
check('解析出标题', Boolean(parsed.title), parsed.title)
check('解析出章节', parsed.sections.length >= 4, 'sections=' + parsed.sections.length)
check('解析出引言', Boolean(parsed.intro))

for (const theme of api.THEMES) {
  const result = api.renderArticle(md, { theme: theme.id, author: '甲木' })
  const html = result.html
  check(theme.id + ' · 容器', html.startsWith('<section style="'))
  check(theme.id + ' · leaf 包裹', result.report.leafCount > 20, 'leaf=' + result.report.leafCount)
  check(theme.id + ' · 无红线错误', result.report.errors.length === 0, result.report.errors.join(';'))
  check(theme.id + ' · 有封面与 CTA', html.includes('THANKS') || html.includes('END') || html.includes('完'))
  check(theme.id + ' · 无 div/class', !/<div[\s>]/.test(html) && !/\sclass\s*=/.test(html))
}

// 结构覆盖：列表、表格、代码、图片、分割线、有序列表
const rich = [
  '# 标题',
  '',
  '> 引言金句',
  '',
  '## 章节一',
  '',
  '正文 **加粗** ==高亮== ++下划线++ ~~荧光~~ `code`。',
  '',
  '- 列表一',
  '- 列表二',
  '',
  '1. 第一步',
  '2. 第二步',
  '',
  '| 指标 | 数值 |',
  '| --- | --- |',
  '| 准确率 | 93.5% |',
  '',
  '```js',
  'const a = 1',
  '```',
  '',
  '![示意图](https://example.com/a.png)',
  '',
  '---',
  '',
  '## 章节二',
  '',
  '结尾段落。',
].join('\n')

const richResult = api.renderArticle(rich, { theme: 'moyu-green' })
check('表格渲染', richResult.html.includes('<table'))
check('代码块渲染', richResult.html.includes('const a = 1'))
check('图片渲染', richResult.html.includes('<img src="https://example.com/a.png"'))
check('章节自动编号', /leaf="">0\d</.test(richResult.html) && richResult.html.includes('LAST'))

const checks = api.reviewChecks('## 标题\n\n【待补：数据】\n\n- [Nature](https://nature.com)', api.renderArticle('## 标题', { theme: 'moyu-green' }).html)
check('审核清单 6 项', checks.length === 6)
check('审核清单能识别待补', checks.some((row) => row.label === '待补占位' && row.ok === false))
check('审核清单能识别来源', checks.some((row) => row.label === '来源引用' && row.ok === true))

// apply 在假 ctx 上注册右侧栏 tab 类型与正文/标题槽
const registered = []
const services = {
  register: (definition) => {
    registered.push({ registration: 'tab-type', ...definition })
    return () => {}
  },
}
const eagerInject = (deps, cb) => {
  cb({ get: (name) => (name === 'sidebarRightTabs' ? services : undefined) })
  return { dispose: () => {} }
}
const fakeCtx = {
  inject: eagerInject,
  slots: {
    inject: (name, fn) => {
      fn()
      return () => {}
    },
    register: (options) => {
      registered.push(options)
      return () => {}
    },
  },
  effect: (fn) => {
    fn()
  },
}
module.apply(fakeCtx)
check('注册右侧栏 tab 类型', registered.some((row) => row.registration === 'tab-type' && row.id === 'dsh-medtech-radar:panel' && row.kind === 'medtech-radar'))
check('注册右侧栏 tab 正文', registered.some((row) => row.name === 'sidebar.right.pane.tab' && row.key === 'dsh-medtech-radar:panel'))
check('注册右侧栏 tab 标题', registered.some((row) => row.name === 'sidebar.right.pane.tab.title' && row.key === 'dsh-medtech-radar:panel'))
check('注册 guide 行', registered.some((row) => row.guide && row.guide.some((g) => g.id === 'medtech-radar')))

// 回归：链接转换 / 条数不含结尾 / 不重复 PART / 标题自带序号去重
const regress = [
  '# 2026.11.30 速看：测试',
  '',
  '> 导语一句。',
  '',
  '## 一｜第一条新闻',
  '',
  '正文里有链接：[PubMed](https://pubmed.ncbi.nlm.nih.gov/43099799/)。',
  '',
  '## 二｜第二条新闻',
  '',
  '正文二。',
  '',
  '## 写在最后',
  '',
  '收尾。',
  '',
  '### 参考来源',
  '',
  '- [PubMed](https://pubmed.ncbi.nlm.nih.gov/43099892/)',
].join('\n')

const daily = api.renderArticle(regress, { theme: 'daily-brief' })
check('链接转成 <a>', /<a href="https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/43099799\/"/.test(daily.html))
check('正文不残留 markdown 链接', !daily.html.includes('[PubMed]('))
check('条数按正文条目计（2 条）', daily.html.includes('2 条'), daily.html.match(/\d+ 字 · [^<]*条/)?.[0])
const moyu = api.renderArticle(regress, { theme: 'moyu-green' })
check('不重复渲染 PART 标签', !moyu.html.includes('>PART<') || (moyu.html.match(/>PART</g) || []).length <= 1)
check('标题自带序号被剥掉', moyu.html.includes('第一条新闻') && !moyu.html.includes('一｜第一条新闻'))

console.log(failures === 0 ? '\nALL CHECKS PASSED' : '\n' + failures + ' CHECK(S) FAILED')
if (failures > 0) process.exit(1)
