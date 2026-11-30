/**
 * 中文「AI 味」检测器 —— 把 Humanizer-zh（github.com/op7418/Humanizer-zh）
 * 的 31 条模式落成可运行规则。
 *
 * 定位：这是**检查线索**，不是词语黑名单，也不判定作者身份。命中只代表
 * 「这里可能空泛/重复/模板化」，最终由人看上下文决定改不改——和 Humanizer
 * 原文的编辑约束一致。
 *
 * 评分：100 起扣，每条规则最多计 3 次，按权重扣分。分数仅表示规则命中情况，
 * 不判定作者身份、事实质量或是否可发布。
 */

const RULES = [
  { id: 'A1', label: '假对比（不是 X 而是 Y）', weight: 2, re: /(不是[^。！？\n]{1,24}[，,]\s*而是)|(不仅[^。！？\n]{1,24}更是)|(不只是[^。！？\n]{1,24}更是)|(不在[^。！？\n]{0,20}而在)/g, advice: '直接说事实，删掉被否定的那一半' },
  { id: 'A4', label: '起跑式铺垫', weight: 2, re: /让我们(深入|看看|一起)|接下来(我们|来看)|以下是你(需要|必须)知道的|本文将深入|在这篇文章(中|里)|先说结论/g, advice: '删掉预告句，直接从事实开始' },
  { id: 'A5', label: '与假想敌辩论', weight: 1, re: /不要误会|我并不是在|有人可能会说|你可能会问|需要说明的是/g, advice: '没有具体反对意见就删掉自我辩护' },
  { id: 'B8', label: '破折号当万能连接', weight: 1, unit: 'dash', advice: '一段里两次以上破折号，改成正常分句' },
  { id: 'B9', label: '限定词堆叠', weight: 1, re: /也许可能|可能或许|在一定程度上可能|或许可能|似乎可能/g, advice: '同一层不确定只留一个限定词' },
  { id: 'C12', label: 'AI 高频词', weight: 1, re: /赋能|至关重要|深入探讨|无缝|闭环(?!反馈)|助力|加持|底层逻辑|生态位|全方位|多维度|降本增效|痛点|组合拳|护城河/g, advice: '换成人话：具体做了什么、帮谁省了多少' },
  { id: 'C13', label: '意义拔高', weight: 2, re: /标志着|里程碑|新时代|新篇章|翻开.{0,6}一页|重新定义/g, advice: '删掉时代叙事，保留具体进展' },
  { id: 'C15', label: '句尾补充式拔高', weight: 2, re: /彰显了|体现了.{0,8}(追求|实力|价值|担当)|折射出|见证了.{0,8}(时代|趋势)/g, advice: '删掉尾巴；有真实目的就写目的' },
  { id: 'C16', label: '宣传语', weight: 1, re: /堪称|不容错过|梦想(天堂|之地)|教科书级|天花板|颠覆想象/g, advice: '把评价留给读者，保留可验证的特征' },
  { id: 'C17', label: '借权威', weight: 2, re: /(专家|业内|业界|研究者|学者)(普遍)?(认为|指出|表示)|有研究表明(?!.*(?:doi|https|期刊|杂志|Nature|Lancet))/g, advice: '没有实名信源就保留「有人」「据称」的含糊度，别升级成定论' },
  { id: 'D20', label: '装饰性标题', weight: 1, re: /^#{1,3}\s*[🚀🔥💡✨📌🎯⭐️]/m, advice: '标题去掉 emoji' },
  { id: 'E22', label: '客服腔', weight: 2, re: /好问题|希望(这|它)对(你|您)有(所)?帮助|如果你需要[，,]我(可以|来)|有任何问题(随时)?(联系|告诉)我/g, advice: '删掉问候与客套，保留信息' },
  { id: 'E23', label: '免责套话', weight: 2, re: /值得注意的是|值得一提的是|需要指出的是|不可否认/g, advice: '直接说那件事，或用「但是」' },
  { id: 'F26', label: '层叠的「的」', weight: 1, re: /的[^。，！？\n]{0,10}的[^。，！？\n]{0,10}的/g, advice: '拆成一个短句 + 一个定语' },
  { id: 'F27', label: '「进行＋动词」', weight: 1, re: /进行.{1,6}(测试|优化|分析|调整|评估|研究|讨论|检查|验证)/g, advice: '直接用动词：测试、优化、检查' },
  { id: 'F28', label: '被字句堆叠', weight: 1, re: /被[^。！？\n]{0,14}被/g, advice: '换主动句；施事者不明就保留被动' },
  { id: 'F29', label: '四字词排比', weight: 1, re: /稳定可靠|快速响应|易于维护|高效便捷|安全可靠|全面提升|持续优化|深度融合/g, advice: '换成具体状态或数字' },
  { id: 'F30', label: '「随着……的发展」式开头', weight: 1, re: /随着[^。！？\n]{0,20}(发展|进步|普及)|在[^。！？\n]{0,12}的背景下/g, advice: '背景没有新信息就删掉' },
  { id: 'F31', label: '套话收尾', weight: 2, re: /总而言之|综上所述|让我们拭目以待|未来可期|期待更多(可能|精彩)|共同见证/g, advice: '用一句有信息量的判断收尾' },
  { id: 'G32', label: '空泛总结', weight: 1, re: /总的来说|总体而言|可以说|不难看出|由此可见/g, advice: '删掉过渡，直接给下一段事实' },
  { id: 'C18', label: '伪深度开头', weight: 2, re: /真正(让我|值得|重要)的(是|不在于)|说到底是|归根结底/g, advice: '把「真正」删掉，直接说那件事' },
  { id: 'A3', label: '「而不是」式对比', weight: 1, re: /而不是[^。！？\n]{0,24}/g, advice: '只有两部分都成立且读者真会混淆时才保留；否则直接说结论' },
  { id: 'C19', label: '概括拔高（这类/这种…）', weight: 2, re: /这类(进展|趋势|叙事|故事)|这种(进展|趋势|叙事)|常常落在[^。！？\n]{0,10}上/g, advice: '别用「这类」把几条特例概括成规律；要么点名，要么删掉' },
  { id: 'E24', label: '数字收尾套路', weight: 1, re: /可以记住|值得记住的?两?个数字|记住这(两|几)个数字/g, advice: '挑数字要给标准（最硬的结果/最反直觉的数据），别随手点两个' },
  { id: 'H1', label: '模板化小标题', weight: 2, unit: 'template', advice: '每节都用同一个提示词，会让文章像表格；把判断写进正文，或把小标题换成具体问题' },
]

/** 去掉代码、URL、HTML，避免把技术内容当成 AI 味。 */
function sanitize(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<[^>]+>/g, ' ')
}

function contextAround(text, index, length) {
  const start = Math.max(0, index - 10)
  const end = Math.min(text.length, index + length + 10)
  return text.slice(start, end).replace(/\s+/g, ' ').trim()
}

function shortSentences(text) {
  const prose = text
    .split(/\n+/)
    .filter((line) => !/^\s*(#|[-*]\s|\|)/.test(line) && !/doi|https?:\/\//i.test(line))
    .join('\n')
  const parts = prose
    .split(/(?<=[。！？!?])/)
    .map((row) => row.trim())
    .filter(Boolean)
  let count = 0
  let streak = 0
  const hits = []
  for (const sentence of parts) {
    if (sentence.replace(/[^\u4e00-\u9fff]/g, '').length <= 6) {
      streak += 1
      if (streak >= 3) {
        count += 1
        if (hits.length < 2) hits.push(sentence)
      }
    } else {
      streak = 0
    }
  }
  return { count, hits }
}

export function detectAiTells(markdown) {
  const text = sanitize(markdown)
  const chars = text.replace(/\s+/g, '').length
  const hits = []
  let penalty = 0
  let total = 0

  for (const rule of RULES) {
    if (rule.unit === 'dash') {
      const dashes = (text.match(/——/g) || []).length
      const occurrences = Math.floor(dashes / 2)
      if (occurrences > 0) {
        const capped = Math.min(occurrences, 3)
        total += occurrences
        penalty += rule.weight * capped
        hits.push({ id: rule.id, label: rule.label, weight: rule.weight, count: occurrences, quote: '—— × ' + dashes, advice: rule.advice })
      }
      continue
    }
    if (!rule.re) continue
    let match
    let count = 0
    const samples = []
    rule.re.lastIndex = 0
    while ((match = rule.re.exec(text)) !== null) {
      count += 1
      if (samples.length < 2) samples.push(contextAround(text, match.index, String(match[0]).length))
      if (count > 20) break
    }
    if (count === 0) continue
    total += count
    penalty += rule.weight * Math.min(count, 3)
    hits.push({ id: rule.id, label: rule.label, weight: rule.weight, count, quote: samples[0] || '', advice: rule.advice })
  }

  const short = shortSentences(text)
  if (short.count > 0) {
    total += short.count
    penalty += 1 * Math.min(short.count, 3)
    hits.push({ id: 'A2', label: '戏剧性碎片', weight: 1, count: short.count, quote: short.hits[0] || '', advice: '把同一意思的碎片合成一句' })
  }

  const templateHits = (text.match(/^>?\s*(为什么值得看|划重点|一句话总结|核心结论|值得关注)[：:]/gm) || []).length
  if (templateHits >= 4) {
    total += templateHits
    penalty += 2 * Math.min(templateHits, 3)
    hits.push({ id: 'H1', label: '模板化小标题', weight: 2, count: templateHits, quote: '同一个提示词用了 ' + templateHits + ' 次', advice: '把判断写进正文，或换成具体问题' })
  }

  const boldPairs = (text.match(/\*\*[^*]+\*\*/g) || []).length
  if (boldPairs >= 8) {
    total += 1
    penalty += 1
    hits.push({ id: 'D19', label: '粗体当装饰', weight: 1, count: boldPairs, quote: '**粗体** × ' + boldPairs, advice: '只保留跳读需要的重点' })
  }

  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)))
  const level = score >= 85 ? '风格规则命中较少' : score >= 70 ? '部分表达待复核' : score >= 50 ? '多处表达待复核' : '建议通读复核'
  hits.sort((a, b) => b.weight - a.weight || b.count - a.count)
  const density = chars > 0 ? Math.round((total / chars) * 1000 * 10) / 10 : 0
  return {
    score,
    level,
    chars,
    total,
    density,
    hits: hits.slice(0, 20),
    summary:
      '风格参考 ' + score + ' 分（' + level + '）· 命中 ' + total + ' 处 · 每千字 ' + density + ' 处；分数不代表事实准确、作者身份或发布质量',
  }
}
