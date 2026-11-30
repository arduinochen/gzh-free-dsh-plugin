/**
 * Client half of `@local/dsh-medtech-radar` — MedTech Radar 工作台.
 *
 * 落位：`sidebar.panellist`（左侧栏图标）+ `main`（keyed，key='radar'）全局面板。
 * 形态：纯 JS lazy-CJS 工厂，不携带 React、无构建步骤，只 `require('react')`。
 *
 * 八个模块：信源管理 / 实时资讯 / 热点雷达 / 选题中心 / 深度调研 / 文章创作 /
 * 文章管理 / 运营分析。数据来自 Host 侧 `/medtech-radar/api`；文章排版引擎按
 * gzh-design-skill 的规则实现（内联样式 + <span leaf=""> + 平台红线校验，6 套主题）。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-medtech-radar',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useMemo, useEffect, useRef } = React

    const PANEL_ID = 'radar'
    const PANEL_LABEL = 'MedTech Radar'
    const API = '/medtech-radar/api'
    const STORE_KEY = 'dsh-medtech-radar.ui.v1'

    const escapeHtml = (value) =>
      String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')

    const leaf = (text) => '<span leaf="">' + text + '</span>'

    /** 把裸文本节点包进 <span leaf="">，已生成的标签保持原样。 */
    function wrapLeaf(html) {
      const pieces = String(html).split(/(<[^>]+>)/)
      let out = ''
      for (const piece of pieces) {
        if (!piece) continue
        if (piece.charAt(0) === '<') out += piece
        else if (!piece.trim()) out += piece
        else out += leaf(piece)
      }
      return out
    }

    /** 三连按钮用的内联 SVG 图标（微信支持 svg，颜色写死避免 currentColor 失效）。 */
    function iconSvg(name, color) {
      const open =
        '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="' +
        color +
        '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:block;margin:0 auto;">'
      if (name === 'like') {
        return open + '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>'
      }
      if (name === 'share') {
        return open + '<path d="M4 18v-4a8 8 0 0 1 8-8h8"/><polyline points="16 2 20 6 16 10"/></svg>'
      }
      return open + '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
    }

    /**
     * 行内标记 → 主题化的内联样式。
     * 支持 **加粗** / ==高亮== / ++下划线++ / ~~荧光笔~~ / `<code>` / <u>下划线</u>
     */
    function inline(raw, T) {
      const underTags = []
      let text = String(raw == null ? '' : raw)
      text = text.replace(/<u>([\s\S]*?)<\/u>/gi, (_m, inner) => {
        underTags.push(inner)
        return '\u0001' + (underTags.length - 1) + '\u0001'
      })
      text = escapeHtml(text)

      const codes = []
      text = text.replace(/`([^`]+)`/g, (_m, inner) => {
        codes.push(inner)
        return '\u0002' + (codes.length - 1) + '\u0002'
      })

      // Protect links from emphasis parsing; never emit active non-HTTP URLs.
      const links = []
      text = text.replace(/\[([^\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))+)\)/g, (_m, label, url) => {
        const safe = /^https?:\/\//i.test(url)
        const href = url.replace(/"/g, '&quot;').replace(/'/g, '&#39;')
        links.push(safe ? '<a href="' + href + '" style="color:inherit;text-decoration:underline;word-break:break-all;">' + label + '</a>' : label)
        return '\u0003' + (links.length - 1) + '\u0003'
      })

      text = text.replace(/\*\*([^*]+)\*\*/g, (_m, inner) => T.bold(inner))
      text = text.replace(/==([^=\n]+)==/g, (_m, inner) => T.hl(inner))
      text = text.replace(/~~([^~\n]+)~~/g, (_m, inner) => T.mark(inner))
      text = text.replace(/\+\+([^+\n]+)\+\+/g, (_m, inner) => T.underline(inner))

      text = text.replace(/\u0002(\d+)\u0002/g, (_m, i) => T.codeTag(codes[Number(i)] || ''))
      text = text.replace(/\u0001(\d+)\u0001/g, (_m, i) => T.underline(escapeHtml(underTags[Number(i)] || '')))
      text = text.replace(/\u0003(\d+)\u0003/g, (_m, i) => links[Number(i)] || '')
      return wrapLeaf(text)
    }

    const FONT_SANS =
      "-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif"
    const FONT_SERIF = "'Noto Serif SC',Georgia,'Times New Roman',serif"
    const FONT_MONO = "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace"

    function pad2(value) {
      return String(value).padStart(2, '0')
    }

    function formatDate(date) {
      const d = date || new Date()
      return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate())
    }

    const EN_KEYWORDS = [
      [/(前言|开篇|序|写在前面)/, 'INTRO'],
      [/(总结|结语|写在最后|尾声|后记)/, 'SUMMARY'],
      [/(教程|指南|方法|步骤|实操|怎么)/, 'GUIDE'],
      [/(实测|测试|测评|上手)/, 'TEST'],
      [/(思考|观点|看法|判断|洞察)/, 'THOUGHTS'],
      [/(案例|实战|复盘)/, 'CASE'],
      [/(数据|报告|指标|统计)/, 'DATA'],
      [/(架构|设计|原理|系统)/, 'ARCHITECTURE'],
      [/(工具|清单|盘点|推荐)/, 'TOOLKIT'],
      [/(心得|手记|随笔|记录)/, 'NOTES'],
      [/(为什么|如何|怎样)/, 'WHY'],
    ]

    function englishLabel(title) {
      const text = String(title || '')
      for (const [pattern, label] of EN_KEYWORDS) {
        if (pattern.test(text)) return label
      }
      // 没有匹配的类型就不输出标签：主题里原先默认写 'PART'，会在每节重复出现
      return ''
    }

    /* ============================================================
       Markdown 解析
       ============================================================ */

    const HEADING = /^(#{1,6})\s+(.*)$/
    const FENCE = /^```(.*)$/
    const TABLE_SEP = /^\|?[\s:|-]+\|?$/

    function parseMarkdown(source) {
      const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n')
      const doc = { title: '', intro: null, lead: [], sections: [] }
      let bucket = doc.lead
      let i = 0

      const pushParagraph = (buffer) => {
        if (!buffer.length) return
        bucket.push({ type: 'p', text: buffer.join(' ') })
      }

      while (i < lines.length) {
        const line = lines[i]
        const trimmed = line.trim()

        if (!trimmed) {
          i += 1
          continue
        }

        // 围栏代码块
        const fence = trimmed.match(FENCE)
        if (fence) {
          const code = []
          i += 1
          while (i < lines.length && !/^```/.test(lines[i].trim())) {
            code.push(lines[i])
            i += 1
          }
          i += 1
          bucket.push({ type: 'code', lang: (fence[1] || '').trim(), code: code.join('\n') })
          continue
        }

        // 标题
        const heading = trimmed.match(HEADING)
        if (heading) {
          const level = heading[1].length
          const text = heading[2].trim()
          if (level === 1 && !doc.title) {
            doc.title = text
            i += 1
            continue
          }
          if (level === 2) {
            // 主题已渲染 01/PART 编号，正文标题若自带「一｜」会重复，先剥掉
            const cleanText = text.replace(/^[一二三四五六七八九十百]+\s*[、.．·｜|:：)）]\s*/, '')
            const section = { title: cleanText || text, en: englishLabel(cleanText || text), enOverride: '', blocks: [] }
            doc.sections.push(section)
            bucket = section.blocks
            i += 1
            continue
          }
          if (level >= 3) {
            bucket.push({ type: 'h3', text })
            i += 1
            continue
          }
          doc.title = doc.title || text
          i += 1
          continue
        }

        // 分割线
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
          bucket.push({ type: 'hr' })
          i += 1
          continue
        }

        // 图片（独占一行）
        const imageOnly = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/)
        if (imageOnly) {
          bucket.push({ type: 'img', alt: imageOnly[1], src: imageOnly[2] })
          i += 1
          continue
        }

        // 表格
        if (/^\|.*\|$/.test(trimmed) && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1].trim())) {
          const rows = []
          const header = trimmed.slice(1, -1).split('|').map((cell) => cell.trim())
          i += 2
          while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
            rows.push(lines[i].trim().slice(1, -1).split('|').map((cell) => cell.trim()))
            i += 1
          }
          bucket.push({ type: 'table', header, rows })
          continue
        }

        // 引用
        if (/^>\s?/.test(trimmed)) {
          const quoteLines = []
          while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
            quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
            i += 1
          }
          const text = quoteLines.join(' ').trim()
          if (!doc.intro && doc.sections.length === 0 && doc.lead.length === 0) {
            doc.intro = text
          } else {
            bucket.push({ type: 'quote', text })
          }
          continue
        }

        // 无序列表
        if (/^[-*+]\s+/.test(trimmed)) {
          const items = []
          while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
            items.push(lines[i].trim().replace(/^[-*+]\s+/, ''))
            i += 1
          }
          bucket.push({ type: 'ul', items })
          continue
        }

        // 有序列表
        if (/^\d+[.)]\s+/.test(trimmed)) {
          const items = []
          while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
            items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''))
            i += 1
          }
          bucket.push({ type: 'ol', items })
          continue
        }

        // 普通段落：连续非空行合并
        const buffer = [trimmed]
        i += 1
        while (i < lines.length) {
          const next = lines[i].trim()
          if (!next) break
          if (
            HEADING.test(next) ||
            FENCE.test(next) ||
            /^>\s?/.test(next) ||
            /^[-*+]\s+/.test(next) ||
            /^\d+[.)]\s+/.test(next) ||
            /^(-{3,}|\*{3,}|_{3,})$/.test(next) ||
            /^!\[([^\]]*)\]\(([^)\s]+)\)$/.test(next) ||
            /^\|.*\|$/.test(next)
          ) {
            break
          }
          buffer.push(next)
          i += 1
        }
        pushParagraph(buffer)
      }

      return doc
    }

    /* ============================================================
       主题：6 套内置风格
       每套提供 container / cover / toc / intro / section / sub / p /
       quote / codeblock / list / signature / cta，以及行内样式与颜色表。
       ============================================================ */

    function genericImage(src, alt, colors) {
      const safeSrc = String(src || '').replace(/"/g, '&quot;')
      const caption = String(alt || '').trim()
      let html =
        '<section style="margin:0 0 ' + (caption ? '8px' : '18px') + ';">' +
        '<img src="' + safeSrc + '" alt="" style="max-width:100%;height:auto;display:block;margin:0 auto;border-radius:6px;">' +
        '</section>'
      if (caption) {
        html +=
          '<p style="margin:0 0 18px;text-align:center;font-size:11px;color:' +
          colors.mute +
          ';"><span leaf="">' +
          escapeHtml(caption) +
          '</span></p>'
      }
      return html
    }

    function genericTable(block, T) {
      const colors = T.colors
      const head = block.header
        .map(
          (cell) =>
            '<th style="padding:8px 10px;text-align:left;font-size:12px;font-weight:700;color:' +
            colors.primary +
            ';border-bottom:2px solid ' +
            colors.soft +
            ';">' +
            wrapLeaf(escapeHtml(cell)) +
            '</th>',
        )
        .join('')
      const body = block.rows
        .map(
          (row) =>
            '<tr>' +
            row
              .map(
                (cell) =>
                  '<td style="padding:8px 10px;font-size:12px;line-height:1.65;color:' +
                  colors.text +
                  ';border-bottom:1px solid ' +
                  colors.line +
                  ';">' +
                  wrapLeaf(escapeHtml(cell)) +
                  '</td>',
              )
              .join('') +
            '</tr>',
        )
        .join('')
      return (
        '<section style="margin:0 0 18px;overflow-x:auto;">' +
        '<table style="width:100%;border-collapse:collapse;background:' +
        colors.card +
        ';border-radius:8px;">' +
        '<thead><tr>' +
        head +
        '</tr></thead><tbody>' +
        body +
        '</tbody></table></section>'
      )
    }

    function genericList(items, ordered, T) {
      const colors = T.colors
      return (
        '<section style="margin:0 0 16px;">' +
        items
          .map((item, index) => {
            const marker = ordered ? String(index + 1) : '•'
            return (
              '<section style="display:flex;gap:9px;margin-bottom:9px;">' +
              '<span style="flex:none;min-width:18px;height:18px;line-height:18px;text-align:center;border-radius:6px;background:' +
              colors.tint +
              ';color:' +
              colors.primary +
              ';font-size:11px;font-weight:700;">' +
              leaf(marker) +
              '</span>' +
              '<p style="margin:0;flex:1;font-size:' +
              T.bodySize +
              ';line-height:1.85;color:' +
              colors.text +
              ';text-align:justify;">' +
              inline(item, T) +
              '</p>' +
              '</section>'
            )
          })
          .join('') +
        '</section>'
      )
    }

    function signatureText(author) {
      return '我是' + author + '，热衷于分享 AI 观察与干货。如果你觉得今天这篇有收获，欢迎点赞、转发、推荐，我们下篇见。'
    }

    function coverMeta(meta) {
      return meta.words + ' 字 · ' + meta.sections + ' 个章节 · ' + meta.date
    }

    /* ---------- 主题 1：摸鱼绿 ---------- */
    const THEME_MOYU = {
      id: 'moyu-green',
      name: '摸鱼绿',
      dot: '#059669',
      desc: '教程 / 测评 / 清单',
      bodySize: '14px',
      colors: {
        primary: '#059669',
        soft: '#A7F3D0',
        tint: '#ECFDF5',
        text: '#374151',
        mute: '#9CA3AF',
        line: '#E5E7EB',
        card: '#F9FAFB',
        bg: '#ffffff',
        title: '#111827',
      },
      container:
        'max-width:677px;margin:0 auto;padding:8px 0 0;background:#ffffff;color:#374151;font-family:' +
        FONT_SANS +
        ';font-size:14px;line-height:1.75;letter-spacing:0.5px;overflow-x:hidden;',
      bold: (t) => '<strong style="color:#059669;font-weight:700;">' + t + '</strong>',
      hl: (t) => '<span style="background:#FDE68A;border-radius:4px;padding:1px 4px;">' + t + '</span>',
      mark: (t) => '<span style="background:#FEF3C7;border-radius:3px;">' + t + '</span>',
      underline: (t) => '<span style="border-bottom:2px solid #A7F3D0;font-weight:600;">' + t + '</span>',
      codeTag: (t) =>
        '<span style="background:#F3F4F6;color:#059669;border-radius:4px;padding:1px 5px;font-family:' +
        FONT_MONO +
        ';font-size:0.92em;">' +
        t +
        '</span>',
      cover(title, meta) {
        return (
          '<section style="margin:0 0 28px;background:#fff;border:1.5px solid rgba(5,150,105,0.15);border-radius:20px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.06);">' +
          '<section style="padding:30px 26px 24px;">' +
          '<section style="display:flex;align-items:center;gap:8px;margin-bottom:22px;">' +
          '<span style="width:6px;height:6px;background:#059669;border-radius:50%;">' +
          leaf('<br>') +
          '</span>' +
          '<span style="font-size:11px;font-weight:700;letter-spacing:3px;color:#059669;">' +
          leaf('DEEP DIVE') +
          '</span>' +
          '<section style="flex:1;height:1px;background:#E5E7EB;">' +
          leaf('<br>') +
          '</section>' +
          '<span style="font-size:10px;color:#D1D5DB;font-weight:600;">' +
          leaf(meta.date) +
          '</span>' +
          '</section>' +
          '<p style="margin:0;font-size:26px;font-weight:900;color:#111827;line-height:1.28;letter-spacing:-0.5px;">' +
          inline(title, THEME_MOYU) +
          '</p>' +
          '<section style="width:48px;height:3px;background:#059669;border-radius:2px;margin:16px 0 14px;">' +
          leaf('<br>') +
          '</section>' +
          '<p style="margin:0;font-size:13px;color:#9CA3AF;line-height:1.7;">' +
          leaf(coverMeta(meta)) +
          '</p>' +
          '</section>' +
          '<section style="background:#059669;padding:11px 26px;display:flex;align-items:center;justify-content:space-between;">' +
          '<p style="margin:0;font-size:12px;color:rgba(255,255,255,0.92);font-weight:600;letter-spacing:0.5px;">' +
          leaf('摸鱼绿 · 每日一篇') +
          '</p>' +
          '<span style="font-size:10px;color:#fff;background:rgba(255,255,255,0.18);border-radius:20px;padding:2px 10px;">' +
          leaf('READING') +
          '</span>' +
          '</section>' +
          '</section>'
        )
      },
      toc(sections) {
        const picks = sections.slice(0, 3)
        return (
          '<section style="margin:0 0 28px;">' +
          '<p style="margin:0 0 12px;font-size:11px;font-weight:700;letter-spacing:2px;color:#9CA3AF;">' +
          leaf('CONTENTS · 本文看点') +
          '</p>' +
          '<section style="display:flex;gap:10px;">' +
          picks
            .map(
              (section, index) =>
                '<section style="flex:1;background:#F9FAFB;border:1px solid #E5E7EB;border-radius:14px;padding:14px 12px;">' +
                '<p style="margin:0 0 6px;font-size:18px;font-weight:900;color:#059669;line-height:1;">' +
                leaf(pad2(index + 1)) +
                '</p>' +
                '<p style="margin:0;font-size:12px;font-weight:600;color:#4B5563;line-height:1.55;">' +
                wrapLeaf(escapeHtml(section.title)) +
                '</p>' +
                '</section>',
            )
            .join('') +
          '</section>' +
          '</section>'
        )
      },
      intro(text) {
        return (
          '<section style="margin:0 0 28px;background:#F0FDF4;border:1px dashed #A7F3D0;border-radius:16px;padding:22px 20px;">' +
          '<p style="margin:0 0 10px;font-size:11px;font-weight:700;letter-spacing:2px;color:#059669;">' +
          leaf('INTRO') +
          '</p>' +
          '<p style="margin:0;font-size:16px;font-weight:700;color:#065F46;line-height:1.8;text-align:justify;">' +
          inline(text, THEME_MOYU) +
          '</p>' +
          '</section>'
        )
      },
      section(num, title, en, last, content) {
        return (
          '<section style="margin-top:44px;">' +
          '<section style="display:flex;align-items:center;gap:14px;margin-bottom:22px;">' +
          '<section style="text-align:center;flex-shrink:0;">' +
          '<p style="margin:0;font-size:28px;font-weight:900;color:#059669;line-height:1;letter-spacing:-2px;">' +
          leaf(last ? '∞' : pad2(num)) +
          '</p>' +
          '<p style="margin:0;font-size:8px;font-weight:700;color:#D1D5DB;letter-spacing:2px;">' +
          leaf(last ? 'LAST' : '') +
          '</p>' +
          '</section>' +
          '<span style="width:1px;height:36px;background:#E5E7EB;flex-shrink:0;">' +
          leaf('<br>') +
          '</span>' +
          '<section style="min-width:0;">' +
          '<p style="margin:0 0 2px;font-size:17px;font-weight:900;color:#111827;letter-spacing:0.3px;">' +
          inline(title, THEME_MOYU) +
          '</p>' +
          '<p style="margin:0;font-size:11px;font-weight:600;color:#9CA3AF;letter-spacing:1.5px;">' +
          (en === 'PART' ? '' : leaf(en)) +
          '</p>' +
          '</section>' +
          '</section>' +
          content +
          '</section>'
        )
      },
      sub(text) {
        return (
          '<p style="margin:26px 0 12px;font-size:15px;font-weight:800;color:#111827;border-left:3px solid #059669;padding-left:10px;line-height:1.5;">' +
          inline(text, THEME_MOYU) +
          '</p>'
        )
      },
      p(text) {
        return (
          '<p style="margin:0 0 16px;font-size:14px;line-height:1.9;text-align:justify;">' +
          inline(text, THEME_MOYU) +
          '</p>'
        )
      },
      quote(text) {
        return (
          '<section style="margin:0 0 18px;background:#F0FDF4;border-left:3px solid #059669;border-radius:0 10px 10px 0;padding:14px 16px;">' +
          '<p style="margin:0;font-size:14px;color:#065F46;line-height:1.85;text-align:justify;">' +
          inline(text, THEME_MOYU) +
          '</p>' +
          '</section>'
        )
      },
      codeblock(block) {
        const rows = String(block.code)
          .split('\n')
          .map(
            (line) =>
              '<p style="margin:0;font-family:' +
              FONT_MONO +
              ';font-size:12px;line-height:1.7;color:#E2E8F0;">' +
              leaf(escapeHtml(line) || '&nbsp;') +
              '</p>',
          )
          .join('')
        return (
          '<section style="margin:0 0 18px;background:#0F172A;border-radius:12px;overflow:hidden;">' +
          '<section style="padding:9px 14px;background:rgba(255,255,255,0.05);display:flex;align-items:center;gap:5px;">' +
          '<span style="width:7px;height:7px;border-radius:50%;background:#F87171;">' + leaf('<br>') + '</span>' +
          '<span style="width:7px;height:7px;border-radius:50%;background:#FBBF24;">' + leaf('<br>') + '</span>' +
          '<span style="width:7px;height:7px;border-radius:50%;background:#34D399;">' + leaf('<br>') + '</span>' +
          '<span style="margin-left:8px;font-size:10px;color:#94A3B8;font-family:' + FONT_MONO + ';letter-spacing:1px;">' +
          leaf((block.lang || 'code').toUpperCase()) +
          '</span>' +
          '</section>' +
          '<section style="padding:14px 16px;">' + rows + '</section>' +
          '</section>'
        )
      },
      list(items, ordered) {
        return genericList(items, ordered, THEME_MOYU)
      },
      image(src, alt) {
        return genericImage(src, alt, THEME_MOYU.colors)
      },
      hr() {
        return '<section style="margin:26px 0;height:1px;background:#E5E7EB;">' + leaf('<br>') + '</section>'
      },
      table(block) {
        return genericTable(block, THEME_MOYU)
      },
      signature(author) {
        return (
          '<p style="margin:28px 0 14px;font-size:13px;color:#6B7280;line-height:1.9;text-align:justify;">' +
          wrapLeaf(escapeHtml(signatureText(author))) +
          '</p>'
        )
      },
      cta() {
        const item = (label, icon, highlight) =>
          '<section style="text-align:center;">' +
          '<section style="width:38px;height:38px;margin:0 auto 6px;border-radius:12px;background:' +
          (highlight ? '#ECFDF5' : '#fff') +
          ';border:1px solid ' +
          (highlight ? '#A7F3D0' : '#F3F4F6') +
          ';box-shadow:0 2px 4px rgba(0,0,0,0.05);display:flex;align-items:center;justify-content:center;">' +
          iconSvg(icon, highlight ? '#059669' : '#4B5563') +
          '</section>' +
          '<span style="font-size:10px;font-weight:600;color:' +
          (highlight ? '#059669' : '#4B5563') +
          ';">' +
          leaf(label) +
          '</span>' +
          '</section>'
        return (
          '<section style="margin-top:26px;background:#F9FAFB;border:1px solid #E5E7EB;border-radius:16px;padding:26px 20px;text-align:center;">' +
          '<p style="margin:0 0 16px;font-size:13px;font-weight:700;color:#111827;line-height:1.7;">' +
          leaf('既然看到这里了，如果觉得有用，随手点个赞、转发、推荐三连吧。') +
          '</p>' +
          '<section style="display:flex;justify-content:center;gap:22px;">' +
          item('点赞', 'like', false) +
          item('转发', 'share', false) +
          item('推荐', 'star', true) +
          '</section>' +
          '<p style="margin:16px 0 0;font-size:10px;color:#9CA3AF;letter-spacing:2px;">' +
          leaf('THANKS FOR READING') +
          '</p>' +
          '</section>'
        )
      },
    }

    /* ---------- 主题 2：红白色系 ---------- */
    const THEME_RED = {
      id: 'red-white',
      name: '红白色系',
      dot: '#DC2626',
      desc: '深度分析 / 观点',
      bodySize: '15px',
      colors: {
        primary: '#DC2626',
        soft: '#FECACA',
        tint: '#FEF2F2',
        text: '#374151',
        mute: '#9CA3AF',
        line: '#E5E7EB',
        card: '#F9FAFB',
        bg: '#ffffff',
        title: '#1C1917',
      },
      container:
        'max-width:677px;margin:0 auto;padding:10px 0 0;background:#ffffff;color:#374151;font-family:' +
        FONT_SANS +
        ';font-size:15px;line-height:1.8;letter-spacing:0.5px;overflow-x:hidden;',
      bold: (t) => '<strong style="color:#DC2626;font-weight:700;">' + t + '</strong>',
      hl: (t) => '<span style="background:#FEE2E2;border-radius:4px;padding:1px 4px;">' + t + '</span>',
      mark: (t) => '<span style="background:#FEE2E2;border-radius:3px;">' + t + '</span>',
      underline: (t) => '<span style="border-bottom:2px solid #FECACA;font-weight:600;">' + t + '</span>',
      codeTag: (t) =>
        '<span style="background:#FEF2F2;color:#991B1B;border-radius:4px;padding:1px 5px;font-family:' +
        FONT_MONO +
        ';font-size:0.92em;">' +
        t +
        '</span>',
      cover(title, meta) {
        return (
          '<section style="margin:0 0 30px;background:#fff;border:1px solid #FEE2E2;border-radius:18px;padding:30px 26px;box-shadow:0 10px 30px rgba(220,38,38,0.10);">' +
          '<p style="margin:0 0 16px;font-size:11px;font-weight:700;letter-spacing:3px;color:#DC2626;">' +
          leaf('深度分析 · ANALYSIS') +
          '</p>' +
          '<p style="margin:0 0 18px;font-size:28px;font-weight:900;color:#1C1917;line-height:1.32;letter-spacing:-0.5px;">' +
          inline(title, THEME_RED) +
          '</p>' +
          '<section style="width:40px;height:3px;background:#DC2626;margin-bottom:14px;">' + leaf('<br>') + '</section>' +
          '<p style="margin:0;font-size:12px;color:#9CA3AF;">' + leaf(coverMeta(meta)) + '</p>' +
          '</section>'
        )
      },
      toc(sections) {
        const picks = sections.slice(0, 3)
        return (
          '<section style="margin:0 0 26px;">' +
          '<p style="margin:0 0 10px;font-size:11px;font-weight:700;letter-spacing:2px;color:#9CA3AF;">' +
          leaf('本文看点 · CONTENTS') +
          '</p>' +
          '<section style="display:flex;gap:10px;">' +
          picks
            .map(
              (section, index) =>
                '<section style="flex:1;border-top:2px solid #DC2626;background:#FEF2F2;border-radius:0 0 10px 10px;padding:12px 10px;">' +
                '<p style="margin:0 0 6px;font-size:11px;font-weight:700;color:#DC2626;">' +
                leaf(pad2(index + 1)) +
                '</p>' +
                '<p style="margin:0;font-size:12px;font-weight:600;color:#1C1917;line-height:1.55;">' +
                wrapLeaf(escapeHtml(section.title)) +
                '</p>' +
                '</section>',
            )
            .join('') +
          '</section>' +
          '</section>'
        )
      },
      intro(text) {
        return (
          '<section style="margin:0 0 26px;background:#fff;border:1px solid #FEE2E2;border-radius:16px;padding:24px 22px;box-shadow:0 10px 28px rgba(220,38,38,0.12);">' +
          '<p style="margin:0 0 10px;font-size:11px;font-weight:700;letter-spacing:2px;color:#DC2626;">' +
          leaf('引言') +
          '</p>' +
          '<p style="margin:0;font-size:17px;font-weight:700;color:#1C1917;line-height:1.85;text-align:justify;">' +
          inline(text, THEME_RED) +
          '</p>' +
          '</section>'
        )
      },
      section(num, title, en, last, content) {
        return (
          '<section style="margin-top:46px;">' +
          '<section style="display:flex;align-items:center;gap:12px;margin-bottom:14px;">' +
          '<span style="background:#DC2626;color:#fff;font-size:13px;font-weight:800;border-radius:6px;padding:4px 9px;line-height:1.1;">' +
          leaf(last ? '∞' : pad2(num)) +
          '</span>' +
          '<p style="margin:0;font-size:19px;font-weight:900;color:#1C1917;min-width:0;">' +
          inline(title, THEME_RED) +
          '</p>' +
          '</section>' +
          '<section style="height:1px;background:#E5E7EB;margin-bottom:20px;">' + leaf('<br>') + '</section>' +
          '<p style="margin:-10px 0 14px;font-size:10px;letter-spacing:2px;color:#9CA3AF;">' + leaf(en) + '</p>' +
          content +
          '</section>'
        )
      },
      sub(text) {
        return (
          '<p style="margin:24px 0 10px;font-size:16px;font-weight:800;color:#991B1B;line-height:1.5;">' +
          '<span style="display:inline-block;width:6px;height:6px;background:#DC2626;border-radius:50%;margin-right:8px;vertical-align:middle;">' +
          leaf('<br>') +
          '</span>' +
          wrapLeaf(escapeHtml('')) +
          inline(text, THEME_RED) +
          '</p>'
        )
      },
      p(text) {
        return (
          '<p style="margin:0 0 17px;font-size:15px;line-height:1.8;text-align:justify;">' +
          inline(text, THEME_RED) +
          '</p>'
        )
      },
      quote(text) {
        return (
          '<section style="margin:0 0 18px;background:#FEF2F2;border-left:3px solid #DC2626;border-radius:0 8px 8px 0;padding:14px 16px;">' +
          '<p style="margin:0;font-size:15px;color:#7F1D1D;line-height:1.85;text-align:justify;">' +
          inline(text, THEME_RED) +
          '</p>' +
          '</section>'
        )
      },
      codeblock(block) {
        const rows = String(block.code)
          .split('\n')
          .map(
            (line) =>
              '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:12px;line-height:1.75;color:#1C1917;">' +
              leaf(escapeHtml(line) || '&nbsp;') +
              '</p>',
          )
          .join('')
        return (
          '<section style="margin:0 0 18px;background:#FAFAFA;border:1px solid #E5E7EB;border-left:3px solid #DC2626;border-radius:8px;overflow:hidden;">' +
          '<section style="padding:7px 14px;border-bottom:1px solid #E5E7EB;font-size:10px;letter-spacing:1.5px;color:#9CA3AF;font-family:' +
          FONT_MONO + ';">' + leaf((block.lang || 'code').toUpperCase()) + '</section>' +
          '<section style="padding:12px 14px;">' + rows + '</section>' +
          '</section>'
        )
      },
      list(items, ordered) {
        return genericList(items, ordered, THEME_RED)
      },
      image(src, alt) {
        return genericImage(src, alt, THEME_RED.colors)
      },
      hr() {
        return '<section style="margin:26px 0;height:1px;background:#FECACA;">' + leaf('<br>') + '</section>'
      },
      table(block) {
        return genericTable(block, THEME_RED)
      },
      signature(author) {
        return (
          '<p style="margin:26px 0 14px;font-size:13px;color:#6B7280;line-height:1.9;text-align:justify;">' +
          wrapLeaf(escapeHtml(signatureText(author))) +
          '</p>'
        )
      },
      cta() {
        return (
          '<section style="margin-top:24px;background:#FEF2F2;border:1px solid #FECACA;border-radius:14px;padding:24px 20px;text-align:center;">' +
          '<p style="margin:0 0 14px;font-size:13px;font-weight:700;color:#991B1B;line-height:1.7;">' +
          leaf('如果这篇对你有启发，欢迎点赞、转发、推荐，让更多人看到。') +
          '</p>' +
          '<section style="display:flex;justify-content:center;gap:18px;">' +
          ['点赞', '转发', '推荐']
            .map(
              (label) =>
                '<span style="display:inline-block;font-size:12px;font-weight:600;color:#fff;background:#DC2626;border-radius:20px;padding:5px 16px;">' +
                leaf(label) +
                '</span>',
            )
            .join('') +
          '</section>' +
          '<p style="margin:16px 0 0;font-size:10px;color:#9CA3AF;letter-spacing:2px;">' +
          leaf('— 完 —') +
          '</p>' +
          '</section>'
        )
      },
    }

    /* ---------- 主题 3：石墨极简 ---------- */
    const THEME_GRAPHITE = {
      id: 'graphite-minimal',
      name: '石墨极简',
      dot: '#52525B',
      desc: '设计 / 科技评论',
      bodySize: '15px',
      colors: {
        primary: '#52525B',
        soft: '#E4E4E7',
        tint: '#F4F4F5',
        text: '#3F3F46',
        mute: '#A1A1AA',
        line: '#E4E4E7',
        card: '#FAFAFA',
        bg: '#ffffff',
        title: '#27272A',
      },
      container:
        'max-width:677px;margin:0 auto;padding:16px 0 0;background:#ffffff;color:#3F3F46;font-family:' +
        FONT_SANS +
        ';font-size:15px;line-height:1.8;letter-spacing:0.3px;overflow-x:hidden;',
      bold: (t) => '<strong style="color:#27272A;font-weight:700;">' + t + '</strong>',
      hl: (t) => '<span style="background:#F4F4F5;border-radius:3px;padding:1px 4px;">' + t + '</span>',
      mark: (t) => '<span style="background:#F4F4F5;">' + t + '</span>',
      underline: (t) => '<span style="border-bottom:2px solid #52525B;font-weight:600;">' + t + '</span>',
      codeTag: (t) =>
        '<span style="background:#F4F4F5;color:#27272A;border-radius:3px;padding:1px 5px;font-family:' +
        FONT_MONO + ';font-size:0.92em;">' + t + '</span>',
      cover(title, meta) {
        return (
          '<section style="margin:0 0 40px;padding:10px 0 24px;border-bottom:1px solid #E4E4E7;">' +
          '<p style="margin:0 0 16px;font-size:10px;font-weight:600;letter-spacing:5px;color:#A1A1AA;">' +
          leaf('ESSAY') +
          '</p>' +
          '<p style="margin:0 0 20px;font-size:27px;font-weight:600;color:#27272A;line-height:1.4;letter-spacing:-0.5px;">' +
          inline(title, THEME_GRAPHITE) +
          '</p>' +
          '<p style="margin:0;font-size:11px;color:#A1A1AA;letter-spacing:1px;">' +
          leaf(coverMeta(meta)) +
          '</p>' +
          '</section>'
        )
      },
      toc(sections) {
        const picks = sections.slice(0, 3)
        return (
          '<section style="margin:0 0 34px;">' +
          '<p style="margin:0 0 10px;font-size:10px;font-weight:600;letter-spacing:3px;color:#A1A1AA;">' +
          leaf('CONTENTS') +
          '</p>' +
          '<section>' +
          picks
            .map(
              (section, index) =>
                '<section style="display:flex;gap:12px;padding:9px 0;border-bottom:1px solid #F4F4F5;">' +
                '<span style="font-size:11px;color:#A1A1AA;font-family:' + FONT_MONO + ';">' +
                leaf('0' + (index + 1)) +
                '</span>' +
                '<p style="margin:0;font-size:13px;color:#3F3F46;line-height:1.6;">' +
                wrapLeaf(escapeHtml(section.title)) +
                '</p>' +
                '</section>',
            )
            .join('') +
          '</section>' +
          '</section>'
        )
      },
      intro(text) {
        return (
          '<section style="margin:0 0 34px;padding:24px 0;border-top:1px solid #E4E4E7;border-bottom:1px solid #E4E4E7;text-align:center;">' +
          '<p style="margin:0;font-size:18px;font-weight:500;color:#27272A;line-height:1.85;">' +
          inline(text, THEME_GRAPHITE) +
          '</p>' +
          '</section>'
        )
      },
      section(num, title, en, last, content) {
        return (
          '<section style="margin-top:56px;">' +
          '<p style="margin:0;font-size:52px;font-weight:700;color:#F4F4F5;line-height:0.9;letter-spacing:-2px;">' +
          leaf(last ? '∞' : pad2(num)) +
          '</p>' +
          '<p style="margin:10px 0 4px;font-size:21px;font-weight:600;color:#27272A;line-height:1.45;">' +
          inline(title, THEME_GRAPHITE) +
          '</p>' +
          '<p style="margin:0 0 14px;font-size:10px;letter-spacing:2px;color:#A1A1AA;">' + leaf(en) + '</p>' +
          '<section style="height:1px;background:#E4E4E7;margin-bottom:22px;">' + leaf('<br>') + '</section>' +
          content +
          '</section>'
        )
      },
      sub(text) {
        return (
          '<p style="margin:30px 0 12px;font-size:17px;font-weight:600;color:#27272A;line-height:1.55;border-left:2px solid #27272A;padding-left:12px;">' +
          inline(text, THEME_GRAPHITE) +
          '</p>'
        )
      },
      p(text) {
        return (
          '<p style="margin:0 0 18px;font-size:15px;line-height:1.85;text-align:justify;">' +
          inline(text, THEME_GRAPHITE) +
          '</p>'
        )
      },
      quote(text) {
        return (
          '<section style="margin:0 0 22px;padding-left:16px;border-left:1px solid #52525B;">' +
          '<p style="margin:0;font-size:16px;color:#27272A;line-height:1.85;text-align:justify;">' +
          inline(text, THEME_GRAPHITE) +
          '</p>' +
          '</section>'
        )
      },
      codeblock(block) {
        const rows = String(block.code)
          .split('\n')
          .map(
            (line) =>
              '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:12px;line-height:1.75;color:#3F3F46;">' +
              leaf(escapeHtml(line) || '&nbsp;') +
              '</p>',
          )
          .join('')
        return (
          '<section style="margin:0 0 22px;background:#FAFAFA;border:1px solid #E4E4E7;border-radius:2px;padding:16px;">' +
          rows +
          '</section>'
        )
      },
      list(items, ordered) {
        return genericList(items, ordered, THEME_GRAPHITE)
      },
      image(src, alt) {
        return genericImage(src, alt, THEME_GRAPHITE.colors)
      },
      hr() {
        return '<section style="margin:34px 0;height:1px;background:#E4E4E7;">' + leaf('<br>') + '</section>'
      },
      table(block) {
        return genericTable(block, THEME_GRAPHITE)
      },
      signature(author) {
        return (
          '<p style="margin:30px 0 8px;font-size:12px;color:#A1A1AA;line-height:1.9;">' +
          wrapLeaf(escapeHtml(signatureText(author))) +
          '</p>'
        )
      },
      cta() {
        return (
          '<section style="margin-top:34px;padding:24px 20px;border:1px solid #E4E4E7;text-align:center;">' +
          '<p style="margin:0 0 6px;font-size:12px;color:#3F3F46;line-height:1.8;letter-spacing:0.5px;">' +
          leaf('点赞 · 转发 · 推荐') +
          '</p>' +
          '<p style="margin:0;font-size:10px;color:#A1A1AA;letter-spacing:3px;">' + leaf('END') + '</p>' +
          '</section>'
        )
      },
    }

    /* ---------- 主题 4：留白禅意 ---------- */
    const THEME_ZEN = {
      id: 'zen-whitespace',
      name: '留白禅意',
      dot: '#4A5D52',
      desc: '禅意 / 深度随笔',
      bodySize: '15px',
      colors: {
        primary: '#4A5D52',
        soft: '#B5C8BC',
        tint: '#EEF3F0',
        text: '#525252',
        mute: '#A3A3A3',
        line: '#E8E8E8',
        card: '#FAFAFA',
        bg: '#ffffff',
        title: '#2B2B2B',
      },
      container:
        'max-width:677px;margin:0 auto;padding:24px 0 0;background:#ffffff;color:#525252;font-family:' +
        FONT_SANS +
        ';font-size:15px;line-height:1.9;letter-spacing:0.3px;overflow-x:hidden;',
      bold: (t) => '<strong style="color:#2B2B2B;font-weight:700;">' + t + '</strong>',
      hl: (t) => '<span style="background:#D6E4DC;border-radius:2px;padding:1px 4px;">' + t + '</span>',
      mark: (t) => '<span style="background:#D6E4DC;">' + t + '</span>',
      underline: (t) => '<span style="border-bottom:1.5px solid #B5C8BC;font-weight:500;">' + t + '</span>',
      codeTag: (t) =>
        '<span style="background:#EEF3F0;color:#3D5046;border-radius:3px;padding:1px 5px;font-family:' +
        FONT_MONO + ';font-size:0.92em;">' + t + '</span>',
      cover(title, meta) {
        return (
          '<section style="margin:0 0 52px;text-align:center;">' +
          '<p style="margin:0 0 22px;font-size:10px;letter-spacing:6px;color:#A3A3A3;">' + leaf('Z E N') + '</p>' +
          '<p style="margin:0 0 26px;font-family:' + FONT_SERIF + ';font-size:26px;font-weight:600;color:#2B2B2B;line-height:1.6;letter-spacing:0.5px;">' +
          inline(title, THEME_ZEN) +
          '</p>' +
          '<section style="width:28px;height:1px;background:#B5C8BC;margin:0 auto 20px;">' + leaf('<br>') + '</section>' +
          '<p style="margin:0;font-size:11px;color:#A3A3A3;letter-spacing:1.5px;">' + leaf(coverMeta(meta)) + '</p>' +
          '</section>'
        )
      },
      toc(sections) {
        const picks = sections.slice(0, 3)
        return (
          '<section style="margin:0 0 44px;">' +
          picks
            .map(
              (section, index) =>
                '<section style="display:flex;align-items:baseline;gap:10px;padding:8px 0;">' +
                '<span style="font-size:10px;color:#B5C8BC;letter-spacing:1px;">' + leaf('0' + (index + 1)) + '</span>' +
                '<p style="margin:0;font-size:13px;color:#525252;letter-spacing:0.5px;">' +
                wrapLeaf(escapeHtml(section.title)) +
                '</p>' +
                '</section>',
            )
            .join('') +
          '</section>'
        )
      },
      intro(text) {
        return (
          '<section style="margin:0 0 44px;padding:26px 0;border-top:1px solid #E8E8E8;border-bottom:1px solid #E8E8E8;text-align:center;">' +
          '<p style="margin:0;font-family:' + FONT_SERIF + ';font-size:18px;color:#2B2B2B;line-height:1.95;letter-spacing:0.5px;">' +
          inline(text, THEME_ZEN) +
          '</p>' +
          '</section>'
        )
      },
      section(num, title, en, last, content) {
        return (
          '<section style="margin-top:64px;">' +
          '<p style="margin:0 0 8px;font-size:10px;letter-spacing:3px;color:#A3A3A3;">' +
          leaf(en) +
          '</p>' +
          '<p style="margin:0 0 12px;font-family:' + FONT_SERIF + ';font-size:21px;font-weight:600;color:#2B2B2B;line-height:1.6;letter-spacing:0.5px;">' +
          inline(title, THEME_ZEN) +
          '</p>' +
          '<section style="width:24px;height:1px;background:#B5C8BC;margin:0 0 26px;">' + leaf('<br>') + '</section>' +
          content +
          '</section>'
        )
      },
      sub(text) {
        return (
          '<p style="margin:34px 0 14px;font-family:' + FONT_SERIF + ';font-size:16px;font-weight:600;color:#3D5046;line-height:1.6;letter-spacing:0.5px;">' +
          inline(text, THEME_ZEN) +
          '</p>'
        )
      },
      p(text) {
        return (
          '<p style="margin:0 0 26px;font-size:15px;line-height:1.95;text-align:justify;color:#525252;">' +
          inline(text, THEME_ZEN) +
          '</p>'
        )
      },
      quote(text) {
        return (
          '<section style="margin:0 0 32px;padding:22px 0;border-top:1px solid #E8E8E8;border-bottom:1px solid #E8E8E8;text-align:center;">' +
          '<p style="margin:0;font-family:' + FONT_SERIF + ';font-size:16px;color:#3D5046;line-height:1.95;">' +
          inline(text, THEME_ZEN) +
          '</p>' +
          '</section>'
        )
      },
      codeblock(block) {
        const rows = String(block.code)
          .split('\n')
          .map(
            (line) =>
              '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:12px;line-height:1.8;color:#525252;">' +
              leaf(escapeHtml(line) || '&nbsp;') +
              '</p>',
          )
          .join('')
        return (
          '<section style="margin:0 0 32px;padding:18px;background:#FAFAFA;border:1px solid #E8E8E8;">' + rows + '</section>'
        )
      },
      list(items, ordered) {
        return genericList(items, ordered, THEME_ZEN)
      },
      image(src, alt) {
        return genericImage(src, alt, THEME_ZEN.colors)
      },
      hr() {
        return '<section style="margin:40px auto;width:24px;height:1px;background:#B5C8BC;">' + leaf('<br>') + '</section>'
      },
      table(block) {
        return genericTable(block, THEME_ZEN)
      },
      signature(author) {
        return (
          '<p style="margin:36px 0 10px;font-size:12px;color:#A3A3A3;line-height:2;">' +
          wrapLeaf(escapeHtml(signatureText(author))) +
          '</p>'
        )
      },
      cta() {
        return (
          '<section style="margin-top:44px;padding:28px 0 0;border-top:1px solid #E8E8E8;text-align:center;">' +
          '<p style="margin:0 0 10px;font-size:12px;color:#3D5046;line-height:2;letter-spacing:1px;">' +
          leaf('点赞 · 转发 · 推荐') +
          '</p>' +
          '<p style="margin:0;font-size:9px;color:#A3A3A3;letter-spacing:4px;">' + leaf('THANKS') + '</p>' +
          '</section>'
        )
      },
    }

    /* ---------- 主题 5：摸鱼票据 ---------- */
    const THEME_TICKET = {
      id: 'moyu-ticket',
      name: '摸鱼票据',
      dot: '#1a1a1a',
      desc: '工具对比 / 创意评测',
      bodySize: '14px',
      colors: {
        primary: '#059669',
        soft: '#A7F3D0',
        tint: '#F0FDF4',
        text: '#555555',
        mute: '#999999',
        line: '#E5E7EB',
        card: '#fffef8',
        bg: '#fffef8',
        title: '#1a1a1a',
      },
      container:
        'max-width:677px;margin:0 auto;padding:10px 0 0;background:#ffffff;color:#555555;font-family:' +
        FONT_SANS +
        ';font-size:14px;line-height:1.75;letter-spacing:0.5px;overflow-x:hidden;',
      bold: (t) => '<strong style="color:#059669;font-weight:700;">' + t + '</strong>',
      hl: (t) => '<span style="background:#DCFCE7;border-radius:3px;padding:1px 4px;">' + t + '</span>',
      mark: (t) => '<span style="background:#DCFCE7;">' + t + '</span>',
      underline: (t) => '<span style="border-bottom:2px solid #A7F3D0;font-weight:600;">' + t + '</span>',
      codeTag: (t) =>
        '<span style="background:#F3F4F6;color:#1F2937;border-radius:3px;padding:1px 5px;font-family:' +
        FONT_MONO + ';font-size:0.92em;">' + t + '</span>',
      cover(title, meta) {
        return (
          '<section style="margin:0 0 30px;background:#fffef8;border:2px solid #1a1a1a;border-radius:14px;box-shadow:7px 7px 0 #1a1a1a;overflow:hidden;">' +
          '<section style="padding:11px 20px;border-bottom:1px dashed #A7F3D0;display:flex;align-items:center;justify-content:space-between;">' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;font-weight:700;letter-spacing:2px;color:#1a1a1a;">' +
          leaf('ADMIT ONE') +
          '</span>' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;color:#999999;">' + leaf('NO.0001') + '</span>' +
          '</section>' +
          '<section style="padding:24px 20px 20px;">' +
          '<p style="margin:0 0 14px;font-size:24px;font-weight:900;color:#1a1a1a;line-height:1.35;letter-spacing:-0.5px;">' +
          inline(title, THEME_TICKET) +
          '</p>' +
          '<p style="margin:0;font-size:12px;color:#888888;">' + leaf(coverMeta(meta)) + '</p>' +
          '</section>' +
          '<section style="background:#1a1a1a;padding:10px 20px;display:flex;align-items:center;justify-content:space-between;">' +
          '<span style="font-family:' + FONT_MONO + ';font-size:11px;color:#ffffff;letter-spacing:1px;">' +
          leaf('公众号 · 测评') +
          '</span>' +
          '<span style="font-family:' + FONT_MONO + ';font-size:11px;color:#A7F3D0;letter-spacing:1px;">' +
          leaf('TICKET') +
          '</span>' +
          '</section>' +
          '</section>'
        )
      },
      toc(sections) {
        const picks = sections.slice(0, 3)
        return (
          '<section style="margin:0 0 26px;border:1.5px dashed #A7F3D0;border-radius:10px;padding:16px 18px;background:#fffef8;">' +
          '<p style="margin:0 0 10px;font-family:' + FONT_MONO + ';font-size:10px;letter-spacing:2px;color:#059669;">' +
          leaf('CONTENTS // 看点') +
          '</p>' +
          picks
            .map(
              (section, index) =>
                '<section style="display:flex;gap:10px;padding:4px 0;">' +
                '<span style="font-family:' + FONT_MONO + ';font-size:11px;font-weight:700;color:#1a1a1a;">' +
                leaf(pad2(index + 1)) +
                '</span>' +
                '<p style="margin:0;font-size:12.5px;color:#555555;">' + wrapLeaf(escapeHtml(section.title)) + '</p>' +
                '</section>',
            )
            .join('') +
          '</section>'
        )
      },
      intro(text) {
        return (
          '<section style="margin:0 0 26px;background:#F0FDF4;border:2px solid #1a1a1a;border-radius:12px;padding:20px;box-shadow:4px 4px 0 #A7F3D0;">' +
          '<p style="margin:0 0 8px;font-family:' + FONT_MONO + ';font-size:10px;letter-spacing:2px;color:#059669;">' +
          leaf('TL;DR') +
          '</p>' +
          '<p style="margin:0;font-size:15px;font-weight:700;color:#1a1a1a;line-height:1.85;text-align:justify;">' +
          inline(text, THEME_TICKET) +
          '</p>' +
          '</section>'
        )
      },
      section(num, title, en, last, content) {
        return (
          '<section style="margin-top:38px;">' +
          '<section style="display:flex;align-items:center;gap:12px;margin-bottom:14px;padding-bottom:12px;border-bottom:1.5px dashed #D1D5DB;">' +
          '<span style="flex:none;background:#1a1a1a;color:#ffffff;font-family:' + FONT_MONO + ';font-size:13px;font-weight:700;border-radius:6px;padding:4px 9px;line-height:1.2;">' +
          leaf(last ? 'FIN' : pad2(num)) +
          '</span>' +
          '<p style="margin:0;font-size:18px;font-weight:900;color:#1a1a1a;line-height:1.4;">' +
          inline(title, THEME_TICKET) +
          '</p>' +
          '</section>' +
          '<p style="margin:0 0 16px;font-family:' + FONT_MONO + ';font-size:10px;letter-spacing:1.5px;color:#999999;">' +
          leaf(en) +
          '</p>' +
          content +
          '</section>'
        )
      },
      sub(text) {
        return (
          '<p style="margin:26px 0 12px;font-size:15px;font-weight:800;color:#1a1a1a;line-height:1.5;">' +
          '<span style="background:#DCFCE7;border-radius:4px;padding:2px 8px;">' +
          inline(text, THEME_TICKET) +
          '</span>' +
          '</p>'
        )
      },
      p(text) {
        return (
          '<p style="margin:0 0 16px;font-size:14px;line-height:1.9;text-align:justify;">' +
          inline(text, THEME_TICKET) +
          '</p>'
        )
      },
      quote(text) {
        return (
          '<section style="margin:0 0 18px;background:#F0FDF4;border:1px dashed #A7F3D0;border-radius:10px;padding:14px 16px;">' +
          '<p style="margin:0;font-size:14px;color:#065F46;line-height:1.85;text-align:justify;">' +
          inline(text, THEME_TICKET) +
          '</p>' +
          '</section>'
        )
      },
      codeblock(block) {
        const rows = String(block.code)
          .split('\n')
          .map(
            (line) =>
              '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:12px;line-height:1.75;color:#1F2937;">' +
              leaf(escapeHtml(line) || '&nbsp;') +
              '</p>',
          )
          .join('')
        return (
          '<section style="margin:0 0 18px;background:#F3F4F6;border-left:4px solid #1a1a1a;border-radius:0 8px 8px 0;padding:12px 14px;">' +
          rows +
          '</section>'
        )
      },
      list(items, ordered) {
        return genericList(items, ordered, THEME_TICKET)
      },
      image(src, alt) {
        return genericImage(src, alt, THEME_TICKET.colors)
      },
      hr() {
        return '<section style="margin:26px 0;border-top:1.5px dashed #D1D5DB;">' + leaf('<br>') + '</section>'
      },
      table(block) {
        return genericTable(block, THEME_TICKET)
      },
      signature(author) {
        return (
          '<p style="margin:26px 0 14px;font-size:13px;color:#888888;line-height:1.9;">' +
          wrapLeaf(escapeHtml(signatureText(author))) +
          '</p>'
        )
      },
      cta() {
        return (
          '<section style="margin-top:26px;background:#fffef8;border:2px solid #1a1a1a;border-radius:12px;overflow:hidden;box-shadow:4px 4px 0 #1a1a1a;">' +
          '<section style="padding:20px 18px;text-align:center;">' +
          '<p style="margin:0 0 14px;font-size:13px;font-weight:700;color:#1a1a1a;line-height:1.7;">' +
          leaf('这张票用完了，点个赞、转发、推荐再走？') +
          '</p>' +
          '<section style="display:flex;justify-content:center;gap:10px;">' +
          ['点赞', '转发', '推荐']
            .map(
              (label) =>
                '<span style="font-family:' + FONT_MONO + ';font-size:11px;font-weight:700;color:#1a1a1a;border:1.5px solid #1a1a1a;border-radius:20px;padding:4px 12px;">' +
                leaf(label) +
                '</span>',
            )
            .join('') +
          '</section>' +
          '</section>' +
          '<section style="border-top:1px dashed #A7F3D0;padding:8px 18px;text-align:center;">' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;color:#999999;letter-spacing:2px;">' +
          leaf('THANKS FOR READING') +
          '</span>' +
          '</section>' +
          '</section>'
        )
      },
    }

    /* ---------- 主题 6：橄榄手记 ---------- */
    const THEME_OLIVE = {
      id: 'olive-journal',
      name: '橄榄手记',
      dot: '#ed7b2f',
      desc: '内刊 / 深度评测 / 复盘',
      bodySize: '14px',
      colors: {
        primary: '#1e1f23',
        soft: '#ed7b2f',
        tint: '#eeefe9',
        text: '#4d4f46',
        mute: '#9ea096',
        line: '#bfc1b7',
        card: '#fdfdf8',
        bg: '#fdfdf8',
        title: '#23251d',
      },
      container:
        'max-width:677px;margin:0 auto;padding:8px;background:#fdfdf8;color:#4d4f46;font-family:' +
        FONT_SANS +
        ';font-size:14px;line-height:1.75;letter-spacing:0.3px;overflow-x:hidden;border-radius:6px;',
      bold: (t) => '<strong style="color:#23251d;font-weight:700;">' + t + '</strong>',
      hl: (t) => '<span style="background:#f6e3d2;border-radius:3px;padding:1px 4px;">' + t + '</span>',
      mark: (t) => '<span style="background:#f6e3d2;">' + t + '</span>',
      underline: (t) => '<span style="border-bottom:2px solid #ed7b2f;font-weight:600;color:#23251d;">' + t + '</span>',
      codeTag: (t) =>
        '<span style="background:#eeefe9;color:#1e1f23;border-radius:3px;padding:1px 5px;font-family:' +
        FONT_MONO + ';font-size:0.92em;">' + t + '</span>',
      cover(title, meta) {
        return (
          '<section style="margin:0 0 26px;background:#fdfdf8;border:1px solid #bfc1b7;border-radius:6px;overflow:hidden;">' +
          '<section style="background:#1e1f23;padding:9px 18px;display:flex;align-items:center;justify-content:space-between;">' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;letter-spacing:2px;color:#fdfdf8;">' +
          leaf('IN-HOUSE JOURNAL') +
          '</span>' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;color:#9ea096;letter-spacing:1px;">' +
          leaf('VOL.01') +
          '</span>' +
          '</section>' +
          '<section style="padding:24px 20px 22px;">' +
          '<p style="margin:0 0 10px;font-size:11px;font-weight:700;letter-spacing:2px;color:#ed7b2f;">' +
          leaf('深度 · NOTE') +
          '</p>' +
          '<p style="margin:0;font-size:25px;font-weight:800;color:#23251d;line-height:1.38;letter-spacing:-0.3px;">' +
          inline(title, THEME_OLIVE) +
          '</p>' +
          '<section style="width:40px;height:3px;background:#ed7b2f;margin:14px 0 12px;">' + leaf('<br>') + '</section>' +
          '<p style="margin:0;font-size:12px;color:#65675e;">' + leaf(coverMeta(meta)) + '</p>' +
          '</section>' +
          '</section>'
        )
      },
      toc(sections) {
        const picks = sections.slice(0, 3)
        return (
          '<section style="margin:0 0 28px;border:1px solid #bfc1b7;border-radius:6px;padding:16px 18px;background:#fdfdf8;">' +
          '<p style="margin:0 0 10px;font-size:10px;font-weight:700;letter-spacing:2px;color:#ed7b2f;">' +
          leaf('本期目录 · CONTENTS') +
          '</p>' +
          picks
            .map(
              (section, index) =>
                '<section style="display:flex;gap:10px;padding:5px 0;border-bottom:1px solid #eeefe9;">' +
                '<span style="font-family:' + FONT_MONO + ';font-size:11px;color:#ed7b2f;font-weight:700;">' +
                leaf(pad2(index + 1)) +
                '</span>' +
                '<p style="margin:0;font-size:12.5px;color:#4d4f46;line-height:1.6;">' +
                wrapLeaf(escapeHtml(section.title)) +
                '</p>' +
                '</section>',
            )
            .join('') +
          '</section>'
        )
      },
      intro(text) {
        return (
          '<section style="margin:0 0 26px;border-left:3px solid #ed7b2f;background:#eeefe9;border-radius:0 6px 6px 0;padding:18px 18px;">' +
          '<p style="margin:0 0 6px;font-size:10px;font-weight:700;letter-spacing:2px;color:#65675e;">' +
          leaf('编者按') +
          '</p>' +
          '<p style="margin:0;font-size:15px;font-weight:700;color:#23251d;line-height:1.85;text-align:justify;">' +
          inline(text, THEME_OLIVE) +
          '</p>' +
          '</section>'
        )
      },
      section(num, title, en, last, content) {
        return (
          '<section style="margin-top:34px;">' +
          '<section style="display:flex;align-items:center;gap:10px;background:#1e1f23;border-radius:6px;padding:10px 14px;margin-bottom:18px;">' +
          '<span style="font-family:' + FONT_MONO + ';font-size:12px;font-weight:700;color:#ed7b2f;">' +
          leaf(last ? '∞' : pad2(num)) +
          '</span>' +
          '<span style="width:1px;height:13px;background:#65675e;">' + leaf('<br>') + '</span>' +
          '<p style="margin:0;font-size:15px;font-weight:700;color:#fdfdf8;min-width:0;">' +
          inline(title, THEME_OLIVE) +
          '</p>' +
          '</section>' +
          '<p style="margin:-8px 0 16px;font-family:' + FONT_MONO + ';font-size:10px;letter-spacing:1.5px;color:#9ea096;">' +
          leaf(en) +
          '</p>' +
          content +
          '</section>'
        )
      },
      sub(text) {
        return (
          '<p style="margin:24px 0 10px;font-size:15px;font-weight:800;color:#23251d;line-height:1.5;border-bottom:1px solid #bfc1b7;padding-bottom:6px;">' +
          inline(text, THEME_OLIVE) +
          '</p>'
        )
      },
      p(text) {
        return (
          '<p style="margin:0 0 16px;font-size:14px;line-height:1.9;text-align:justify;">' +
          inline(text, THEME_OLIVE) +
          '</p>'
        )
      },
      quote(text) {
        return (
          '<section style="margin:0 0 18px;border-left:3px solid #1e1f23;background:#eeefe9;border-radius:0 6px 6px 0;padding:14px 16px;">' +
          '<p style="margin:0;font-size:14px;color:#23251d;line-height:1.9;text-align:justify;">' +
          inline(text, THEME_OLIVE) +
          '</p>' +
          '</section>'
        )
      },
      codeblock(block) {
        const rows = String(block.code)
          .split('\n')
          .map(
            (line) =>
              '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:12px;line-height:1.8;color:#23251d;">' +
              leaf(escapeHtml(line) || '&nbsp;') +
              '</p>',
          )
          .join('')
        return (
          '<section style="margin:0 0 18px;background:#eeefe9;border-left:3px solid #ed7b2f;border-radius:0 6px 6px 0;padding:14px 16px;">' +
          rows +
          '</section>'
        )
      },
      list(items, ordered) {
        return genericList(items, ordered, THEME_OLIVE)
      },
      image(src, alt) {
        return genericImage(src, alt, THEME_OLIVE.colors)
      },
      hr() {
        return '<section style="margin:24px 0;height:1px;background:#bfc1b7;">' + leaf('<br>') + '</section>'
      },
      table(block) {
        return genericTable(block, THEME_OLIVE)
      },
      signature(author) {
        return (
          '<p style="margin:26px 0 12px;font-size:12px;color:#65675e;line-height:1.9;border-top:1px solid #bfc1b7;padding-top:12px;">' +
          wrapLeaf(escapeHtml(signatureText(author))) +
          '</p>'
        )
      },
      cta() {
        return (
          '<section style="margin-top:24px;border:1px solid #bfc1b7;border-radius:6px;overflow:hidden;">' +
          '<section style="background:#1e1f23;padding:8px 16px;">' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;letter-spacing:2px;color:#fdfdf8;">' +
          leaf('READER CTA') +
          '</span>' +
          '</section>' +
          '<section style="padding:20px 18px;text-align:center;background:#fdfdf8;">' +
          '<p style="margin:0 0 14px;font-size:13px;font-weight:700;color:#23251d;line-height:1.7;">' +
          leaf('读到这里，点个赞、转发、推荐，下期内刊见。') +
          '</p>' +
          '<section style="display:flex;justify-content:center;gap:10px;">' +
          ['点赞', '转发', '推荐']
            .map(
              (label) =>
                '<span style="font-size:11px;font-weight:700;color:#fdfdf8;background:#1e1f23;border-radius:4px;padding:4px 14px;">' +
                leaf(label) +
                '</span>',
            )
            .join('') +
          '</section>' +
          '</section>' +
          '</section>'
        )
      },
    }

    /* ---------- 主题 7：每日简报 ---------- */
    const THEME_DAILY = {
      id: 'daily-brief',
      name: '每日简报',
      dot: '#0D9488',
      desc: '每日速看 / 资讯聚合',
      bodySize: '14px',
      colors: {
        primary: '#0D9488',
        soft: '#5EEAD4',
        tint: '#F0FDFA',
        text: '#374151',
        mute: '#9CA3AF',
        line: '#E5E7EB',
        card: '#F9FAFB',
        bg: '#ffffff',
        title: '#111827',
      },
      container:
        'max-width:677px;margin:0 auto;padding:10px 0 0;background:#ffffff;color:#374151;font-family:' +
        FONT_SANS +
        ';font-size:14px;line-height:1.8;letter-spacing:0.2px;overflow-x:hidden;',
      bold: (t) => '<strong style="color:#0F172A;font-weight:700;">' + t + '</strong>',
      hl: (t) => '<span style="background:#CCFBF1;padding:1px 3px;">' + t + '</span>',
      mark: (t) => '<span style="background:#F0FDFA;">' + t + '</span>',
      underline: (t) => '<span style="border-bottom:2px solid #5EEAD4;font-weight:600;">' + t + '</span>',
      codeTag: (t) =>
        '<span style="background:#F3F4F6;color:#0F766E;border-radius:3px;padding:1px 5px;font-family:' + FONT_MONO + ';font-size:0.92em;">' + t + '</span>',
      cover(title, meta) {
        return (
          '<section style="margin:0 0 22px;padding:12px 0 16px;border-bottom:2px solid #111827;">' +
          '<section style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;letter-spacing:2px;color:#0D9488;font-weight:700;">' +
          leaf('DAILY BRIEF') +
          '</span>' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;color:#9CA3AF;">' +
          leaf(meta.date) +
          '</span>' +
          '</section>' +
          '<p style="margin:0 0 8px;font-size:24px;font-weight:800;color:#111827;line-height:1.35;letter-spacing:-0.3px;">' +
          inline(title, THEME_DAILY) +
          '</p>' +
          '<p style="margin:0;font-size:11px;color:#6B7280;">' +
          leaf(meta.words + ' 字 · ' + meta.items + ' 条') +
          '</p>' +
          '</section>'
        )
      },
      intro(text) {
        return (
          '<section style="margin:0 0 20px;padding:2px 0 2px 12px;border-left:2px solid #0D9488;">' +
          '<p style="margin:0 0 4px;font-size:10px;letter-spacing:2px;color:#0D9488;">' + leaf('今日导语') + '</p>' +
          '<p style="margin:0;font-size:14px;font-weight:500;color:#334155;line-height:1.85;">' + inline(text, THEME_DAILY) + '</p>' +
          '</section>'
        )
      },
      section(num, title, en, last, content) {
        return (
          '<section style="margin-top:30px;">' +
          '<section style="display:flex;align-items:baseline;gap:10px;padding-bottom:8px;border-bottom:1px solid #E5E7EB;margin-bottom:14px;">' +
          '<span style="font-family:' + FONT_MONO + ';font-size:12px;font-weight:700;color:#0D9488;">' + leaf(pad2(num)) + '</span>' +
          '<p style="margin:0;flex:1;font-size:16px;font-weight:700;color:#111827;line-height:1.5;">' + inline(title, THEME_DAILY) + '</p>' +
          '<span style="font-size:9px;letter-spacing:1px;color:#9CA3AF;">' + leaf(en) + '</span>' +
          '</section>' +
          content +
          '</section>'
        )
      },
      sub(text) {
        return (
          '<p style="margin:22px 0 10px;font-size:15px;font-weight:700;color:#0F172A;line-height:1.5;">' +
          '<span style="color:#0D9488;">▍</span> ' + inline(text, THEME_DAILY) + '</p>'
        )
      },
      p(text) {
        return '<p style="margin:0 0 12px;font-size:14px;line-height:1.85;text-align:justify;">' + inline(text, THEME_DAILY) + '</p>'
      },
      quote(text) {
        return (
          '<section style="margin:0 0 16px;padding-left:12px;border-left:2px solid #CBD5E1;">' +
          '<p style="margin:0;font-size:13px;color:#4B5563;line-height:1.85;">' + inline(text, THEME_DAILY) + '</p>' +
          '</section>'
        )
      },
      codeblock(block) {
        const rows = String(block.code)
          .split('\n')
          .map((line) => '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:12px;line-height:1.75;color:#334155;">' + leaf(escapeHtml(line) || '&nbsp;') + '</p>')
          .join('')
        return '<section style="margin:0 0 16px;padding:12px 14px;background:#F9FAFB;border:1px solid #E5E7EB;border-radius:4px;">' + rows + '</section>'
      },
      list(items, ordered) {
        return genericList(items, ordered, THEME_DAILY)
      },
      image(src, alt) {
        return genericImage(src, alt, THEME_DAILY.colors)
      },
      hr() {
        return '<section style="margin:22px 0;height:1px;background:#E5E7EB;">' + leaf('<br>') + '</section>'
      },
      table(block) {
        return genericTable(block, THEME_DAILY)
      },
      signature(author) {
        return (
          '<p style="margin:24px 0 10px;padding-top:12px;border-top:1px solid #E5E7EB;font-size:12px;color:#6B7280;line-height:1.9;">' +
          wrapLeaf(escapeHtml(signatureText(author))) +
          '</p>'
        )
      },
      cta() {
        return (
          '<section style="margin-top:26px;padding:16px 0;border-top:1px solid #E5E7EB;border-bottom:1px solid #E5E7EB;text-align:center;">' +
          '<p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#111827;line-height:1.8;">' +
          leaf('觉得有用，点个赞、转发、推荐三连。') +
          '</p>' +
          '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:9px;letter-spacing:3px;color:#9CA3AF;">' + leaf('THANKS FOR READING') + '</p>' +
          '</section>'
        )
      },
    }

    /* ---------- 主题 8：图解卡 ---------- */
    const THEME_INFOGRAPHIC = {
      id: 'infographic',
      name: '图解卡',
      dot: '#2563EB',
      desc: '一图看懂 / 原理解释',
      bodySize: '15px',
      colors: {
        primary: '#2563EB',
        soft: '#DBEAFE',
        tint: '#EFF6FF',
        text: '#334155',
        mute: '#94A3B8',
        line: '#E2E8F0',
        card: '#F8FAFC',
        bg: '#ffffff',
        title: '#0F172A',
      },
      container:
        'max-width:677px;margin:0 auto;padding:12px 0 0;background:#ffffff;color:#334155;font-family:' +
        FONT_SANS +
        ';font-size:15px;line-height:1.85;letter-spacing:0.2px;overflow-x:hidden;',
      bold: (t) => '<strong style="color:#0F172A;font-weight:800;">' + t + '</strong>',
      hl: (t) => '<span style="background:#DBEAFE;padding:1px 4px;border-radius:2px;">' + t + '</span>',
      mark: (t) => '<span style="background:#EFF6FF;">' + t + '</span>',
      underline: (t) => '<span style="border-bottom:2px solid #93C5FD;font-weight:700;">' + t + '</span>',
      codeTag: (t) =>
        '<span style="background:#EFF6FF;color:#1D4ED8;padding:1px 5px;font-family:' + FONT_MONO + ';font-size:0.92em;">' + t + '</span>',
      cover(title, meta) {
        return (
          '<section style="margin:0 0 26px;border:2px solid #0F172A;padding:16px 18px 14px;">' +
          '<section style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;font-weight:700;letter-spacing:2px;color:#2563EB;">' + leaf('FIG.01 · EXPLAINER') + '</span>' +
          '<span style="font-family:' + FONT_MONO + ';font-size:10px;color:#94A3B8;">' + leaf(meta.date) + '</span>' +
          '</section>' +
          '<p style="margin:0 0 10px;font-size:25px;font-weight:800;color:#0F172A;line-height:1.35;letter-spacing:-0.5px;">' + inline(title, THEME_INFOGRAPHIC) + '</p>' +
          '<section style="height:2px;background:#2563EB;margin:0 0 10px;"></section>' +
          '<p style="margin:0;font-size:11px;color:#64748B;">' + leaf(meta.words + ' 字 · ' + meta.sections + ' 张卡片') + '</p>' +
          '</section>'
        )
      },
      intro(text) {
        return (
          '<section style="margin:0 0 22px;padding:16px 18px;background:#F8FAFC;border:1px solid #E2E8F0;">' +
          '<p style="margin:0 0 6px;font-family:' + FONT_MONO + ';font-size:10px;letter-spacing:2px;color:#2563EB;">' + leaf('一句话原理') + '</p>' +
          '<p style="margin:0;font-size:16px;font-weight:700;color:#0F172A;line-height:1.8;">' + inline(text, THEME_INFOGRAPHIC) + '</p>' +
          '</section>'
        )
      },
      section(num, title, en, last, content) {
        return (
          '<section style="margin-top:32px;">' +
          '<section style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">' +
          '<span style="flex:none;width:34px;height:34px;line-height:30px;text-align:center;border:2px solid #2563EB;border-radius:50%;font-family:' + FONT_MONO + ';font-size:13px;font-weight:700;color:#2563EB;">' + leaf(pad2(num)) + '</span>' +
          '<p style="margin:0;font-size:18px;font-weight:800;color:#0F172A;line-height:1.4;">' + inline(title, THEME_INFOGRAPHIC) + '</p>' +
          '</section>' +
          '<section style="height:2px;background:#0F172A;margin-bottom:16px;"></section>' +
          content +
          '</section>'
        )
      },
      sub(text) {
        return (
          '<p style="margin:24px 0 10px;font-size:16px;font-weight:800;color:#1D4ED8;line-height:1.55;border-bottom:2px solid #DBEAFE;padding-bottom:5px;">' +
          inline(text, THEME_INFOGRAPHIC) +
          '</p>'
        )
      },
      p(text) {
        return '<p style="margin:0 0 14px;font-size:15px;line-height:1.85;text-align:justify;">' + inline(text, THEME_INFOGRAPHIC) + '</p>'
      },
      quote(text) {
        return (
          '<section style="margin:0 0 18px;padding:14px 16px;border-left:4px solid #2563EB;background:#EFF6FF;">' +
          '<p style="margin:0;font-size:16px;font-weight:700;color:#0F172A;line-height:1.8;">' + inline(text, THEME_INFOGRAPHIC) + '</p>' +
          '</section>'
        )
      },
      codeblock(block) {
        const rows = String(block.code)
          .split('\n')
          .map((line) => '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:12px;line-height:1.75;color:#334155;">' + leaf(escapeHtml(line) || '&nbsp;') + '</p>')
          .join('')
        return '<section style="margin:0 0 18px;padding:12px 14px;border:1px solid #E2E8F0;background:#F8FAFC;">' + rows + '</section>'
      },
      list(items, ordered) {
        return genericList(items, ordered, THEME_INFOGRAPHIC)
      },
      image(src, alt) {
        return genericImage(src, alt, THEME_INFOGRAPHIC.colors)
      },
      hr() {
        return '<section style="margin:24px 0;border-top:2px dashed #CBD5E1;">' + leaf('<br>') + '</section>'
      },
      table(block) {
        return genericTable(block, THEME_INFOGRAPHIC)
      },
      signature(author) {
        return '<p style="margin:26px 0 10px;font-size:12px;color:#64748B;line-height:1.9;">' + wrapLeaf(escapeHtml(signatureText(author))) + '</p>'
      },
      cta() {
        return (
          '<section style="margin-top:26px;border:2px solid #0F172A;padding:16px;text-align:center;">' +
          '<p style="margin:0 0 6px;font-size:13px;font-weight:800;color:#0F172A;line-height:1.8;">' + leaf('看完这一张，点个赞、转发、推荐。') + '</p>' +
          '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:9px;letter-spacing:3px;color:#94A3B8;">' + leaf('END OF FIGURE') + '</p>' +
          '</section>'
        )
      },
    }

    /* ---------- 主题 9：财经简报 ---------- */
    const THEME_BRIEF = {
      id: 'business-brief',
      name: '财经简报',
      dot: '#D97706',
      desc: '独角兽观察 / 商业分析',
      bodySize: '15px',
      colors: {
        primary: '#0F172A',
        soft: '#FCD34D',
        tint: '#FFFBEB',
        text: '#334155',
        mute: '#94A3B8',
        line: '#E2E8F0',
        card: '#F8FAFC',
        bg: '#ffffff',
        title: '#0F172A',
      },
      container:
        'max-width:677px;margin:0 auto;padding:10px 0 0;background:#ffffff;color:#334155;font-family:' +
        FONT_SANS +
        ';font-size:15px;line-height:1.8;letter-spacing:0.2px;overflow-x:hidden;',
      bold: (t) => '<strong style="color:#0F172A;font-weight:700;">' + t + '</strong>',
      hl: (t) => '<span style="background:#FEF3C7;padding:1px 4px;">' + t + '</span>',
      mark: (t) => '<span style="background:#FFFBEB;">' + t + '</span>',
      underline: (t) => '<span style="border-bottom:2px solid #FCD34D;font-weight:600;">' + t + '</span>',
      codeTag: (t) =>
        '<span style="background:#F1F5F9;color:#0F172A;padding:1px 5px;font-family:' + FONT_MONO + ';font-size:0.92em;">' + t + '</span>',
      cover(title, meta) {
        return (
          '<section style="margin:0 0 26px;background:#0F172A;padding:22px 20px;">' +
          '<p style="margin:0 0 12px;font-family:' + FONT_MONO + ';font-size:10px;letter-spacing:2px;color:#FCD34D;">' + leaf('BUSINESS BRIEF · 商业观察') + '</p>' +
          '<p style="margin:0 0 14px;font-family:' + FONT_SERIF + ';font-size:24px;font-weight:700;color:#FFFFFF;line-height:1.45;">' + inline(title, THEME_BRIEF) + '</p>' +
          '<section style="height:1px;background:rgba(255,255,255,0.18);margin-bottom:10px;"></section>' +
          '<p style="margin:0;font-size:11px;color:#94A3B8;">' + leaf(meta.words + ' 字 · ' + meta.sections + ' 节 · ' + meta.date) + '</p>' +
          '</section>'
        )
      },
      intro(text) {
        return (
          '<section style="margin:0 0 22px;padding:16px 18px;background:#FFFBEB;border-left:3px solid #D97706;">' +
          '<p style="margin:0 0 5px;font-size:10px;letter-spacing:2px;color:#B45309;font-weight:700;">' + leaf('摘要') + '</p>' +
          '<p style="margin:0;font-size:15px;font-weight:600;color:#0F172A;line-height:1.8;">' + inline(text, THEME_BRIEF) + '</p>' +
          '</section>'
        )
      },
      section(num, title, en, last, content) {
        return (
          '<section style="margin-top:30px;">' +
          '<section style="display:flex;align-items:flex-start;gap:12px;margin-bottom:12px;">' +
          '<span style="flex:none;background:#0F172A;color:#FCD34D;font-family:' + FONT_MONO + ';font-size:12px;font-weight:700;padding:3px 7px;line-height:1.4;">' + leaf(pad2(num)) + '</span>' +
          '<section style="flex:1;min-width:0;">' +
          '<p style="margin:0;font-family:' + FONT_SERIF + ';font-size:19px;font-weight:700;color:#0F172A;line-height:1.45;">' + inline(title, THEME_BRIEF) + '</p>' +
          '<p style="margin:3px 0 0;font-family:' + FONT_MONO + ';font-size:9px;letter-spacing:1.5px;color:#94A3B8;">' + leaf(en) + '</p>' +
          '</section>' +
          '</section>' +
          '<section style="height:1px;background:#E2E8F0;margin-bottom:16px;"></section>' +
          content +
          '</section>'
        )
      },
      sub(text) {
        return (
          '<p style="margin:22px 0 10px;font-size:16px;font-weight:700;color:#B45309;line-height:1.55;">' +
          inline(text, THEME_BRIEF) + '</p>'
        )
      },
      p(text) {
        return '<p style="margin:0 0 14px;font-size:15px;line-height:1.85;text-align:justify;">' + inline(text, THEME_BRIEF) + '</p>'
      },
      quote(text) {
        return (
          '<section style="margin:0 0 18px;padding:12px 14px;background:#F8FAFC;border-left:3px solid #0F172A;">' +
          '<p style="margin:0;font-size:14px;color:#334155;line-height:1.8;">' + inline(text, THEME_BRIEF) + '</p>' +
          '</section>'
        )
      },
      codeblock(block) {
        const rows = String(block.code)
          .split('\n')
          .map((line) => '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:12px;line-height:1.75;color:#334155;">' + leaf(escapeHtml(line) || '&nbsp;') + '</p>')
          .join('')
        return '<section style="margin:0 0 18px;padding:12px 14px;background:#F1F5F9;">' + rows + '</section>'
      },
      list(items, ordered) {
        return genericList(items, ordered, THEME_BRIEF)
      },
      image(src, alt) {
        return genericImage(src, alt, THEME_BRIEF.colors)
      },
      hr() {
        return '<section style="margin:24px 0;height:1px;background:#E2E8F0;">' + leaf('<br>') + '</section>'
      },
      table(block) {
        return genericTable(block, THEME_BRIEF)
      },
      signature(author) {
        return '<p style="margin:26px 0 10px;font-size:12px;color:#64748B;line-height:1.9;">' + wrapLeaf(escapeHtml(signatureText(author))) + '</p>'
      },
      cta() {
        return (
          '<section style="margin-top:26px;background:#0F172A;padding:18px 20px;text-align:center;">' +
          '<p style="margin:0 0 10px;font-size:13px;font-weight:600;color:#FFFFFF;line-height:1.8;">' + leaf('如果这份简报有用，点个赞、转发、推荐。') + '</p>' +
          '<p style="margin:0;font-family:' + FONT_MONO + ';font-size:9px;letter-spacing:3px;color:#94A3B8;">' + leaf('BUSINESS BRIEF') + '</p>' +
          '</section>'
        )
      },
    }

    const THEMES = [THEME_MOYU, THEME_RED, THEME_GRAPHITE, THEME_ZEN, THEME_TICKET, THEME_OLIVE, THEME_DAILY, THEME_INFOGRAPHIC, THEME_BRIEF]

    function themeById(id) {
      for (const theme of THEMES) if (theme.id === id) return theme
      return THEMES[0]
    }

    /* ============================================================
       渲染 + 合规校验
       ============================================================ */

    function renderBlock(block, T) {
      switch (block.type) {
        case 'p':
          return T.p(block.text)
        case 'h3':
          return T.sub(block.text)
        case 'quote':
          return T.quote(block.text)
        case 'code':
          return T.codeblock(block)
        case 'ul':
          return T.list(block.items, false)
        case 'ol':
          return T.list(block.items, true)
        case 'img':
          return T.image(block.src, block.alt)
        case 'hr':
          return T.hr()
        case 'table':
          return T.table(block)
        default:
          return ''
      }
    }

    function countWords(text) {
      const matched = String(text || '').match(/[\u4e00-\u9fff]/g)
      const chinese = matched ? matched.length : 0
      const latin = (String(text || '').match(/[A-Za-z0-9]+/g) || []).length
      return chinese + latin
    }

    function renderArticle(markdown, options) {
      const opts = options || {}
      const T = themeById(opts.theme)
      const doc = parseMarkdown(markdown || '')
      const title = String(opts.title || doc.title || '').trim() || '未命名文章'
      const author = String(opts.author || '').trim()
      const meta = {
        words: countWords(markdown),
        sections: doc.sections.length,
        items: doc.sections.filter((section) => !/^(?:[一二三四五六七八九十百\d]+[、.．｜|：:\s]+)?(?:写在最后|总结|结语|尾声|后记|参考来源|参考资料|参考文献|来源清单)\s*$/.test(section.title.trim())).length,
        date: formatDate(),
      }

      const parts = [T.cover(title, meta)]
      // 目录（本文看点）默认不做：只截前 3 章时容易和长文对不上，用户明确要求删除。
      // 需要时可在 renderArticle 里恢复 parts.push(T.toc(doc.sections))。
      if (doc.intro) parts.push(T.intro(doc.intro))
      for (const block of doc.lead) parts.push(renderBlock(block, T))
      doc.sections.forEach((section, index) => {
        const content = section.blocks.map((block) => renderBlock(block, T)).join('')
        parts.push(T.section(index + 1, section.title, section.en, index === doc.sections.length - 1, content))
      })
      if (author) parts.push(T.signature(author))
      parts.push(T.cta())

      const html = '<section style="' + T.container + '">' + parts.join('') + '</section>'
      const report = validate(html)
      return {
        html,
        theme: T,
        title,
        doc,
        meta,
        report,
        plainText: String(markdown || '').replace(/[#>*`\-+~=|!\[\]()]/g, ' '),
      }
    }

    const FORBIDDEN = [
      [/<div[\s>]/i, '包含 <div> 标签，公众号会丢弃'],
      [/<style[\s>]/i, '包含 <style> 标签，公众号会丢弃'],
      [/<script[\s>]/i, '包含 <script> 标签'],
      [/\sclass\s*=/i, '包含 class 属性'],
      [/\sid\s*=/i, '包含 id 属性'],
      [/position\s*:\s*(fixed|absolute|sticky)/i, '包含 position:fixed/absolute/sticky'],
      [/\bfloat\s*:/i, '包含 float 布局'],
      [/@media/i, '包含 @media 查询'],
      [/@keyframes/i, '包含 @keyframes 动画'],
      [/display\s*:\s*grid/i, '包含 display:grid'],
      [/var\s*\(\s*--/i, '包含 CSS 变量'],
    ]

    function validate(html) {
      const errors = []
      const warnings = []
      for (const [pattern, message] of FORBIDDEN) {
        if (pattern.test(html)) errors.push(message)
      }
      const gradients = (html.match(/linear-gradient/gi) || []).length
      if (gradients > 0) {
        warnings.push('包含 ' + gradients + ' 处渐变背景，公众号可能提示 darkmode-no-gradient')
      }
      const text = html.replace(/<[^>]+>/g, '')
      const halfPunct = (text.match(/[,;!?:]/g) || []).length
      if (halfPunct > 0) {
        warnings.push('正文有 ' + halfPunct + ' 处半角标点，建议改成全角')
      }
      const straightQuotes = (text.match(/["']/g) || []).length
      if (straightQuotes > 0) {
        warnings.push('正文有 ' + straightQuotes + ' 处英文直引号，建议改成弯引号')
      }
      const leafCount = (html.match(/<span leaf="">/g) || []).length
      if (leafCount === 0) errors.push('没有任何 <span leaf=""> 包裹，粘贴后样式会丢失')
      const textNodes = (html.match(/<span leaf="">[^<]+<\/span>/g) || []).length
      return {
        errors,
        warnings,
        leafCount,
        textNodes,
        gradients,
        halfPunct,
        straightQuotes,
        ok: errors.length === 0,
      }
    }


    const SAMPLE_MD = [
      '# 做了些爆款 Skills 以后，我对 Skills 的看法',
      '',
      '> Agent 时代最稀缺的，是把人的经验、工作流和品味，变成可以分发、调用、迭代的==能力商品==。',
      '',
      '我最近几次聊 Skills，有一个越来越明确的判断：大家都在说 Agent，但大多数人还没真正理解它。Agent 不是简单抹平能力差距，**而是在放大能力差距**。',
      '',
      '目标清晰、品味强的人会被 Agent 放大；目标混乱、没有判断的人，也会被放大混乱。而 Skill，正是弥合这道鸿沟的关键。',
      '',
      '## Skill 是能力商品',
      '',
      '我现在对 Skill 的一句话定义是：把专家经验、工作流、品味和工具调用，封装成可分发、可复用、可迭代的能力单元。',
      '',
      '它不是单纯的提示词，也不是传统意义上的 App，更像 Agent 时代的**能力商品**。用户不需要理解底层的 MCP、CLI、loop，只需要知道：它解决什么问题，产出什么结果。',
      '',
      '## 核心是把人的经验外化',
      '',
      '真正有价值的部分，是把人的审美、判断和经验固化进去。这要求创作者同时懂三件事：',
      '',
      '- 传统专业知识：决定你知道什么结果算好',
      '- AI 的上下限：决定你知道什么必须工程化兜底',
      '- 产品化思维：决定你知道用户场景和稳定性要求',
      '',
      '### 一个设计类 Skill 的例子',
      '',
      '它没有让图像模型一把梭生成 Logo，而是先生成 ==SVG 变体==，再做展示图。把 Logo 本体、展示场景、交互背景拆成不同层，分别用最适合的技术处理。',
      '',
      '## 好架构：中心短，辐射厚',
      '',
      '> 复杂 Skill 不怕有复杂内容，怕的是把复杂内容一次性塞给模型。文件系统本身就是一种上下文工程。',
      '',
      'SKILL.md 只放高信号流程；references 放重文档，按需读取；scripts 放确定性逻辑。更稳的架构是 **Thin Harness, Fat Skills**。',
      '',
      '## 像代码质量一样维护',
      '',
      '好 Skill 不是一次写完，它需要像代码质量一样维护。一个可靠的生命周期是：',
      '',
      '1. 先用真实任务找到它会错在哪里',
      '2. 把失败案例追加到 <u>gotchas</u>，而不是不断加长主流程',
      '3. 再做跨模型测试，看不同模型的差异',
      '',
      '其中 ~~gotchas 是整个 Skill 里最高价值的内容~~，因为正向原则模型往往已经知道，**负面边界才是专家经验**。',
      '',
      '## 写在最后',
      '',
      '每一次真实任务，都不只是在完成任务，而是在积累下一次能调用的能力资产。这就是个人产品在 Agent 时代的==复利飞轮==。',
    ].join('\n')

    function copyRichHtml(html) {
      const done = (ok) => ok
      const fallback = () => {
        const holder = document.createElement('div')
        holder.innerHTML = html
        holder.setAttribute('style', 'position:fixed;left:-99999px;top:0;width:600px;')
        document.body.appendChild(holder)
        const range = document.createRange()
        range.selectNodeContents(holder)
        const selection = window.getSelection()
        let ok = false
        if (selection) {
          selection.removeAllRanges()
          selection.addRange(range)
          try {
            ok = document.execCommand('copy')
          } catch {
            ok = false
          }
          selection.removeAllRanges()
        }
        document.body.removeChild(holder)
        return ok
      }
      if (navigator.clipboard && typeof window.ClipboardItem === 'function') {
        try {
          const item = new window.ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([html], { type: 'text/plain' }),
          })
          return navigator.clipboard.write([item]).then(
            () => done(true),
            () => done(fallback()),
          )
        } catch {
          /* 走降级路径 */
        }
      }
      return Promise.resolve(done(fallback()))
    }

    function downloadHtml(html, filename) {
      const doc =
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>' + escapeHtml(filename) + '</title></head>' +
        '<body style="margin:0;padding:24px 12px;background:#f5f5f5;display:flex;justify-content:center;">' +
        html +
        '</body></html>'
      const blob = new Blob([doc], { type: 'text/html;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    }

    function safeFileName(title) {
      return String(title || '公众号文章')
        .replace(/[\\/:*?"<>|\s]+/g, '_')
        .slice(0, 40)
    }


    /* ============================================================
       工作台样式（作用域 .mr-，跟随宿主主题 token）
       ============================================================ */

    const CSS = `
.mr-root{position:relative;display:flex;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);font:13px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.mr-root *{box-sizing:border-box}
.mr-root button,.mr-root input,.mr-root select,.mr-root textarea{font:inherit;color:inherit}
.mr-rail{flex:none;width:76px;display:flex;flex-direction:column;align-items:stretch;gap:2px;padding:12px 8px;border-right:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-specific-sidebar-fill,#fbfbfc)}
.mr-logo{height:34px;display:flex;align-items:center;justify-content:center;color:#059669;margin-bottom:8px}
.mr-nav{display:flex;flex-direction:column;gap:2px}
.mr-nav button{position:relative;height:44px;border:0;background:transparent;border-radius:9px;cursor:pointer;font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-secondary,#6b7280);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px}
.mr-nav button:hover{background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-primary,#1f2328)}
.mr-nav button[data-on="true"]{background:rgba(5,150,105,.10);color:#047857}
.mr-nav button[data-on="true"]:before{content:"";position:absolute;left:-8px;top:12px;bottom:12px;width:3px;border-radius:0 3px 3px 0;background:#059669}
.mr-nav .mr-badge{position:absolute;top:5px;right:10px;min-width:14px;height:14px;padding:0 4px;border-radius:7px;background:#059669;color:#fff;font-size:9px;line-height:14px;font-weight:700}
.mr-rail-foot{margin-top:auto;padding:8px 2px;font-size:9.5px;color:var(--dsw-alias-label-secondary,#9aa3af);text-align:center;line-height:1.4;word-break:break-all}
.mr-main{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}
.mr-top{flex:none;display:flex;align-items:center;gap:14px;height:60px;padding:0 20px;border-bottom:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-base,#fff)}
.mr-brand{display:flex;flex-direction:column;gap:1px;min-width:0}
.mr-brand b{font-size:15px;font-weight:700;letter-spacing:.2px}
.mr-brand span{font-size:11px;color:var(--dsw-alias-label-secondary,#8b93a0)}
.mr-stats{display:flex;gap:8px;margin-left:12px}
.mr-stat{display:flex;flex-direction:column;align-items:flex-start;padding:3px 10px;border-left:1px solid var(--dsw-alias-border-l1,#e6e8ec)}
.mr-stat b{font-size:15px;font-weight:750;line-height:1.2;font-variant-numeric:tabular-nums}
.mr-stat span{font-size:10px;color:var(--dsw-alias-label-secondary,#8b93a0)}
.mr-top .mr-spacer{flex:1}
.mr-btn{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 11px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-layer-1,#fff);font-size:12px;font-weight:550;cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s}
.mr-btn:hover{background:var(--dsw-alias-bg-layer-2,#f4f5f7);border-color:var(--dsw-alias-border-l2,#d6dae1)}
.mr-btn.primary{background:#059669;border-color:#059669;color:#fff}
.mr-btn.primary:hover{background:#047857;border-color:#047857}
.mr-btn.danger{color:#b91c1c;border-color:rgba(220,38,38,.3)}
.mr-btn.ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary,#6b7280)}
.mr-btn.ghost:hover{background:var(--dsw-alias-bg-layer-2,#f4f5f7)}
.mr-btn.mini{height:24px;padding:0 8px;font-size:11px;border-radius:6px}
.mr-btn:disabled{opacity:.5;cursor:default}
.mr-view{flex:1;min-height:0;overflow:auto;padding:16px 20px 40px}
.mr-h{display:flex;align-items:center;gap:10px;margin:0 0 12px}
.mr-h h3{margin:0;font-size:14px;font-weight:700}
.mr-h .mr-note{font-size:11px;color:var(--dsw-alias-label-secondary,#8b93a0)}
.mr-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:220px;color:var(--dsw-alias-label-secondary,#8b93a0);font-size:12px;text-align:center;border:1px dashed var(--dsw-alias-border-l1,#e6e8ec);border-radius:12px;padding:28px}
.mr-error{border:1px solid rgba(220,38,38,.35);background:rgba(220,38,38,.06);color:#b91c1c;border-radius:10px;padding:10px 12px;font-size:12px;margin-bottom:12px}
.mr-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.mr-chip{height:26px;padding:0 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-layer-1,#fff);font-size:11.5px;cursor:pointer;color:var(--dsw-alias-label-secondary,#6b7280)}
.mr-chip[data-on="true"]{background:#059669;border-color:#059669;color:#fff}
.mr-input{height:28px;padding:0 9px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-layer-1,#fff);font-size:12px;outline:none;min-width:0}
.mr-input:focus{border-color:#059669}
.mr-select{height:28px;padding:0 6px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-layer-1,#fff);font-size:12px;outline:none}
.mr-row{display:flex;align-items:center;gap:10px;padding:9px 12px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:10px;margin-bottom:7px;background:var(--dsw-alias-bg-layer-1,#fff)}
.mr-row:hover{border-color:var(--dsw-alias-border-l2,#d6dae1)}
.mr-row-main{flex:1;min-width:0}
.mr-row-title{font-size:12.5px;font-weight:600;line-height:1.45;cursor:pointer;display:block;color:inherit;text-decoration:none}
.mr-row-title:hover{color:#047857}
.mr-row-meta{font-size:10.5px;color:var(--dsw-alias-label-secondary,#8b93a0);display:flex;gap:8px;flex-wrap:wrap;margin-top:2px}
.mr-tag{display:inline-block;padding:0 5px;border-radius:4px;background:var(--dsw-alias-bg-layer-2,#f2f4f7);font-size:9.5px;color:var(--dsw-alias-label-secondary,#6b7280);line-height:16px}
.mr-score{flex:none;width:38px;height:38px;border-radius:10px;display:flex;flex-direction:column;align-items:center;justify-content:center;font-variant-numeric:tabular-nums;background:rgba(5,150,105,.08);color:#047857}
.mr-score b{font-size:13px;line-height:1.1}
.mr-score span{font-size:8px;opacity:.7}
.mr-score[data-tone="warm"]{background:rgba(245,158,11,.12);color:#b45309}
.mr-score[data-tone="low"]{background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:#8b93a0}
.mr-split{display:flex;gap:14px;align-items:flex-start;min-height:0}
.mr-pane{flex:1;min-width:0}
.mr-pane.side{flex:none;width:300px}
.mr-card{border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:12px;background:var(--dsw-alias-bg-layer-1,#fff);padding:14px 16px;margin-bottom:12px}
.mr-card h4{margin:0 0 8px;font-size:12.5px;font-weight:700}
.mr-kv{display:flex;justify-content:space-between;gap:10px;padding:4px 0;font-size:11.5px;border-bottom:1px solid var(--dsw-alias-border-l1,#f0f1f3)}
.mr-kv:last-child{border-bottom:0}
.mr-kv span:first-child{color:var(--dsw-alias-label-secondary,#8b93a0)}
.mr-bar{height:6px;border-radius:3px;background:var(--dsw-alias-bg-layer-2,#eef0f3);overflow:hidden}
.mr-bar i{display:block;height:100%;border-radius:3px;background:#059669}
.mr-metrics{display:flex;flex-direction:column;gap:6px}
.mr-metric{display:flex;align-items:center;gap:8px;font-size:11px}
.mr-metric span{width:64px;color:var(--dsw-alias-label-secondary,#8b93a0)}
.mr-metric .mr-bar{flex:1}
.mr-metric b{width:26px;text-align:right;font-variant-numeric:tabular-nums;font-size:11px}
.mr-funnel{display:flex;gap:6px;margin-bottom:14px}
.mr-step{flex:1;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:10px;padding:9px 10px;background:var(--dsw-alias-bg-layer-1,#fff)}
.mr-step b{display:block;font-size:17px;font-weight:750;line-height:1.2;font-variant-numeric:tabular-nums}
.mr-step span{font-size:10px;color:var(--dsw-alias-label-secondary,#8b93a0)}
.mr-grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mr-editor{flex:1;min-width:0;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:12px;overflow:hidden;height:calc(100vh - 250px);min-height:420px}
.mr-editor textarea{flex:1;min-height:0;resize:none;border:0;outline:none;padding:14px 16px;background:var(--dsw-alias-bg-base,#fff);font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;line-height:1.8}
.mr-preview{flex:1;min-width:0;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:12px;overflow:hidden;height:calc(100vh - 250px);min-height:420px;background:#f5f6f8}
.mr-preview-body{flex:1;min-height:0;overflow:auto;padding:16px}
.mr-paper{max-width:677px;margin:0 auto;background:#fff;box-shadow:0 2px 14px rgba(16,24,40,.08);padding:28px 26px 34px}
.mr-toolbar{flex:none;display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-base,#fff);flex-wrap:wrap}
.mr-weights{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 16px;margin-bottom:12px}
.mr-weight{display:flex;align-items:center;gap:8px;font-size:11px}
.mr-weight label{width:62px;color:var(--dsw-alias-label-secondary,#6b7280)}
.mr-weight input[type=range]{flex:1;accent-color:#059669}
.mr-weight b{width:24px;text-align:right;font-variant-numeric:tabular-nums}
.mr-technical{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.mr-kw{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-layer-1,#fff);font-size:11px;cursor:pointer}
.mr-kw:hover{border-color:#059669;color:#047857}
.mr-kw i{width:6px;height:6px;border-radius:50%;background:#059669;flex:none}
.mr-kw b{font-weight:600;font-variant-numeric:tabular-nums}
.mr-toast{position:absolute;left:50%;bottom:26px;transform:translateX(-50%);background:#1f2328;color:#fff;font-size:12px;font-weight:550;padding:8px 16px;border-radius:999px;box-shadow:0 8px 24px rgba(0,0,0,.22);z-index:9;pointer-events:none}
.mr-busy{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:#047857}
.mr-dot{width:6px;height:6px;border-radius:50%;background:#059669;animation:mr-pulse 1s infinite}
@keyframes mr-pulse{0%,100%{opacity:.35}50%{opacity:1}}
.mr-check{display:flex;align-items:flex-start;gap:8px;padding:6px 0;font-size:11.5px;border-bottom:1px solid var(--dsw-alias-border-l1,#f0f1f3)}
.mr-check:last-child{border-bottom:0}
.mr-check i{flex:none;width:14px;height:14px;border-radius:50%;margin-top:1px;font-style:normal;font-size:9px;line-height:14px;text-align:center;color:#fff;background:#059669}
.mr-check i[data-bad="true"]{background:#d97706}
.mr-status{display:inline-block;padding:1px 7px;border-radius:999px;font-size:10px;font-weight:600;background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-secondary,#6b7280)}
.mr-status[data-s="review"]{background:rgba(245,158,11,.14);color:#b45309}
.mr-status[data-s="approved"]{background:rgba(37,99,235,.12);color:#1d4ed8}
.mr-status[data-s="published"]{background:rgba(5,150,105,.12);color:#047857}
.mr-link{color:#059669;text-decoration:none;font-size:11px}
.mr-link:hover{text-decoration:underline}
`

    function MarkIcon(props) {
      const size = (props && props.size) || 18
      const color = (props && props.color) || 'currentColor'
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: color, strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M4 12h3l2-5 3 10 2-5h6' }),
        h('circle', { cx: 12, cy: 12, r: 9, strokeOpacity: 0.35 }),
      )
    }

    /* ============================================================
       小工具
       ============================================================ */

    async function api(path, body) {
      const response = await fetch(API + path, body ? {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      } : {})
      let data = null
      try {
        data = await response.json()
      } catch {
        throw new Error('接口返回非法 JSON（HTTP ' + response.status + '）')
      }
      if (!data || data.ok === false) throw new Error((data && data.error) || 'HTTP ' + response.status)
      return data
    }

    function fmtTime(value) {
      if (!value) return '—'
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    }

    function relTime(value) {
      if (!value) return '从未'
      const diff = Date.now() - new Date(value).getTime()
      if (diff < 60000) return '刚刚'
      if (diff < 3600000) return Math.round(diff / 60000) + ' 分钟前'
      if (diff < 86400000) return Math.round(diff / 3600000) + ' 小时前'
      return Math.round(diff / 86400000) + ' 天前'
    }

    function scoreTone(score) {
      if (!score) return 'low'
      if (score >= 85) return 'high'
      if (score >= 70) return 'warm'
      return 'low'
    }

    function reviewChecks(markdown, html) {
      const text = String(markdown || '')
      const sources = (text.match(/^\s*[-*+]\s+.*\[[^\]]+\]\(https?:\/\/[^\s]+\)/gm) || []).length
      const numbers = (text.match(/\d+(?:\.\d+)?\s*(?:%|人|例|天|个月|倍|万|亿)/g) || []).length
      const todo = (text.match(/【待补/g) || []).length
      const absolute = (text.match(/治愈|包治|100%|彻底|最强|第一|根治/g) || []).length
      const aiStyle = (text.match(/值得注意的是|总的来说|综上所述|首先|其次|最后，|不难发现/g) || []).length
      const report = validate(html)
      return [
        { label: '来源引用', ok: sources > 0, detail: sources ? sources + ' 条来源' : '缺少来源清单' },
        { label: '关键数据', ok: numbers > 0, detail: numbers ? numbers + ' 处数字可核查' : '未识别到指标；按栏目判断是否需要数据' },
        { label: '待补占位', ok: todo === 0, detail: todo ? '还有 ' + todo + ' 处【待补】' : '无待补' },
        { label: '绝对化表述', ok: absolute === 0, detail: absolute ? '出现 ' + absolute + ' 处（治愈/100%/第一）' : '未发现' },
        { label: 'AI 腔', ok: aiStyle <= 1, detail: aiStyle ? aiStyle + ' 处套路化句式' : '未命中规则，不代表事实已核实' },
        { label: '平台合规', ok: report.ok, detail: report.ok ? '内联样式 + leaf 包裹通过' : report.errors.join('；') },
      ]
    }

    /* ============================================================
       面板
       ============================================================ */

    function App() {
      const [state, setState] = useState(null)
      const [view, setView] = useState('feed')
      const [busy, setBusy] = useState('')
      const [toast, setToast] = useState('')
      const [error, setError] = useState('')
      const [feedCat, setFeedCat] = useState('all')
      const [feedQuery, setFeedQuery] = useState('')
      const [openItem, setOpenItem] = useState('')
      const [topicTab, setTopicTab] = useState('candidate')
      const [draftWeights, setDraftWeights] = useState(null)
      const [reportId, setReportId] = useState('')
      const [reviewDetail, setReviewDetail] = useState(null)
      const [aiTells, setAiTells] = useState(null)
      const [reportDetail, setReportDetail] = useState(null)
      const [draftId, setDraftId] = useState('')
      const [markdown, setMarkdown] = useState('')
      const [draftTitle, setDraftTitle] = useState('')
      const [theme, setTheme] = useState('moyu-green')
      const [column, setColumn] = useState('medical-ai')
      const [author, setAuthor] = useState('')
      const [pickTopic, setPickTopic] = useState('')
      const [sourceForm, setSourceForm] = useState({ open: false, name: '', url: '', kind: 'rss', category: 'research', query: '' })
      const timer = useRef(null)
      const toastTimer = useRef(null)

      const flash = (message) => {
        setToast(message)
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(''), 2400)
      }

      const applyState = (next) => {
        if (!next) return
        setState(next)
        if (!draftWeights) setDraftWeights(next.weights)
      }

      const run = async (label, work) => {
        setBusy(label)
        setError('')
        try {
          return await work()
        } catch (err) {
          setError(String((err && err.message) || err))
          return null
        } finally {
          setBusy('')
        }
      }

      const load = () => run('刷新', async () => {
        const data = await api('/state')
        applyState(data.state)
      })

      useEffect(() => {
        load()
        timer.current = setInterval(() => {
          api('/state').then((data) => applyState(data.state)).catch(() => {})
        }, 30000)
        return () => {
          if (timer.current) clearInterval(timer.current)
          if (toastTimer.current) clearTimeout(toastTimer.current)
        }
      }, [])

      const collect = () => run('采集', async () => {
        const data = await api('/collect', { force: true })
        applyState(data.state)
        const summary = data.summary
        flash('采集完成：新增 ' + summary.added + ' 条，' + summary.errors + ' 个信源失败')
      })

      const toggleSource = (source) => run('信源', async () => {
        const data = await api('/source', { action: 'toggle', id: source.id, enabled: !source.enabled })
        applyState(data.state)
      })

      const testSource = (source) => run('测试 ' + source.name, async () => {
        const data = await api('/source', { action: 'test', id: source.id })
        applyState(data.state)
        const detail = (data.summary.details || [])[0]
        flash(detail && detail.ok ? source.name + '：新增 ' + detail.added + ' 条' : source.name + '：' + ((detail && detail.error) || '无更新'))
      })

      const deleteSource = (source) => run('信源', async () => {
        const data = await api('/source', { action: 'delete', id: source.id })
        applyState(data.state)
      })

      const addSource = () => run('添加信源', async () => {
        const data = await api('/source', { action: 'add', source: sourceForm })
        applyState(data.state)
        setSourceForm({ open: false, name: '', url: '', kind: 'rss', category: 'research', query: '' })
        flash('已添加信源')
      })

      const resetSources = () => run('重置信源', async () => {
        const data = await api('/source', { action: 'reset' })
        applyState(data.state)
        flash('已恢复内置信源')
      })

      const toggleTopic = (topic, action) => run('选题', async () => {
        const data = await api('/topic', { action, id: topic.id })
        applyState(data.state)
        flash(action === 'select' ? '已加入今日选题' : action === 'drop' ? '已丢弃' : '已恢复候选')
      })

      const applyWeights = () => run('重新评分', async () => {
        const data = await api('/topic', { action: 'weights', weights: draftWeights })
        applyState(data.state)
        flash('权重已更新并重新评分')
      })

      const openResearch = (topic) => run('调研', async () => {
        const data = await api('/research', { topicId: topic.id })
        applyState(data.state)
        setReportId(data.report.id)
        setReportDetail(data.report)
        setView('research')
        flash('调研包已生成：' + (data.report.fetchError ? '原文抓取受限，使用摘要' : '已抓取原文'))
      })

      const viewReport = (report) => run('读取调研包', async () => {
        const data = await api('/research/view', { id: report.id })
        setReportDetail(data.report)
      })

      const firstTopic = () =>
        (state.topics.find((row) => row.status === 'selected') ||
          state.topics.find((row) => row.status === 'writing') ||
          state.topics.find((row) => row.status === 'candidate') ||
          {}).id || ''

      const generateDraft = (topicId) => run('生成草稿', async () => {
        const target = topicId || pickTopic || firstTopic()
        if (!target) throw new Error('还没有选题：先去「资讯」挑素材，或点右上角「立即采集」')
        const data = await api('/draft', { topicId: target, column, theme })
        applyState(data.state)
        setDraftId(data.draft.id)
        setAiTells(null)
        setMarkdown(data.draft.markdown)
        setDraftTitle(data.draft.title)
        setTheme(data.draft.theme)
        setColumn(data.draft.column)
        setView('write')
        flash('初稿已生成并送审：请在「审查」里确认，通过前不能发布')
      })

      const openDraft = (draft) => {
        setAiTells(null)
        setDraftId(draft.id)
        setMarkdown(draft.markdown)
        setDraftTitle(draft.title)
        setTheme(draft.theme || 'moyu-green')
        setColumn(draft.column || 'medical-ai')
        setView('write')
      }

      const saveDraft = () => run('保存草稿', async () => {
        const data = await api('/draft/save', { id: draftId, markdown, title: draftTitle, theme, column })
        applyState(data.state)
        flash(data.review ? '已保存并重新送审：编辑会让旧审批失效' : '已保存')
      })

      const translateItem = (item) => run('翻译', async () => {
        const data = await api('/translate', { itemId: item.id })
        const fresh = await api('/state')
        applyState(fresh.state)
        flash('已译：' + (data.item.titleCn || '完成'))
      })

      const checkAiTells = () => run('表达检查', async () => {
        const data = await api('/humanize', { markdown })
        setAiTells(data.result)
        flash('风格参考 ' + data.result.score + ' 分 · ' + data.result.total + ' 处命中')
      })

      const setDraftStatus = (id, status) => run('更新状态', async () => {
        const data = await api('/draft/status', { id, status })
        applyState(data.state)
        flash('状态已更新为 ' + status)
      })

      const saveMetrics = (draft, patch) => run('保存数据', async () => {
        const data = await api('/metrics', Object.assign({ id: draft.id }, patch))
        applyState(data.state)
        flash('运营数据已记录')
      })

      const copyPrompt = async () => {
        if (!reportDetail) return
        try {
          await navigator.clipboard.writeText(reportDetail.promptPack || '')
          flash('调研包已复制作提示词：粘贴到对话里让模型写稿')
        } catch {
          flash('复制失败，请手动选择文本')
        }
      }

      const copyArticle = async () => {
        const html = renderArticle(markdown, { theme, author }).html
        const ok = await copyRichHtml(html)
        flash(ok ? '已复制富文本，去公众号编辑器粘贴' : '复制失败')
      }

      const downloadArticle = () => {
        const html = renderArticle(markdown, { theme, author }).html
        downloadHtml(html, safeFileName(draftTitle || '公众号文章') + '_排版_' + theme + '.html')
        flash('已下载 HTML')
      }

      if (!state) {
        return h('div', { className: 'mr-root' }, h(StyleTag), h('div', { className: 'mr-empty' }, busy || '正在读取本地数据…'))
      }

      const stats = state.stats
      const categories = state.categories
      const categoryName = (id) => (categories.find((row) => row.id === id) || {}).name || id
      const categoryColor = (id) => (categories.find((row) => row.id === id) || {}).color || '#059669'

      const navItems = [
        ['feed', '资讯', null],
        ['topics', '选题', stats.candidates],
        ['research', '调研', stats.research],
        ['write', '创作', null],
        ['drafts', '文章', stats.drafts],
        ['review', '审查', stats.reviewsPending || null],
        ['radar', '雷达', null],
        ['sources', '信源', null],
        ['analytics', '分析', null],
      ]

      /* ---------- 视图：实时资讯 ---------- */

      const renderFeed = () => {
        const keyword = feedQuery.trim().toLowerCase()
        const items = state.items.filter((item) => {
          if (feedCat !== 'all' && item.category !== feedCat) return false
          if (!keyword) return true
          return (item.title + ' ' + (item.summary || '') + ' ' + (item.tags || []).join(' ')).toLowerCase().includes(keyword)
        })
        return h('div', null,
          h('div', { className: 'mr-chips' },
            h('button', { className: 'mr-chip', 'data-on': String(feedCat === 'all'), onClick: () => setFeedCat('all') }, '全部 ' + state.items.length),
            categories.map((row) => h('button', {
              key: row.id, className: 'mr-chip', 'data-on': String(feedCat === row.id),
              onClick: () => setFeedCat(row.id),
            }, row.name)),
            h('span', { style: { flex: 1 } }),
            h('input', {
              className: 'mr-input', placeholder: '搜索标题 / 关键词', value: feedQuery,
              style: { width: 220 },
              onChange: (event) => setFeedQuery(event.target.value),
            }),
          ),
          items.length === 0
            ? h('div', { className: 'mr-empty' }, '还没有素材。点右上角「立即采集」跑一轮信源。')
            : items.slice(0, 200).map((item) => {
              const expanded = openItem === item.id
              return h('div', { key: item.id, className: 'mr-row' },
                h('div', { className: 'mr-score', 'data-tone': scoreTone(item.score), title: '选题综合评分' },
                  h('b', null, item.score ? Math.round(item.score) : '—'),
                  h('span', null, '分'),
                ),
                h('div', { className: 'mr-row-main' },
                  h('a', {
                    className: 'mr-row-title', href: item.url || '#', target: '_blank', rel: 'noreferrer',
                    onClick: (event) => { event.preventDefault(); setOpenItem(expanded ? '' : item.id) },
                  }, item.titleCn || item.title),
                  h('div', { className: 'mr-row-meta' },
                    h('span', { style: { color: categoryColor(item.category) } }, categoryName(item.category)),
                    h('span', null, item.sourceName),
                    h('span', null, relTime(item.publishedAt || item.collectedAt)),
                    (item.tags || []).slice(0, 4).map((tag) => h('span', { key: tag, className: 'mr-tag' }, tag)),
                  ),
                  expanded ? h('div', { style: { marginTop: 8 } },
                    h('p', { style: { margin: '0 0 8px', fontSize: 12, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary,#59616d)' } },
                      (item.summary || '（无摘要）').slice(0, 600)),
                    item.summaryCn
                      ? h('p', { style: { margin: '0 0 8px', fontSize: 12, lineHeight: 1.7 } }, '中文摘要：' + item.summaryCn.slice(0, 400))
                      : null,
                    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                      h('button', { className: 'mr-btn mini primary', onClick: () => toggleTopic({ id: (state.topics.find((row) => row.itemId === item.id) || {}).id, itemId: item.id }, 'select'), disabled: !state.topics.some((row) => row.itemId === item.id) }, '加入选题'),
                      item.titleCn
                        ? h('span', { className: 'mr-tag' }, '已有中文')
                        : h('button', { className: 'mr-btn mini', onClick: () => translateItem(item) }, '译成中文'),
                      h('a', { className: 'mr-link', href: item.url, target: '_blank', rel: 'noreferrer' }, '打开原文 ↗'),
                    ),
                  ) : null,
                ),
              )
            }),
        )
      }

      /* ---------- 视图：选题中心 ---------- */

      const renderTopics = () => {
        const weights = draftWeights || state.weights
        const tabs = [
          ['candidate', '候选', 'candidate'],
          ['selected', '已选', 'selected'],
          ['writing', '写作中', 'writing'],
          ['dropped', '已丢弃', 'dropped'],
        ]
        const rows = state.topics.filter((topic) => topic.status === (topicTab === 'selected' ? 'selected' : topicTab))
        const funnel = state.funnel
        const steps = [
          ['全网素材', funnel.raw],
          ['去重清洗', funnel.deduped],
          ['关键词过滤', funnel.filtered],
          ['评分 ≥75', funnel.scored],
          ['调研候选', funnel.researchCandidates],
          ['今日已选', funnel.selected],
        ]
        return h('div', null,
          h('div', { className: 'mr-funnel' }, steps.map(([label, value]) => h('div', { key: label, className: 'mr-step' },
            h('b', null, value), h('span', null, label),
          ))),
          h('div', { className: 'mr-card' },
            h('h4', null, '评分权重（确定性启发式，改完立即重算）'),
            h('div', { className: 'mr-weights' },
              Object.entries(weights).map(([key, value]) => h('div', { key, className: 'mr-weight' },
                h('label', null, { reach: '传播潜力', innovation: '创新程度', credibility: '信息可信度', freshness: '时效性', fit: '账号契合', differentiation: '内容差异' }[key] || key),
                h('input', {
                  type: 'range', min: 0, max: 40, value,
                  onChange: (event) => setDraftWeights(Object.assign({}, weights, { [key]: Number(event.target.value) })),
                }),
                h('b', null, value),
              )),
            ),
            h('button', { className: 'mr-btn mini', onClick: applyWeights }, '应用并重新评分'),
          ),
          h('div', { className: 'mr-chips' }, tabs.map(([id, label]) => h('button', {
            key: id, className: 'mr-chip', 'data-on': String(topicTab === id),
            onClick: () => setTopicTab(id),
          }, label + ' ' + state.topics.filter((topic) => topic.status === id).length))),
          rows.length === 0
            ? h('div', { className: 'mr-empty' }, '这个分组还没有选题。先在「资讯」里挑素材，或等采集后自动评分。')
            : rows.map((topic) => h('div', { key: topic.id, className: 'mr-row' },
              h('div', { className: 'mr-score', 'data-tone': scoreTone(topic.score) },
                h('b', null, Math.round(topic.score || 0)), h('span', null, '分')),
              h('div', { className: 'mr-row-main' },
                h('div', { className: 'mr-row-title' }, topic.titleCn || topic.title),
                h('div', { className: 'mr-row-meta' },
                  h('span', { style: { color: categoryColor(topic.category) } }, categoryName(topic.category)),
                  h('span', null, topic.source || '—'),
                  h('span', null, fmtTime(topic.createdAt)),
                  topic.note ? h('span', null, topic.note) : null,
                ),
                topic.breakdown ? h('div', { className: 'mr-metrics', style: { marginTop: 8, maxWidth: 360 } },
                  Object.entries(topic.breakdown).map(([key, value]) => h('div', { key, className: 'mr-metric' },
                    h('span', null, { reach: '传播', innovation: '创新', credibility: '可信', freshness: '时效', fit: '契合', differentiation: '差异' }[key] || key),
                    h('div', { className: 'mr-bar' }, h('i', { style: { width: value + '%' } })),
                    h('b', null, value),
                  )),
                ) : null,
              ),
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                h('button', { className: 'mr-btn mini', onClick: () => openResearch(topic) }, '深度调研'),
                h('button', { className: 'mr-btn mini', onClick: () => generateDraft(topic.id) }, '生成初稿'),
                topic.status === 'candidate'
                  ? h('button', { className: 'mr-btn mini primary', onClick: () => toggleTopic(topic, 'select') }, '选中')
                  : h('button', { className: 'mr-btn mini', onClick: () => toggleTopic(topic, 'restore') }, '恢复候选'),
              ),
            )),
        )
      }

      /* ---------- 视图：深度调研 ---------- */

      const renderResearch = () => {
        const reports = state.research
        return h('div', { className: 'mr-split' },
          h('div', { className: 'mr-pane side' },
            h('div', { className: 'mr-h' }, h('h3', null, '调研资料包'), h('span', { className: 'mr-note' }, reports.length + ' 份')),
            reports.length === 0
              ? h('div', { className: 'mr-empty' }, '还没有调研包。在「选题」里点「深度调研」会抓原文并抽取事实。')
              : reports.map((report) => h('div', {
                key: report.id,
                className: 'mr-row',
                style: reportId === report.id ? { borderColor: '#059669', background: 'rgba(5,150,105,.05)' } : null,
                onClick: () => { setReportId(report.id); viewReport(report) },
              }, h('div', { className: 'mr-row-main' },
                h('div', { className: 'mr-row-title' }, (report.titleCn || report.title).slice(0, 90)),
                h('div', { className: 'mr-row-meta' },
                  h('span', null, report.source),
                  h('span', null, report.peerReviewed ? '同行评审（来源标记）' : '未确认同行评审'),
                  h('span', null, fmtTime(report.createdAt)),
                ),
              ))),
          ),
          h('div', { className: 'mr-pane' },
            reportDetail
              ? h('div', null,
                h('div', { className: 'mr-card' },
                  h('h4', null, reportDetail.title),
                  h('div', { className: 'mr-row-meta', style: { marginBottom: 8 } },
                    h('span', { className: 'mr-status' }, reportDetail.peerReviewed ? '同行评审（来源标记）' : '未确认同行评审'),
                    h('span', null, reportDetail.source),
                    reportDetail.doi ? h('span', null, 'DOI ' + reportDetail.doi) : null,
                    reportDetail.fetchError ? h('span', { style: { color: '#b45309' } }, '原文抓取：' + reportDetail.fetchError) : null,
                  ),
                  h('p', { style: { fontSize: 12, lineHeight: 1.8 } }, reportDetail.coverageNote || '历史资料包未记录抓取范围，引用前请核对原文。'),
                  reportDetail.abstractCn
                    ? h('p', { style: { fontSize: 12, lineHeight: 1.8, margin: '0 0 8px', fontWeight: 550 } }, '中文：' + reportDetail.abstractCn.slice(0, 800))
                    : null,
                  reportDetail.abstract ? h('p', { style: { fontSize: 11.5, lineHeight: 1.7, margin: 0, color: 'var(--dsw-alias-label-secondary,#8b93a0)' } }, reportDetail.abstract.slice(0, 1200)) : h('p', { style: { fontSize: 12 } }, '（无摘要，建议手动打开原文）'),
                ),
                h('div', { className: 'mr-grid2' },
                  h('div', { className: 'mr-card' },
                    h('h4', null, '可核查的关键结论'),
                    reportDetail.findings && reportDetail.findings.length
                      ? reportDetail.findings.map((finding, index) => h('p', { key: index, style: { margin: '0 0 8px', fontSize: 11.5, lineHeight: 1.7 } },
                        '· ' + ((reportDetail.findingsCn && reportDetail.findingsCn[index]) || finding),
                        reportDetail.findingsCn && reportDetail.findingsCn[index]
                          ? h('span', { style: { display: 'block', color: 'var(--dsw-alias-label-secondary,#8b93a0)', fontSize: 10.5 } }, finding)
                          : null,
                      ))
                      : h('p', { style: { fontSize: 11.5, color: '#8b93a0' } }, '摘要不足，建议打开原文补充。'),
                  ),
                  h('div', { className: 'mr-card' },
                    h('h4', null, '关键数据（引用前核对）'),
                    reportDetail.dataPoints && reportDetail.dataPoints.length
                      ? reportDetail.dataPoints.map((point, index) => h('p', { key: index, style: { margin: '0 0 8px', fontSize: 11.5, lineHeight: 1.7 } }, '· ' + point))
                      : h('p', { style: { fontSize: 11.5, color: '#8b93a0' } }, '未抽取到数字。'),
                  ),
                ),
                h('div', { className: 'mr-card' },
                  h('h4', null, '局限与不确定性（必须写进文章）'),
                  reportDetail.limitations && reportDetail.limitations.length
                    ? reportDetail.limitations.map((point, index) => h('p', { key: index, style: { margin: '0 0 8px', fontSize: 11.5, lineHeight: 1.7 } },
                      '· ' + ((reportDetail.limitationsCn && reportDetail.limitationsCn[index]) || point),
                      reportDetail.limitationsCn && reportDetail.limitationsCn[index]
                        ? h('span', { style: { display: 'block', color: 'var(--dsw-alias-label-secondary,#8b93a0)', fontSize: 10.5 } }, point)
                        : null,
                    ))
                    : h('p', { style: { fontSize: 11.5, color: '#8b93a0' } }, '原文未提取到明确的局限性表述，请人工补充。'),
                ),
                h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                  h('button', { className: 'mr-btn', onClick: copyPrompt }, '复制调研包为提示词'),
                  h('button', { className: 'mr-btn primary', onClick: () => { const topic = state.topics.find((row) => row.id === reportDetail.topicId); if (topic) generateDraft(topic.id) } }, '生成文章初稿'),
                  reportDetail.url ? h('a', { className: 'mr-btn', href: reportDetail.url, target: '_blank', rel: 'noreferrer' }, '打开原文 ↗') : null,
                ),
              )
              : h('div', { className: 'mr-empty' }, '选择左侧一份调研包查看证据、数据和局限。'),
          ),
        )
      }

      /* ---------- 视图：文章创作 ---------- */

      const renderWrite = () => {
        const selected = state.topics.filter((topic) => topic.status === 'selected' || topic.status === 'writing' || topic.status === 'candidate')
        const effectivePick = pickTopic || firstTopic()
        const html = draftId ? renderArticle(markdown, { theme, author }).html : ''
        const checks = draftId ? reviewChecks(markdown, html) : []
        const currentDraft = (state.drafts || []).find((row) => row.id === draftId) || null
        // 2026-11-30 用户决定：只审选题。发布许可 = 该稿所属选题有人工通过记录。
        const topicApproved = (state.reviews || [])
          .filter((row) => row.kind === 'topic' && row.refId === (currentDraft && currentDraft.topicId) && row.status === 'approved')
          .pop()
        const canPublish = Boolean(topicApproved)
        return h('div', null,
          h('div', { className: 'mr-card', style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '10px 14px' } },
            h('span', { className: 'mr-note' }, '选题'),
            h('select', { className: 'mr-select', value: effectivePick, onChange: (event) => setPickTopic(event.target.value), style: { maxWidth: 300 } },
              h('option', { value: '' }, '— 选择选题 —'),
              selected.map((topic) => h('option', { key: topic.id, value: topic.id }, (topic.status === 'selected' ? '★ ' : '') + topic.title.slice(0, 70))),
            ),
            h('span', { className: 'mr-note' }, '栏目'),
            h('select', { className: 'mr-select', value: column, onChange: (event) => setColumn(event.target.value) },
              state.columns.map((row) => h('option', { key: row.id, value: row.id }, row.name)),
            ),
            h('span', { className: 'mr-note' }, '主题'),
            h('select', { className: 'mr-select', value: theme, onChange: (event) => setTheme(event.target.value) },
              THEMES.map((row) => h('option', { key: row.id, value: row.id }, row.name)),
            ),
            h('span', { className: 'mr-note' }, '署名'),
            h('input', { className: 'mr-input', value: author, placeholder: '可空', style: { width: 96 }, onChange: (event) => setAuthor(event.target.value) }),
            h('button', { className: 'mr-btn primary', onClick: () => generateDraft(effectivePick || undefined) }, draftId ? '按当前设置重新生成' : '生成初稿'),
            draftId ? h('button', { className: 'mr-btn', onClick: saveDraft }, '保存草稿') : null,
          ),
          !draftId
            ? h('div', { className: 'mr-empty' },
              h('div', null, '选一条选题，点「生成初稿」'),
              h('div', { style: { fontSize: 11 } }, '初稿只重组调研包里已有的事实，没有证据的地方会写【待补】。'))
            : h('div', null,
              h('div', { className: 'mr-split' },
                h('div', { className: 'mr-editor' },
                  h('div', { className: 'mr-toolbar' },
                    h('b', { style: { fontSize: 12 } }, draftTitle || '未命名'),
                    h('span', { className: 'mr-spacer', style: { flex: 1 } }),
                    h('button', { className: 'mr-btn mini', onClick: checkAiTells }, '表达检查'),
                    h('button', { className: 'mr-btn mini', onClick: copyArticle }, '复制到公众号'),
                    h('button', { className: 'mr-btn mini', onClick: downloadArticle }, '下载 HTML'),
                  ),
                  h('textarea', {
                    value: markdown, spellCheck: false,
                    onChange: (event) => setMarkdown(event.target.value),
                  }),
                ),
                h('div', { className: 'mr-preview' },
                  h('div', { className: 'mr-toolbar' },
                    h('span', { className: 'mr-note' }, '预览 · ' + (THEMES.find((row) => row.id === theme) || {}).name),
                    h('span', { style: { flex: 1 } }),
                    h('span', { className: 'mr-note' }, validate(html).errors.length ? '校验未通过' : '校验通过'),
                  ),
                  h('div', { className: 'mr-preview-body' },
                    h('div', { className: 'mr-paper', dangerouslySetInnerHTML: { __html: html } }),
                  ),
                ),
              ),
              h('div', { className: 'mr-card', style: { marginTop: 12 } },
                h('h4', null, '发布前审核清单'),
                h('p', { className: 'mr-note' }, '自动检查不能核实事实。请确认资料覆盖范围、数字口径、标题与结尾的推断边界；发布稿须处理待补，工具推荐须说明是否实际运行。'),
                aiTells
                  ? h('div', { className: 'mr-check' },
                    h('i', null, '·'),
                    h('b', { style: { width: 74, fontWeight: 600 } }, '风格参考'),
                    h('span', { style: { color: 'var(--dsw-alias-label-secondary,#6b7280)' } },
                      aiTells.score + ' 分（' + aiTells.level + '）· 命中 ' + aiTells.total + ' 处 · ' +
                      (aiTells.hits || []).slice(0, 3).map((hit) => hit.label + '×' + hit.count).join('、')),
                  )
                  : null,
                checks.map((check) => h('div', { key: check.label, className: 'mr-check' },
                  h('i', { 'data-bad': String(!check.ok) }, check.ok ? '✓' : '!'),
                  h('b', { style: { width: 74, fontWeight: 600 } }, check.label),
                  h('span', { style: { color: 'var(--dsw-alias-label-secondary,#6b7280)' } }, check.detail),
                )),
                h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
                  h('button', { className: 'mr-btn mini', onClick: () => setDraftStatus(draftId, 'review') }, '提交审核'),
                  h('button', { className: 'mr-btn mini', onClick: () => setView('review') }, '去「审查」'),
                  canPublish
                    ? h('button', { className: 'mr-btn mini primary', onClick: () => setDraftStatus(draftId, 'published') }, '标记已发布')
                    : h('span', { className: 'mr-note' }, '发布需选题已在「审查」里由人通过'),
                ),
              ),
            ),
        )
      }


      /* ---------- 视图：人工审查 ---------- */

      const renderReview = () => {
        const reviews = state.reviews || []
        const pending = reviews.filter((row) => row.status === 'pending')
        const done = reviews.filter((row) => row.status !== 'pending').slice(0, 30)
        const kindLabel = { topic: '选题', research: '调研', draft: '草稿' }
        const decide = (row, decision) => run('审查', async () => {
          const data = await api('/review', { action: 'decide', id: row.id, decision })
          applyState(data.state)
          setReviewDetail(null)
          flash(decision === 'approved' ? '已通过，可以继续下一步' : '已退回，请按意见修改')
        })
        const openReview = (row) => run('读取审查内容', async () => {
          const data = await api('/review', { action: 'view', id: row.id })
          setReviewDetail(data.review)
        })
        return h('div', null,
          h('div', { className: 'mr-card', style: { padding: '10px 14px' } },
            h('div', { className: 'mr-row-meta' },
              h('b', { style: { fontSize: 12 } }, '人工审查队列'),
              h('span', { className: 'mr-note' }, '待审 ' + pending.length + ' · 已处理 ' + done.length),
              h('span', { style: { flex: 1 } }),
              h('span', { className: 'mr-note' }, 'Agent 只能提交，通过/退回只有人在这里点'),
            ),
          ),
          pending.length === 0 && done.length === 0
            ? h('div', { className: 'mr-empty' }, '审查队列是空的。Agent 选中选题、生成调研或初稿后会自动送审到这里。')
            : h('div', { className: 'mr-split' },
              h('div', { className: 'mr-pane' },
                pending.length
                  ? h('div', null,
                    h('div', { className: 'mr-h' }, h('h3', null, '待审查'), h('span', { className: 'mr-note' }, pending.length + ' 项')),
                    pending.map((row) => h('div', { key: row.id, className: 'mr-row', style: reviewDetail && reviewDetail.id === row.id ? { borderColor: '#059669', background: 'rgba(5,150,105,.05)' } : null },
                      h('div', { className: 'mr-score', 'data-tone': row.kind === 'draft' ? 'warm' : 'high' },
                        h('b', { style: { fontSize: 11 } }, kindLabel[row.kind] || row.kind),
                      ),
                      h('div', { className: 'mr-row-main' },
                        h('div', { className: 'mr-row-title', onClick: () => openReview(row) }, row.title),
                        h('div', { className: 'mr-row-meta' },
                          h('span', null, row.summary),
                          h('span', null, fmtTime(row.createdAt)),
                          row.note ? h('span', null, row.note) : null,
                        ),
                      ),
                      h('button', { className: 'mr-btn mini', onClick: () => openReview(row) }, '查看'),
                      h('button', { className: 'mr-btn mini primary', onClick: () => decide(row, 'approved') }, '通过'),
                      h('button', { className: 'mr-btn mini danger', onClick: () => decide(row, 'rejected') }, '退回'),
                    )),
                  )
                  : null,
                done.length
                  ? h('div', { style: { marginTop: 18 } },
                    h('div', { className: 'mr-h' }, h('h3', null, '处理记录')),
                    done.map((row) => h('div', { key: row.id, className: 'mr-row', onClick: () => openReview(row) },
                      h('div', { className: 'mr-row-main' },
                        h('div', { className: 'mr-row-title' }, row.title),
                        h('div', { className: 'mr-row-meta' },
                          h('span', { className: 'mr-status', 'data-s': row.status === 'approved' ? 'approved' : 'review' }, row.status === 'approved' ? '已通过' : '已退回'),
                          h('span', null, kindLabel[row.kind] || row.kind),
                          h('span', null, fmtTime(row.decidedAt)),
                          row.decisionNote ? h('span', null, row.decisionNote) : null,
                        ),
                      ),
                    )),
                  )
                  : null,
              ),
              h('div', { className: 'mr-pane side' },
                reviewDetail
                  ? h('div', { className: 'mr-card' },
                    h('h4', null, reviewDetail.title),
                    h('div', { className: 'mr-row-meta', style: { marginBottom: 8 } },
                      h('span', { className: 'mr-status' }, kindLabel[reviewDetail.kind] || reviewDetail.kind),
                      h('span', { className: 'mr-status', 'data-s': reviewDetail.status === 'approved' ? 'approved' : reviewDetail.status === 'rejected' ? 'review' : '' }, reviewDetail.status === 'pending' ? '待审' : reviewDetail.status === 'approved' ? '已通过' : '已退回'),
                      h('span', null, fmtTime(reviewDetail.createdAt)),
                    ),
                    h('div', { style: { maxHeight: 420, overflow: 'auto', border: '1px solid var(--dsw-alias-border-l1,#e6e8ec)', borderRadius: 8, padding: '10px 12px', background: 'var(--dsw-alias-bg-layer-2,#fafbfc)', fontSize: 11.5, lineHeight: 1.75, whiteSpace: 'pre-wrap' } },
                      String(reviewDetail.content || '').slice(0, 8000)),
                    reviewDetail.status === 'pending'
                      ? h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
                        h('button', { className: 'mr-btn mini primary', onClick: () => decide(reviewDetail, 'approved') }, '通过'),
                        h('button', { className: 'mr-btn mini danger', onClick: () => decide(reviewDetail, 'rejected') }, '退回'),
                      )
                      : h('div', { className: 'mr-note', style: { marginTop: 8 } }, '处理人：' + (reviewDetail.decidedBy || '—') + (reviewDetail.decisionNote ? ' · ' + reviewDetail.decisionNote : '')),
                  )
                  : h('div', { className: 'mr-empty' }, '点左侧任意一项查看内容再决定。'),
              ),
            ),
        )
      }

      /* ---------- 视图：文章管理 ---------- */


      const renderDrafts = () => {
        const drafts = state.drafts
        return h('div', null,
          h('div', { className: 'mr-h' }, h('h3', null, '文章草稿'), h('span', { className: 'mr-note' }, drafts.length + ' 篇')),
          drafts.length === 0
            ? h('div', { className: 'mr-empty' }, '还没有草稿。去「创作」生成第一篇。')
            : drafts.map((draft) => {
              const html = renderArticle(draft.markdown, { theme: draft.theme || 'moyu-green', author }).html
              const checks = reviewChecks(draft.markdown, html)
              const bad = checks.filter((check) => !check.ok).length
              const review = (state.reviews || []).find((row) => row.kind === 'draft' && row.refId === draft.id)
              const approvedNow = Boolean(review && review.status === 'approved' && review.decidedAt && new Date(review.decidedAt) >= new Date(draft.updatedAt || draft.createdAt))
              return h('div', { key: draft.id, className: 'mr-row' },
                h('div', { className: 'mr-row-main' },
                  h('div', { className: 'mr-row-title', onClick: () => openDraft(draft) }, draft.title),
                  h('div', { className: 'mr-row-meta' },
                    h('span', { className: 'mr-status', 'data-s': draft.status }, { draft: '草稿', review: '待审', approved: '已通过', published: '已发布' }[draft.status] || draft.status),
                    h('span', null, (state.columns.find((row) => row.id === draft.column) || {}).name || draft.column),
                    h('span', null, (THEMES.find((row) => row.id === draft.theme) || {}).name || draft.theme),
                    h('span', null, fmtTime(draft.updatedAt || draft.createdAt)),
                    h('span', { style: { color: bad ? '#b45309' : '#047857' } }, bad ? bad + ' 项待处理' : '审核项通过'),
                  ),
                ),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { className: 'mr-btn mini', onClick: () => openDraft(draft) }, '编辑/排版'),
                  h('button', { className: 'mr-btn mini', onClick: () => setView('review') }, review ? '查看审查' : '去审查'),
                  draft.status === 'published'
                    ? null
                    : approvedNow
                      ? h('button', { className: 'mr-btn mini primary', onClick: () => setDraftStatus(draft.id, 'published') }, '发布')
                      : h('span', { className: 'mr-note' }, '待人工审查'),
                ),
              )
            }),
        )
      }

      /* ---------- 视图：热点雷达 ---------- */

      const renderRadar = () => {
        const max = Math.max(1, ...state.keywords.map((row) => row.count))
        return h('div', null,
          h('div', { className: 'mr-card' },
            h('h4', null, '高频技术名词（近 4000 条素材窗口）'),
            h('div', { className: 'mr-technical' },
              state.keywords.map((row) => h('button', {
                key: row.term, className: 'mr-kw', title: '按此关键词过滤资讯',
                onClick: () => { setFeedQuery(row.term); setFeedCat('all'); setView('feed') },
              }, h('i', null), row.term, h('b', null, row.count))),
            ),
          ),
          h('div', { className: 'mr-split' },
            h('div', { className: 'mr-pane' },
              h('div', { className: 'mr-h' }, h('h3', null, '话题热度'), h('span', { className: 'mr-note' }, '按出现次数排序')),
              state.keywords.slice(0, 20).map((row) => h('div', { key: row.term, className: 'mr-metric', style: { marginBottom: 8 } },
                h('span', { style: { width: 120 } }, row.term),
                h('div', { className: 'mr-bar' }, h('i', { style: { width: Math.round((row.count / max) * 100) + '%' } })),
                h('b', { style: { width: 30 } }, row.count),
              )),
            ),
            h('div', { className: 'mr-pane side' },
              h('div', { className: 'mr-h' }, h('h3', null, '事件聚合'), h('span', { className: 'mr-note' }, state.events.length + ' 个')),
              state.events.slice(0, 14).map((event) => h('div', { key: event.id, className: 'mr-card', style: { padding: '10px 12px', marginBottom: 8 } },
                h('div', { style: { fontSize: 12, fontWeight: 600, lineHeight: 1.5 } }, event.title.slice(0, 80)),
                h('div', { className: 'mr-row-meta' },
                  h('span', null, event.count + ' 条相关'),
                  h('span', null, relTime(event.lastSeen)),
                  (event.keywords || []).slice(0, 3).map((tag) => h('span', { key: tag, className: 'mr-tag' }, tag)),
                ),
              )),
            ),
          ),
        )
      }

      /* ---------- 视图：信源管理 ---------- */

      const renderSources = () => {
        return h('div', null,
          h('div', { className: 'mr-h' },
            h('h3', null, '信源管理'),
            h('span', { className: 'mr-note' }, '启用 ' + stats.sources + '/' + stats.sourcesTotal + ' · 上次采集 ' + (stats.lastCollect ? relTime(stats.lastCollect) : '从未')),
            h('span', { style: { flex: 1 } }),
            h('button', { className: 'mr-btn mini', onClick: resetSources }, '恢复内置信源'),
            h('button', { className: 'mr-btn mini primary', onClick: () => setSourceForm(Object.assign({}, sourceForm, { open: !sourceForm.open })) }, '+ 添加信源'),
          ),
          sourceForm.open ? h('div', { className: 'mr-card' },
            h('div', { className: 'mr-grid2' },
              h('input', { className: 'mr-input', placeholder: '名称', value: sourceForm.name, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { name: event.target.value })) }),
              h('input', { className: 'mr-input', placeholder: 'RSS / API 地址', value: sourceForm.url, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { url: event.target.value })) }),
              h('select', { className: 'mr-select', value: sourceForm.kind, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { kind: event.target.value })) },
                ['rss', 'atom', 'pubmed', 'europepmc', 'biorxiv', 'arxiv', 'hackernews', 'github', 'web', 'clinicaltrials', 'openfda'].map((kind) => h('option', { key: kind, value: kind }, kind)),
              ),
              h('select', { className: 'mr-select', value: sourceForm.category, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { category: event.target.value })) },
                categories.map((row) => h('option', { key: row.id, value: row.id }, row.name)),
              ),
              h('input', { className: 'mr-input', placeholder: '查询词（论文类信源用）', value: sourceForm.query, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { query: event.target.value })) }),
            ),
            h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
              h('button', { className: 'mr-btn primary', onClick: addSource }, '添加并启用'),
              h('button', { className: 'mr-btn ghost', onClick: () => setSourceForm(Object.assign({}, sourceForm, { open: false })) }, '取消'),
            ),
          ) : null,
          categories.map((category) => {
            const rows = state.sources.filter((source) => source.category === category.id)
            if (!rows.length) return null
            return h('div', { key: category.id, style: { marginBottom: 14 } },
              h('div', { className: 'mr-row-meta', style: { marginBottom: 6 } },
                h('b', { style: { color: category.color, fontSize: 11.5 } }, category.name),
                h('span', null, rows.filter((source) => source.enabled).length + '/' + rows.length + ' 启用'),
              ),
              rows.map((source) => h('div', { key: source.id, className: 'mr-row', style: { opacity: source.enabled ? 1 : 0.55 } },
                h('input', { type: 'checkbox', checked: Boolean(source.enabled), onChange: () => toggleSource(source), title: '启用/停用' }),
                h('div', { className: 'mr-row-main' },
                  h('div', { className: 'mr-row-title', style: { cursor: 'default' } }, source.name),
                  h('div', { className: 'mr-row-meta' },
                    h('span', { className: 'mr-tag' }, source.kind),
                    h('span', null, source.lastStatus === 'ok' ? '上次 +' + source.lastCount : source.lastStatus === 'error' ? '失败' : source.lastStatus === 'empty' ? '无更新' : '待运行'),
                    h('span', null, '上次 ' + relTime(source.lastRun)),
                    source.lastError ? h('span', { style: { color: '#b45309' }, title: source.lastError }, source.lastError.slice(0, 60)) : null,
                    source.note ? h('span', null, source.note) : null,
                  ),
                ),
                h('button', { className: 'mr-btn mini', onClick: () => testSource(source) }, '测试'),
                h('button', { className: 'mr-btn mini danger', onClick: () => deleteSource(source) }, '删除'),
              )),
            )
          }),
        )
      }

      /* ---------- 视图：运营分析 ---------- */

      const renderAnalytics = () => {
        const published = state.drafts.filter((draft) => draft.status === 'published')
        const metricOf = (draft) => state.metrics.find((row) => row.draftId === draft.id) || { reads: 0, likes: 0, shares: 0, saves: 0 }
        const maxReads = Math.max(1, ...published.map((draft) => metricOf(draft).reads || 0))
        const totalReads = published.reduce((sum, draft) => sum + (metricOf(draft).reads || 0), 0)
        const totalLikes = published.reduce((sum, draft) => sum + (metricOf(draft).likes || 0), 0)
        return h('div', null,
          h('div', { className: 'mr-card' },
            h('h4', null, '运营概览'),
            h('div', { className: 'mr-funnel' },
              [['已发布', published.length], ['总阅读', totalReads], ['总点赞', totalLikes], ['采集轮次', state.history.length]].map(([label, value]) =>
                h('div', { key: label, className: 'mr-step' }, h('b', null, value), h('span', null, label))),
            ),
            h('h4', { style: { marginTop: 12 } }, '最近采集'),
            (state.history || []).slice(0, 8).map((row, index) => h('div', { key: index, className: 'mr-kv' },
              h('span', null, fmtTime(row.at)),
              h('span', null, '+' + row.added + ' 条 · ' + row.sources + ' 源 · ' + row.errors + ' 失败'),
            )),
          ),
          published.length === 0
            ? h('div', { className: 'mr-empty' }, '还没有已发布文章。发布后在这里回填阅读量，用来校准选题权重。')
            : published.map((draft) => {
              const metric = metricOf(draft)
              return h('div', { key: draft.id, className: 'mr-card' },
                h('h4', null, draft.title),
                h('div', { className: 'mr-metric', style: { marginBottom: 8 } },
                  h('span', null, '阅读'),
                  h('div', { className: 'mr-bar' }, h('i', { style: { width: Math.round(((metric.reads || 0) / maxReads) * 100) + '%' } })),
                  h('b', { style: { width: 44 } }, metric.reads || 0),
                ),
                h('div', { className: 'mr-grid2' },
                  h('input', { className: 'mr-input', type: 'number', placeholder: '阅读量', value: metric.reads || '', onChange: (event) => saveMetrics(draft, { reads: Number(event.target.value) }) }),
                  h('input', { className: 'mr-input', type: 'number', placeholder: '点赞', value: metric.likes || '', onChange: (event) => saveMetrics(draft, { likes: Number(event.target.value) }) }),
                  h('input', { className: 'mr-input', type: 'number', placeholder: '分享', value: metric.shares || '', onChange: (event) => saveMetrics(draft, { shares: Number(event.target.value) }) }),
                  h('input', { className: 'mr-input', type: 'number', placeholder: '收藏', value: metric.saves || '', onChange: (event) => saveMetrics(draft, { saves: Number(event.target.value) }) }),
                ),
              )
            }),
        )
      }

      const views = {
        feed: renderFeed,
        topics: renderTopics,
        research: renderResearch,
        write: renderWrite,
        drafts: renderDrafts,
        review: renderReview,
        radar: renderRadar,
        sources: renderSources,
        analytics: renderAnalytics,
      }

      return h('div', { className: 'mr-root' },
        h(StyleTag),
        h('aside', { className: 'mr-rail' },
          h('div', { className: 'mr-logo' }, h(MarkIcon, { size: 20, color: '#059669' })),
          h('div', { className: 'mr-nav' },
            navItems.map(([id, label, badge]) => h('button', {
              key: id, 'data-on': String(view === id), onClick: () => setView(id),
            }, label, badge ? h('span', { className: 'mr-badge' }, badge > 99 ? '99+' : badge) : null)),
          ),
          h('div', { className: 'mr-rail-foot' }, 'MedTech Radar', h('br'), '本地数据'),
        ),
        h('div', { className: 'mr-main' },
          h('div', { className: 'mr-top' },
            h('div', { className: 'mr-brand' },
              h('b', null, 'MedTech Radar'),
              h('span', null, '医疗 · AI · 科技资讯工作台'),
            ),
            h('div', { className: 'mr-stats' },
              h('div', { className: 'mr-stat' }, h('b', null, stats.sources), h('span', null, '监控信源')),
              h('div', { className: 'mr-stat' }, h('b', null, stats.todayItems), h('span', null, '今日素材')),
              h('div', { className: 'mr-stat' }, h('b', null, stats.selected || stats.candidates), h('span', null, '优质选题')),
              h('div', { className: 'mr-stat' }, h('b', null, stats.drafts), h('span', null, '待审文章')),
            ),
            h('div', { className: 'mr-spacer' }),
            busy ? h('span', { className: 'mr-busy' }, h('span', { className: 'mr-dot' }), busy + '…') : null,
            h('button', { className: 'mr-btn', onClick: load, disabled: Boolean(busy) }, '刷新'),
            h('button', { className: 'mr-btn primary', onClick: collect, disabled: Boolean(busy) }, '立即采集'),
          ),
          error ? h('div', { className: 'mr-error', style: { margin: '10px 20px 0' } }, error) : null,
          h('div', { className: 'mr-view' }, (views[view] || renderFeed)()),
        ),
        toast ? h('div', { className: 'mr-toast' }, toast) : null,
      )
    }

    function StyleTag() {
      return h('style', { 'data-dsh-radar': 'panel' }, CSS)
    }

    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }
      static getDerivedStateFromError(error) {
        return { error }
      }
      componentDidCatch(error) {
        try {
          console.warn('medtech-radar panel render error', error)
        } catch {
          /* ignore */
        }
      }
      render() {
        if (this.state.error) {
          return h('div', { className: 'mr-root' },
            h(StyleTag),
            h('div', { className: 'mr-empty' },
              h('b', null, '工作台渲染失败'),
              h('div', { style: { fontSize: 11, wordBreak: 'break-all' } }, String(this.state.error && this.state.error.message ? this.state.error.message : this.state.error)),
            ),
          )
        }
        return this.props.children
      }
    }

    function Panel() {
      return h(PanelBoundary, null, h(App))
    }

    function PanelIcon(props) {
      const size = (props && props.size) || 20
      return h(MarkIcon, { size: size - 2, color: props && props.active ? '#059669' : 'currentColor' })
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const seat = (name, factory) => {
          const run = () => {
            if (ctx.slots && typeof ctx.slots.inject === 'function') return ctx.slots.inject(name, factory)
            return factory()
          }
          try {
            if (typeof ctx.effect === 'function') ctx.effect(run, 'medtech-radar: ' + name)
            else run()
          } catch (err) {
            try {
              console.warn('medtech-radar: 注册 ' + name + ' 失败', err)
            } catch {
              /* ignore */
            }
          }
        }
        seat('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 13, label: PANEL_LABEL }, PanelIcon),
        )
        seat('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, Panel))
      },
      __test: {
        PANEL_ID,
        THEMES,
        SAMPLE_MD,
        parseMarkdown,
        renderArticle,
        validate,
        reviewChecks,
        App,
        PanelIcon,
      },
    }
  },
})
