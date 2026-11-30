/**
 * 中文翻译：把英文标题 / 摘要 / 结论译成中文，供人工审查时快速判断。
 *
 * 走 DSH 的 llm 服务（`ctx.llm.stream`），使用插件配置里的 provider/model；
 * 拿不到 llm 服务、模型报错或超时，都会安静地退回英文原文，不阻塞采集与审查。
 * 译文只用于「看得懂」，正式成稿的中文表达由编辑或 Agent 重写。
 */

const SYSTEM_PROMPT =
  '你是医学科技媒体的中文编辑。把用户给出的 JSON 字符串数组逐条译成简体中文：' +
  '标题保留专有名词与缩写（如 BCI、mRNA、FGFR2），句子简洁、不要扩写、不要加评论。' +
  '只输出一个 JSON 字符串数组，长度与输入一致，不要 markdown 代码块，不要解释。'

function parseJsonArray(text) {
  const raw = String(text || '').trim()
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(raw.slice(start, end + 1))
      if (Array.isArray(parsed)) return parsed.map((value) => (typeof value === 'string' ? value : ''))
    } catch {
      /* 落到下面的逐行兜底 */
    }
  }
  return raw
    .split('\n')
    .map((line) => line.replace(/^\s*[-*\d.、）)]+\s*/, '').replace(/^["'\[]|["'\],]+$/g, '').trim())
    .filter(Boolean)
}

export function createTranslator(ctx, config) {
  const enabled = config.translate !== false
  const provider = config.translateProvider || 'deepseek-account'
  const model = config.translateModel || 'deepseek-flash'
  const timeoutMs = Math.max(5000, Number(config.translateTimeoutMs) || 30000)

  const llm = () => {
    try {
      return ctx.get ? ctx.get('llm') : undefined
    } catch {
      return undefined
    }
  }

  const stats = { calls: 0, failed: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }

  return {
    enabled,
    provider,
    model,
    stats() {
      return Object.assign({}, stats)
    },
    /** 批量翻译；失败返回 null，调用方保留原文。 */
    async translate(texts) {
      if (!enabled) return null
      const inputs = (texts || []).map((value) => String(value || '').slice(0, 1600))
      if (!inputs.some((value) => value.trim())) return inputs.map(() => '')
      const service = llm()
      if (!service || typeof service.stream !== 'function') return null

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      let output = ''
      try {
        const options = {
          provider,
          model,
          system: SYSTEM_PROMPT,
          messages: [
            {
              id: 'medtech-translate-' + Date.now(),
              role: 'user',
              content: [{ type: 'text', text: JSON.stringify(inputs) }],
              source: { kind: 'plugin', plugin: 'dsh-medtech-radar' },
            },
          ],
          maxTokens: 2000,
          temperature: 0.2,
          signal: controller.signal,
        }
        for await (const chunk of service.stream(options)) {
          if (chunk.type === 'text-delta') output += chunk.text
          if (chunk.type === 'usage' && chunk.usage) {
            stats.inputTokens += Number(chunk.usage.inputTokens || 0)
            stats.outputTokens += Number(chunk.usage.outputTokens || 0)
            stats.cacheReadTokens += Number(chunk.usage.cacheReadTokens || 0)
          }
          if (chunk.type === 'finish' && chunk.reason === 'error') throw new Error('模型返回错误')
        }
        stats.calls += 1
      } catch {
        stats.failed += 1
        return null
      } finally {
        clearTimeout(timer)
      }
      const parsed = parseJsonArray(output)
      if (!parsed.length) return null
      return inputs.map((fallback, index) => (parsed[index] && parsed[index].trim() ? parsed[index].trim() : fallback))
    },
  }
}
