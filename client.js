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
.mr-root{
  --mr-brand:#059669;--mr-brand-strong:#047857;--mr-brand-weak:rgba(5,150,105,.10);
  --mr-bg:#f6f7f9;--mr-surface:#fff;--mr-subtle:#f2f4f7;--mr-subtle-2:#eef0f3;
  --mr-border:#e5e7eb;--mr-border-2:#d5d9e0;
  --mr-text:#1f2328;--mr-text-2:#4b5563;--mr-text-3:#6b7280;
  --mr-danger:#b91c1c;--mr-danger-bg:rgba(220,38,38,.08);
  --mr-warn:#b45309;--mr-warn-bg:rgba(245,158,11,.14);
  --mr-info:#1d4ed8;--mr-info-bg:rgba(37,99,235,.10);
  --mr-ok-bg:rgba(5,150,105,.10);
  --mr-r-xs:6px;--mr-r-sm:8px;--mr-r:10px;
  --mr-s1:4px;--mr-s2:8px;--mr-s3:12px;--mr-s4:16px;--mr-s5:24px;
  --mr-ctrl:32px;--mr-ctrl-sm:28px;
  --mr-fs:13.5px;--mr-fs-title:14px;--mr-fs-sm:12px;--mr-fs-page:19px;--mr-fs-sec:15px;
  position:relative;display:flex;height:100%;min-height:0;overflow:hidden;
  background:var(--mr-bg);color:var(--mr-text);
  font:var(--mr-fs)/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  container-type:inline-size;container-name:mr;
}
.mr-root *{box-sizing:border-box}
.mr-root button,.mr-root input,.mr-root select,.mr-root textarea{font:inherit;color:inherit}
.mr-root :focus-visible{outline:2px solid var(--mr-brand);outline-offset:2px}
.mr-rail{flex:none;width:76px;display:flex;flex-direction:column;align-items:stretch;gap:2px;padding:var(--mr-s2) var(--mr-s2) var(--mr-s3);border-right:1px solid var(--mr-border);background:var(--mr-surface)}
.mr-logo{height:36px;display:flex;align-items:center;justify-content:center;color:var(--mr-brand);margin-bottom:var(--mr-s2)}
.mr-nav{display:flex;flex-direction:column;gap:2px}
.mr-navbtn{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-height:46px;padding:5px 2px;border:0;border-radius:var(--mr-r-sm);background:transparent;color:var(--mr-text-3);font-size:12px;font-weight:600;cursor:pointer;transition:background .12s,color .12s}
.mr-navbtn:hover{background:var(--mr-subtle);color:var(--mr-text)}
.mr-navbtn:active{background:var(--mr-subtle-2)}
.mr-navbtn[data-on="true"]{background:var(--mr-brand-weak);color:var(--mr-brand-strong)}
.mr-navbtn[data-on="true"]:before{content:"";position:absolute;left:-8px;top:10px;bottom:10px;width:3px;border-radius:0 3px 3px 0;background:var(--mr-brand)}
.mr-navicon{display:flex;align-items:center;justify-content:center;height:18px}
.mr-navlabel{line-height:1.2;letter-spacing:.2px}
.mr-badge{position:absolute;top:4px;right:8px;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--mr-brand);color:#fff;font-size:11px;line-height:16px;font-weight:700;text-align:center}
.mr-rail-foot{margin-top:auto;padding:var(--mr-s2) 0 0;font-size:12px;color:var(--mr-text-3);text-align:center;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mr-main{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;background:var(--mr-bg)}
.mr-top{flex:none;display:flex;align-items:center;gap:var(--mr-s3);padding:10px var(--mr-s4);border-bottom:1px solid var(--mr-border);background:var(--mr-surface);flex-wrap:wrap}
.mr-brand{display:flex;flex-direction:column;gap:0;min-width:0}
.mr-brand b{font-size:16px;font-weight:700;letter-spacing:.2px;line-height:1.25}
.mr-brand span{font-size:12px;color:var(--mr-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mr-stats{display:flex;gap:var(--mr-s2);margin-left:var(--mr-s1);flex-wrap:wrap}
.mr-stat{display:flex;flex-direction:column;align-items:flex-start;padding:2px var(--mr-s3);border-left:1px solid var(--mr-border);min-width:0}
.mr-stat b{font-size:15px;font-weight:700;line-height:1.25;font-variant-numeric:tabular-nums}
.mr-stat span{font-size:12px;color:var(--mr-text-3);white-space:nowrap}
.mr-spacer{flex:1}
.mr-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--mr-ctrl);padding:0 var(--mr-s3);border-radius:var(--mr-r-sm);border:1px solid var(--mr-border-2);background:var(--mr-surface);color:var(--mr-text);font-size:13px;font-weight:550;cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s,color .12s}
.mr-btn:hover:not(:disabled){background:var(--mr-subtle)}
.mr-btn:active:not(:disabled){transform:translateY(1px)}
.mr-btn.primary{background:var(--mr-brand);border-color:var(--mr-brand);color:#fff}
.mr-btn.primary:hover:not(:disabled){background:var(--mr-brand-strong);border-color:var(--mr-brand-strong)}
.mr-btn.danger{color:var(--mr-danger);border-color:rgba(220,38,38,.35);background:var(--mr-surface)}
.mr-btn.danger:hover:not(:disabled){background:var(--mr-danger-bg)}
.mr-btn.ghost{background:transparent;border-color:transparent;color:var(--mr-text-3)}
.mr-btn.ghost:hover:not(:disabled){background:var(--mr-subtle);color:var(--mr-text)}
.mr-btn.mini{height:var(--mr-ctrl-sm);padding:0 var(--mr-s2);font-size:12px}
.mr-btn:disabled{opacity:.55;cursor:not-allowed}
.mr-btn[data-loading="true"]{opacity:.75;cursor:progress}
.mr-view{flex:1;min-height:0;overflow:auto;padding:var(--mr-s4)}
.mr-pagehead{display:flex;align-items:flex-end;gap:var(--mr-s3);margin:0 0 var(--mr-s4);flex-wrap:wrap}
.mr-pagehead-main{min-width:0;flex:1}
.mr-pagehead h2{margin:0;font-size:var(--mr-fs-page);font-weight:700;line-height:1.3;letter-spacing:.2px}
.mr-pagehead p{margin:2px 0 0;font-size:12.5px;color:var(--mr-text-3);line-height:1.5}
.mr-page-actions{display:flex;gap:var(--mr-s2);align-items:center;flex-wrap:wrap}
.mr-h{display:flex;align-items:center;gap:var(--mr-s2);margin:0 0 var(--mr-s3);flex-wrap:wrap}
.mr-h h3{margin:0;font-size:var(--mr-fs-sec);font-weight:650}
.mr-note{font-size:12px;color:var(--mr-text-3);line-height:1.5}
.mr-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--mr-s2);min-height:132px;color:var(--mr-text-3);font-size:13px;text-align:center;border:1px dashed var(--mr-border);border-radius:var(--mr-r);padding:var(--mr-s5) var(--mr-s4);background:var(--mr-surface)}
.mr-empty b{font-size:14px;color:var(--mr-text);font-weight:600}
.mr-empty-sm{display:flex;align-items:center;gap:var(--mr-s2);color:var(--mr-text-3);font-size:12.5px;padding:var(--mr-s3);border:1px dashed var(--mr-border);border-radius:var(--mr-r-sm);background:var(--mr-surface)}
.mr-error{display:flex;align-items:flex-start;gap:var(--mr-s2);border:1px solid rgba(220,38,38,.35);background:var(--mr-danger-bg);color:var(--mr-danger);border-radius:var(--mr-r-sm);padding:var(--mr-s2) var(--mr-s3);font-size:12.5px;line-height:1.5;margin-bottom:var(--mr-s3)}
.mr-filters{display:flex;align-items:center;gap:var(--mr-s2);flex-wrap:wrap;margin-bottom:var(--mr-s3)}
.mr-filters .mr-grow{flex:1;min-width:140px}
.mr-sticky{position:sticky;top:0;z-index:2;background:var(--mr-bg);padding-top:2px;padding-bottom:var(--mr-s2)}
.mr-chips{display:flex;flex-wrap:wrap;gap:var(--mr-s1)}
.mr-chip{height:var(--mr-ctrl-sm);padding:0 10px;border-radius:999px;border:1px solid var(--mr-border-2);background:var(--mr-surface);font-size:12px;font-weight:550;cursor:pointer;color:var(--mr-text-2);white-space:nowrap}
.mr-chip:hover{border-color:var(--mr-brand);color:var(--mr-brand-strong)}
.mr-chip[data-on="true"]{background:var(--mr-brand);border-color:var(--mr-brand);color:#fff}
.mr-input,.mr-select{height:var(--mr-ctrl);padding:0 var(--mr-s2);border-radius:var(--mr-r-sm);border:1px solid var(--mr-border-2);background:var(--mr-surface);font-size:13px;outline:none;min-width:0}
.mr-input:hover,.mr-select:hover{border-color:var(--mr-text-3)}
.mr-input:focus,.mr-select:focus{border-color:var(--mr-brand);box-shadow:0 0 0 3px rgba(5,150,105,.14)}
.mr-list{display:flex;flex-direction:column;gap:var(--mr-s2)}
.mr-row{display:flex;align-items:flex-start;gap:var(--mr-s3);padding:var(--mr-s3);border:1px solid var(--mr-border);border-radius:var(--mr-r);background:var(--mr-surface);transition:border-color .12s,box-shadow .12s}
.mr-row:hover{border-color:var(--mr-border-2)}
.mr-row[data-on="true"]{border-color:var(--mr-brand);box-shadow:inset 0 0 0 1px var(--mr-brand)}
.mr-row-main{flex:1;min-width:0}
.mr-row-title{font-size:var(--mr-fs-title);font-weight:600;line-height:1.5;color:var(--mr-text);overflow-wrap:break-word;word-break:break-word}
.mr-row-title.clamp2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.mr-row-title.clamp3{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.mr-row-meta{font-size:12px;color:var(--mr-text-3);display:flex;gap:var(--mr-s2);flex-wrap:wrap;margin-top:var(--mr-s1);line-height:1.5;align-items:center}
.mr-tag{display:inline-block;padding:0 6px;border-radius:var(--mr-r-xs);background:var(--mr-subtle);font-size:12px;color:var(--mr-text-3);line-height:18px;white-space:nowrap}
.mr-score{flex:none;width:44px;padding:4px 0;border-radius:var(--mr-r-sm);display:flex;flex-direction:column;align-items:center;justify-content:center;font-variant-numeric:tabular-nums;background:var(--mr-ok-bg);color:var(--mr-brand-strong)}
.mr-score b{font-size:15px;line-height:1.15;font-weight:700}
.mr-score span{font-size:11px;opacity:.85;line-height:1.2}
.mr-score[data-tone="warm"]{background:var(--mr-warn-bg);color:var(--mr-warn)}
.mr-score[data-tone="low"]{background:var(--mr-subtle);color:var(--mr-text-3)}
.mr-scorechip{flex:none;display:inline-flex;align-items:baseline;gap:1px;padding:3px 8px;border-radius:var(--mr-r-sm);background:var(--mr-ok-bg);color:var(--mr-brand-strong);font-variant-numeric:tabular-nums}
.mr-scorechip b{font-size:14px;font-weight:700;line-height:1}
.mr-scorechip span{font-size:11px;opacity:.85}
.mr-scorechip[data-tone="warm"]{background:var(--mr-warn-bg);color:var(--mr-warn)}
.mr-scorechip[data-tone="low"]{background:var(--mr-subtle);color:var(--mr-text-3)}
.mr-split{display:flex;gap:var(--mr-s4);align-items:flex-start}
.mr-pane{flex:1;min-width:0}
.mr-pane.side{flex:none;width:320px}
.mr-card{border:1px solid var(--mr-border);border-radius:var(--mr-r);background:var(--mr-surface);padding:var(--mr-s4);margin-bottom:var(--mr-s3)}
.mr-card h4{margin:0 0 var(--mr-s2);font-size:13px;font-weight:650}
.mr-kv{display:flex;justify-content:space-between;gap:var(--mr-s3);padding:6px 0;font-size:12.5px;border-bottom:1px solid var(--mr-border)}
.mr-kv:last-child{border-bottom:0}
.mr-kv span:first-child{color:var(--mr-text-3);flex:none;white-space:nowrap}
.mr-bar{height:6px;border-radius:3px;background:var(--mr-subtle-2);overflow:hidden}
.mr-bar i{display:block;height:100%;border-radius:3px;background:var(--mr-brand);min-width:3px}
.mr-metrics{display:flex;flex-direction:column;gap:var(--mr-s1)}
.mr-metric{display:flex;align-items:center;gap:var(--mr-s2);font-size:12px}
.mr-metric>span{color:var(--mr-text-3);flex:none}
.mr-metric .mr-bar{flex:1;min-width:40px}
.mr-metric>b{flex:none;text-align:right;font-variant-numeric:tabular-nums;font-size:12px;font-weight:600}
.mr-funnel{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:var(--mr-s2);margin-bottom:var(--mr-s3)}
.mr-step{border:1px solid var(--mr-border);border-radius:var(--mr-r-sm);padding:var(--mr-s2) 10px;background:var(--mr-surface);min-width:0}
.mr-step b{display:block;font-size:16px;font-weight:700;line-height:1.25;font-variant-numeric:tabular-nums}
.mr-step span{font-size:12px;color:var(--mr-text-3);display:block;line-height:1.4}
.mr-grid2{display:grid;grid-template-columns:1fr 1fr;gap:var(--mr-s2)}
.mr-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.mr-field>label{font-size:12px;color:var(--mr-text-3)}
.mr-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:var(--mr-s3);align-items:end}
.mr-editor,.mr-preview{flex:1;min-width:0;display:flex;flex-direction:column;border:1px solid var(--mr-border);border-radius:var(--mr-r);overflow:hidden;height:520px;background:var(--mr-surface)}
.mr-editor textarea{flex:1;min-height:0;resize:none;border:0;outline:none;padding:var(--mr-s4);background:var(--mr-surface);font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12.5px;line-height:1.85}
.mr-preview{background:#f5f6f8}
.mr-preview-body{flex:1;min-height:0;overflow:auto;padding:var(--mr-s4)}
.mr-paper{max-width:677px;margin:0 auto;background:#fff;box-shadow:0 2px 14px rgba(16,24,40,.08);padding:28px 26px 34px}
.mr-toolbar{flex:none;display:flex;align-items:center;gap:var(--mr-s2);padding:var(--mr-s2) 10px;border-bottom:1px solid var(--mr-border);background:var(--mr-surface);flex-wrap:wrap}
.mr-weights{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:var(--mr-s2) var(--mr-s4);margin-bottom:var(--mr-s2)}
.mr-weight{display:flex;align-items:center;gap:var(--mr-s2);font-size:12px}
.mr-weight label{flex:none;width:64px;color:var(--mr-text-3)}
.mr-weight input[type=range]{flex:1;accent-color:var(--mr-brand);min-width:60px}
.mr-weight b{width:26px;text-align:right;font-variant-numeric:tabular-nums}
.mr-technical{display:flex;flex-wrap:wrap;gap:var(--mr-s1)}
.mr-kw{display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:999px;border:1px solid var(--mr-border-2);background:var(--mr-surface);font-size:12px;cursor:pointer;color:var(--mr-text)}
.mr-kw:hover{border-color:var(--mr-brand);color:var(--mr-brand-strong)}
.mr-kw i{width:6px;height:6px;border-radius:50%;background:var(--mr-brand);flex:none}
.mr-kw b{font-weight:600;font-variant-numeric:tabular-nums;color:var(--mr-text-3)}
.mr-toast{position:absolute;left:50%;bottom:var(--mr-s5);transform:translateX(-50%);background:#1f2328;color:#fff;font-size:12.5px;font-weight:550;padding:var(--mr-s2) var(--mr-s4);border-radius:999px;box-shadow:0 8px 24px rgba(0,0,0,.22);z-index:9;pointer-events:none;max-width:90%}
.mr-busy{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--mr-brand-strong)}
.mr-dot{width:6px;height:6px;border-radius:50%;background:var(--mr-brand);animation:mr-pulse 1s infinite}
@keyframes mr-pulse{0%,100%{opacity:.35}50%{opacity:1}}
.mr-check{display:flex;align-items:flex-start;gap:var(--mr-s2);padding:6px 0;font-size:12.5px;border-bottom:1px solid var(--mr-border)}
.mr-check:last-child{border-bottom:0}
.mr-check i{flex:none;width:16px;height:16px;border-radius:50%;margin-top:1px;font-style:normal;font-size:11px;line-height:16px;text-align:center;color:#fff;background:var(--mr-brand)}
.mr-check i[data-bad="true"]{background:#d97706}
.mr-status{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;background:var(--mr-subtle);color:var(--mr-text-2);white-space:nowrap}
.mr-status[data-s="review"]{background:var(--mr-warn-bg);color:var(--mr-warn)}
.mr-status[data-s="approved"]{background:var(--mr-info-bg);color:var(--mr-info)}
.mr-status[data-s="published"]{background:var(--mr-ok-bg);color:var(--mr-brand-strong)}
.mr-status[data-s="error"]{background:var(--mr-danger-bg);color:var(--mr-danger)}
.mr-status[data-s="idle"]{background:var(--mr-subtle);color:var(--mr-text-3)}
.mr-link{color:var(--mr-brand-strong);text-decoration:none;font-size:12.5px;font-weight:550}
.mr-link:hover{text-decoration:underline}
.mr-table{width:100%;border-collapse:collapse;font-size:12.5px}
.mr-table th{text-align:left;font-weight:600;color:var(--mr-text-3);padding:6px 8px;border-bottom:1px solid var(--mr-border);white-space:nowrap}
.mr-table td{padding:6px 8px;border-bottom:1px solid var(--mr-border);vertical-align:top}
.mr-table tr:last-child td{border-bottom:0}
.mr-more{position:relative;display:inline-flex}
.mr-more-menu{position:absolute;right:0;top:calc(100% + 4px);min-width:150px;background:var(--mr-surface);border:1px solid var(--mr-border);border-radius:var(--mr-r-sm);box-shadow:0 8px 24px rgba(16,24,40,.12);padding:4px;z-index:5;display:flex;flex-direction:column;gap:2px}
.mr-more-menu button{text-align:left;border:0;background:transparent;border-radius:var(--mr-r-xs);padding:6px 8px;font-size:12.5px;cursor:pointer;color:var(--mr-text)}
.mr-more-menu button:hover{background:var(--mr-subtle)}
.mr-more-menu button.danger{color:var(--mr-danger)}
.mr-srcrow{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:var(--mr-s2);align-items:center;padding:8px var(--mr-s3);border-bottom:1px solid var(--mr-border)}
.mr-srcrow:last-child{border-bottom:0}
.mr-srcrow[data-off="true"]{background:var(--mr-subtle)}
.mr-srcname{font-size:13px;font-weight:600;overflow-wrap:break-word;word-break:break-word}
.mr-srcmeta{font-size:12px;color:var(--mr-text-3);display:flex;gap:var(--mr-s2);flex-wrap:wrap;margin-top:2px;align-items:center}
.mr-group{border:1px solid var(--mr-border);border-radius:var(--mr-r);background:var(--mr-surface);margin-bottom:var(--mr-s3);overflow:hidden}
.mr-group-head{display:flex;align-items:center;gap:var(--mr-s2);padding:8px var(--mr-s3);background:var(--mr-subtle);border:0;width:100%;cursor:pointer;font-size:12.5px;font-weight:600;color:var(--mr-text);text-align:left}
.mr-group-head:hover{background:var(--mr-subtle-2)}
.mr-savebar{display:inline-flex;align-items:center;gap:6px;font-size:12px}
.mr-savebar[data-state="dirty"]{color:var(--mr-warn)}
.mr-savebar[data-state="saved"]{color:var(--mr-brand-strong)}
.mr-savebar[data-state="saving"]{color:var(--mr-text-3)}
.mr-savebar[data-state="error"]{color:var(--mr-danger)}
.mr-tabs{display:inline-flex;border:1px solid var(--mr-border-2);border-radius:var(--mr-r-sm);overflow:hidden}
.mr-tabs button{border:0;background:var(--mr-surface);padding:0 12px;height:var(--mr-ctrl-sm);font-size:12.5px;cursor:pointer;color:var(--mr-text-2)}
.mr-tabs button[data-on="true"]{background:var(--mr-brand);color:#fff}
.mr-back{display:none}
.mr-write-tabs{display:none}
@container mr (max-width:1080px){
  .mr-split{flex-direction:column;align-items:stretch}
  .mr-pane.side{width:auto}
  .mr-write-tabs{display:inline-flex}
  .mr-split[data-pane="edit"] .mr-preview{display:none}
  .mr-split[data-pane="preview"] .mr-editor{display:none}
}
@container mr (max-width:900px){
  .mr-split[data-detail="1"] .mr-pane-list{display:none}
  .mr-back{display:inline-flex}
  .mr-editor,.mr-preview{height:420px}
}
@container mr (max-width:860px){
  .mr-stat.secondary{display:none}
  .mr-brand span{display:none}
}
@container mr (max-width:760px){
  .mr-view{padding:var(--mr-s3)}
  .mr-top{padding:8px var(--mr-s3);gap:var(--mr-s2)}
  .mr-rail{width:64px;padding:var(--mr-s2) 4px var(--mr-s3)}
  .mr-grid2{grid-template-columns:1fr}
  .mr-funnel{grid-template-columns:repeat(2,1fr)}
  .mr-pane.side{width:auto}
}
@container mr (max-width:620px){
  .mr-rail{width:56px}
  .mr-navlabel{font-size:11px}
  .mr-rail-foot{display:none}
  .mr-pagehead h2{font-size:17px}
}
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

    /* 左侧导航图标：统一 24 网格线性风格 */
    const NAV_PATHS = {
      feed: ['M4 6h16', 'M4 12h16', 'M4 18h10'],
      topics: ['M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3z', 'M9 21h6'],
      research: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M20 20l-4.2-4.2'],
      write: ['M4 20l1-4L16 5l3 3L8 19z', 'M14 7l3 3'],
      drafts: ['M6 3h8l4 4v14H6z', 'M14 3v5h5', 'M9 13h6', 'M9 17h4'],
      review: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M8 12l2.5 2.5L16 9'],
      radar: ['M12 12a9 9 0 1 0 9 9', 'M12 12a4.5 4.5 0 1 0 4.5 4.5', 'M12 12v9'],
      sources: ['M5 19a1 1 0 1 0 0 .01', 'M5 12a7 7 0 0 1 7 7', 'M5 5a14 14 0 0 1 14 14'],
      analytics: ['M5 20V11', 'M12 20V4', 'M19 20v-6'],
      discover: ['M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z'],
      articles: ['M6 3h8l4 4v14H6z', 'M14 3v5h5', 'M9 13h6', 'M9 17h4'],
      settings: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M15 7a2 2 0 1 0 0 .01', 'M9 17a2 2 0 1 0 0 .01'],
    }

    function NavIcon(props) {
      const name = props && props.name
      const paths = NAV_PATHS[name] || NAV_PATHS.feed
      return h(
        'svg',
        { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        paths.map((d, index) => h('path', { key: index, d })),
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

    function App(props) {
      const sessionId = (props && props.sessionId) || ''
      const [state, setState] = useState(null)
      const [view, setView] = useState('discover')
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
      const [sourceForm, setSourceForm] = useState({ open: false, name: '', url: '', kind: 'rss', category: 'research', query: '' })
      /* 本次 UI 改造新增的展示态（不参与业务） */
      const [showAllKeywords, setShowAllKeywords] = useState(false)
      const [collapsedCats, setCollapsedCats] = useState({})
      const [srcQuery, setSrcQuery] = useState('')
      const [srcStatus, setSrcStatus] = useState('all')
      const [writePane, setWritePane] = useState('edit')
      const [saveState, setSaveState] = useState('saved')
      const [busySource, setBusySource] = useState('')
      const [openMenu, setOpenMenu] = useState('')
      const [metricEdit, setMetricEdit] = useState({})
      const [commission, setCommission] = useState(null)
      const [commissionText, setCommissionText] = useState('')
      /* 信息架构改版：三入口 + 文章内工作区 */
      const [discoverMode, setDiscoverMode] = useState('picked')
      const [showTrends, setShowTrends] = useState(false)
      const [articleFilter, setArticleFilter] = useState('active')
      const [artPanel, setArtPanel] = useState('')
      const [createFor, setCreateFor] = useState('')
      const [createColumn, setCreateColumn] = useState('')
      const [showChecks, setShowChecks] = useState(true)
      const [prefs, setPrefs] = useState({ theme: 'moyu-green', author: '' })
      const prefsLoaded = useRef(false)
      const timer = useRef(null)
      const toastTimer = useRef(null)
      const savedRef = useRef('')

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

      /* ---------- 展示辅助（不改业务） ---------- */

      const pageHead = (title, desc, actions) =>
        h('div', { className: 'mr-pagehead' },
          h('div', { className: 'mr-pagehead-main' },
            h('h2', null, title),
            desc ? h('p', null, desc) : null,
          ),
          actions && actions.length ? h('div', { className: 'mr-page-actions' }, actions) : null,
        )

      const docSnapshot = () => JSON.stringify({ t: draftTitle, m: markdown, th: theme, c: column })
      /* 传入刚落库的值，避免 setState 尚未生效时读到旧值把新文档标成「未保存」 */
      const snapshotOf = (next) => JSON.stringify({
        t: next && next.title !== undefined ? next.title : draftTitle,
        m: next && next.markdown !== undefined ? next.markdown : markdown,
        th: next && next.theme !== undefined ? next.theme : theme,
        c: next && next.column !== undefined ? next.column : column,
      })
      const markSaved = (next) => {
        savedRef.current = next ? snapshotOf(next) : docSnapshot()
        setSaveState('saved')
      }
      const isDirty = () => Boolean(draftId) && docSnapshot() !== savedRef.current
      /* 切页 / 切草稿前拦未保存编辑，避免静默丢失 */
      const guardLeave = (go) => {
        if (!draftId || !isDirty()) return go()
        const ok = typeof window === 'undefined' || typeof window.confirm !== 'function'
          ? true
          : window.confirm('有未保存的修改，离开会丢失。继续？')
        return ok ? go() : undefined
      }
      const goto = (next) => guardLeave(() => {
        /* 点「我的文章」回到列表；文章工作区用「← 所有文章」或列表里的「打开」进入 */
        if (next === 'articles') {
          setDraftId('')
          savedRef.current = ''
          setSaveState('saved')
          setArtPanel('')
        }
        setView(next)
      })

      /* ---------- 信息架构：偏好 / 阶段 / 文章工作区 ---------- */

      /* 主题与署名是「记得住」的偏好，只存本地，不影响正文 */
      const readPrefs = () => {
        try {
          const raw = window.localStorage && window.localStorage.getItem(STORE_KEY)
          if (!raw) return null
          const parsed = JSON.parse(raw)
          return parsed && typeof parsed === 'object' ? parsed : null
        } catch {
          return null
        }
      }
      const writePrefs = (next) => {
        try {
          if (window.localStorage) window.localStorage.setItem(STORE_KEY, JSON.stringify(next))
        } catch {
          /* 存储不可用时静默 */
        }
      }

      /* 与后端 approvalForPublish 同口径：该稿所属选题有人工（human(ui)）通过 */
      const topicReviewOf = (draft) =>
        (state.reviews || []).filter((row) => row.kind === 'topic' && row.refId === (draft && draft.topicId)).pop() || null
      const canPublishDraft = (draft) => {
        const review = topicReviewOf(draft)
        return Boolean(review && review.status === 'approved' && review.decidedBy === 'human(ui)')
      }
      const draftReviewOf = (draft) =>
        (state.reviews || []).filter((row) => row.kind === 'draft' && row.refId === (draft && draft.id)).pop() || null

      /* 当前阶段必须由真实状态推导；异常照实说出来，不合并成「通过」 */
      const stageOf = (draft) => {
        const topicReview = topicReviewOf(draft)
        if (draft.status === 'published') return { key: 'done', label: '已发布', next: '回填运营数据', tone: 'published' }
        if (canPublishDraft(draft)) return { key: 'ready', label: '待发布', next: '标记已发布', tone: 'approved' }
        if (topicReview && topicReview.status === 'pending') return { key: 'confirm', label: '等待人工确认', next: '在本文底部通过或退回', tone: 'review' }
        if (topicReview && topicReview.status === 'rejected') return { key: 'rejected', label: '已退回', next: '按意见修改后重新提交确认', tone: 'error' }
        if (draft.status === 'approved') return { key: 'conflict', label: '状态不一致', next: '该稿标记为已通过，但选题没有人通过记录', tone: 'error' }
        return { key: 'drafting', label: '写作中', next: '改正文，然后提交人工确认', tone: 'draft' }
      }
      const checksOf = (draft) => {
        const html = renderArticle(draft.markdown, { theme: draft.theme || 'moyu-green', author }).html
        return reviewChecks(draft.markdown, html)
      }

      const articleOf = (id) => (state.drafts || []).find((row) => row.id === id) || null

      const loadDraftIntoEditor = (draft) => {
        setDraftId(draft.id)
        setMarkdown(draft.markdown || '')
        setDraftTitle(draft.title || '')
        setTheme(draft.theme || prefs.theme || 'moyu-green')
        setColumn(draft.column || 'medical-ai')
        setAiTells(null)
        setArtPanel('')
        setWritePane('edit')
        markSaved({ title: draft.title || '', markdown: draft.markdown || '', theme: draft.theme || prefs.theme || 'moyu-green', column: draft.column || 'medical-ai' })
      }

      /* 进入某篇文章的工作区（同一页面内），离开前拦未保存编辑 */
      const openArticle = (draft) => {
        if (!draft) return
        if (draftId && draftId !== draft.id && isDirty()) {
          const ok = typeof window === 'undefined' || typeof window.confirm !== 'function'
            ? true
            : window.confirm('当前文章有未保存的修改，切换会丢失。继续？')
          if (!ok) return
        }
        loadDraftIntoEditor(draft)
        setView('articles')
      }

      /* 从「发现」发起：写这篇 —— 选题与栏目在此一次性设定 */
      /* 「写这篇」= 派一个子 Agent 去写，不再用模板拼稿。
         委托文本只由 Host 的 buildCommissionPrompt 生成，客户端不再保留第二份副本。 */
      const startArticle = (item, columnId) => run('派子 Agent 写作', async () => {
        const col = columnId || state.columns[0].id
        const column = state.columns.find((row) => row.id === col) || state.columns[0]
        setCommissionText('')
        try {
          const data = await api('/commission', { itemId: item.id, column: col, sessionId })
          applyState(data.state)
          setCommission(data.commission)
          setCommissionText(String(data.commission.prompt || ''))
          setCreateFor('')
          setView('articles')
          flash('已派给子 Agent，正在按「' + column.name + '」写；完成后会自动出现在「我的文章」')
        } catch (error) {
          setCommission(null)
          /* 派不出去时把同一份委托文本取回来，让人可以复制给 Agent 手动跑 */
          try {
            const fallback = await api('/commission/prompt?itemId=' + encodeURIComponent(item.id) + '&column=' + encodeURIComponent(col))
            setCommissionText(String(fallback.prompt || ''))
          } catch {
            /* 取不到就只报错，不编文本 */
          }
          throw error
        }
      })

      /* 提交「选题」人工确认：沿用现有 review submit 接口（决定权仍在人） */
      const submitTopicConfirm = (draft) => run('提交人工确认', async () => {
        const data = await api('/review', { action: 'submit', kind: 'topic', refId: draft.topicId, note: '文章工作区内提交，待人工确认' })
        applyState(data.state)
        flash('已提交人工确认，通过后可标记发布')
      })

      /* 文章内的人工确认（通过 / 退回），决定权不变，只是不再跳页 */
      const decideTopicInline = (draft, decision) => run('人工确认', async () => {
        const review = topicReviewOf(draft)
        if (!review) throw new Error('还没有可处理的确认项，请先提交')
        const data = await api('/review', { action: 'decide', id: review.id, decision })
        applyState(data.state)
        flash(decision === 'approved' ? '已通过，可以标记发布' : '已退回，按意见修改后可重新提交')
      })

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

      /* 编辑内容变化时同步「未保存 / 已保存」提示 */
      useEffect(() => {
        if (!draftId) return
        if (saveState === 'saving' || saveState === 'error') return
        setSaveState(docSnapshot() === savedRef.current ? 'saved' : 'dirty')
      }, [markdown, draftTitle, theme, column, draftId])

      /* Esc 关闭更多菜单 */
      useEffect(() => {
        if (!openMenu) return undefined
        const onKey = (event) => { if (event.key === 'Escape') setOpenMenu('') }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [openMenu])

      /* 读取一次本地偏好（主题 / 署名） */
      useEffect(() => {
        if (prefsLoaded.current) return
        prefsLoaded.current = true
        const saved = readPrefs()
        if (!saved) return
        if (typeof saved.theme === 'string' && THEMES.some((row) => row.id === saved.theme)) setTheme(saved.theme)
        if (typeof saved.author === 'string') setAuthor(saved.author)
        setPrefs({ theme: saved.theme || 'moyu-green', author: typeof saved.author === 'string' ? saved.author : '' })
      }, [])

      /* 子 Agent 写作进度：完成时刷新状态并打开它保存的草稿 */
      useEffect(() => {
        if (!commission || commission.status !== 'running') return undefined
        let stopped = false
        const tick = async () => {
          try {
            const data = await api('/commission?id=' + encodeURIComponent(commission.id))
            if (stopped) return
            setCommission(data.commission)
            applyState(data.state)
            if (data.commission.status !== 'running') {
              if (data.commission.draftId) {
                const draft = (data.state.drafts || []).find((row) => row.id === data.commission.draftId)
                if (draft) {
                  loadDraftIntoEditor(draft)
                  setView('articles')
                }
              }
              flash(data.commission.status === 'done'
                ? '子 Agent 写完并保存了草稿'
                : '子 Agent 结束但有问题：' + (data.commission.error || '未知原因'))
            }
          } catch {
            /* 轮询失败就下一轮再试 */
          }
        }
        const timer = setInterval(tick, 3000)
        return () => {
          stopped = true
          clearInterval(timer)
        }
      }, [commission && commission.id, commission && commission.status])

      /* 记住偏好：只影响预览与导出，不触发正文重生成 */
      useEffect(() => {
        if (!prefsLoaded.current) return
        const next = { theme, author }
        setPrefs(next)
        writePrefs(next)
      }, [theme, author])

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
        setArtPanel('research')
        flash('调研包已生成：' + (data.report.fetchError ? '原文抓取受限，使用摘要' : '已抓取原文'))
      })
      const viewReport = (report) => run('读取调研包', async () => {
        const data = await api('/research/view', { id: report.id })
        setReportDetail(data.report)
      })


      const openDraft = (draft) => guardLeave(() => {
        setAiTells(null)
        setDraftId(draft.id)
        setMarkdown(draft.markdown)
        setDraftTitle(draft.title)
        setTheme(draft.theme || 'moyu-green')
        setColumn(draft.column || 'medical-ai')
        markSaved({ title: draft.title, markdown: draft.markdown, theme: draft.theme || 'moyu-green', column: draft.column || 'medical-ai' })
        setWritePane('edit')
        setView('articles')
      })

      const saveDraft = () => run('保存草稿', async () => {
        setSaveState('saving')
        try {
          const data = await api('/draft/save', { id: draftId, markdown, title: draftTitle, theme, column })
          applyState(data.state)
          markSaved()
          flash(data.review ? '已保存并重新送审：编辑会让旧审批失效' : '已保存')
        } catch (err) {
          setSaveState('error')
          throw err
        }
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

      const copyCommission = async () => {
        if (!commissionText) return
        try {
          await navigator.clipboard.writeText(commissionText)
          flash('写作委托已复制，可直接贴给 Agent')
        } catch {
          flash('复制失败，请手动选择文本')
        }
      }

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
        return h('div', { className: 'mr-root' },
          h(StyleTag),
          h('div', { className: 'mr-empty' },
            h('b', null, error ? '读取数据失败' : (busy || '正在读取本地数据…')),
            error
              ? h('div', null, error)
              : h('div', { style: { fontSize: 12 } }, '数据来自本机 radar.json，不会上传。'),
            error ? h('button', { className: 'mr-btn mini', type: 'button', onClick: load }, '重试') : null,
          ),
        )
      }

      const stats = state.stats
      const categories = state.categories
      const categoryName = (id) => (categories.find((row) => row.id === id) || {}).name || id
      const categoryColor = (id) => (categories.find((row) => row.id === id) || {}).color || '#059669'

      const navItems = [
        ['discover', '发现', null],
        ['articles', '我的文章', stats.drafts || null],
        ['settings', '设置', null],
      ]

/* ---------- 视图：发现（资讯 + 选题 + 雷达） ---------- */

      const renderDiscover = () => {
        const query = feedQuery.trim().toLowerCase()
        const matches = (item) => {
          if (feedCat !== 'all' && item.category !== feedCat) return false
          if (!query) return true
          return (item.title + ' ' + (item.titleCn || '') + ' ' + (item.summary || '') + ' ' + (item.summaryCn || '') + ' ' + (item.tags || []).join(' ')).toLowerCase().includes(query)
        }
        /* 精选从素材里取（不只是选题池），否则新闻/产业源永远进不了首页。
           门槛用漏斗里的「评分 ≥60」；来源上限 3 条，素材不够不硬凑。 */
        const curatedPool = state.items
          .filter((item) => matches(item) && (item.score || 0) >= 60)
          .sort((a, b) => (b.score || 0) - (a.score || 0))
        /* 同源上限 3 条；所有素材都能直接写 */
        const perSource = {}
        const pickedItems = []
        for (const item of curatedPool) {
          const key = item.sourceName || item.sourceId || item.url || '未知来源'
          const used = perSource[key] || 0
          if (used >= 3) continue
          perSource[key] = used + 1
          pickedItems.push(item)
          if (pickedItems.length >= 40) break
        }
        const allItems = state.items.filter(matches).slice(0, 200)
        const items = discoverMode === 'picked' ? pickedItems : allItems
        const keywordTop = showAllKeywords ? state.keywords : state.keywords.slice(0, 12)

        const card = (item) => {
          const picking = createFor === item.id
          const reason = (item.reasons || []).join(' · ') || '综合评分靠前'
          const score = Math.round(item.score || 0)
          return h('div', { key: item.id, className: 'mr-row' },
            h('div', {
              className: 'mr-scorechip', 'data-tone': scoreTone(item.score),
              title: '选题综合评分（不是医学证据质量）',
            }, h('b', null, item.score ? score : '—'), h('span', null, '分')),
            h('div', { className: 'mr-row-main' },
              h('div', { className: 'mr-row-title clamp2', title: item.titleCn || item.title }, item.titleCn || item.title),
              h('div', { className: 'mr-note', style: { marginTop: 4 } }, reason),
              h('div', { className: 'mr-row-meta' },
                h('span', { style: { color: categoryColor(item.category) } }, categoryName(item.category)),
                h('span', null, item.sourceName || '—'),
                item.publishedAt
                  ? h('span', null, '发表 ' + relTime(item.publishedAt))
                  : h('span', { title: '该来源没有提供发布时间，只有入库时间' }, '发表时间未知'),
                item.publishedAt && (Date.now() - new Date(item.publishedAt).getTime()) < 48 * 3600 * 1000
                  ? h('span', { className: 'mr-status', 'data-s': 'published' }, '新')
                  : null,
              ),
              picking
                ? h('div', { className: 'mr-filters', style: { margin: '8px 0 0' } },
                  h('span', { className: 'mr-note' }, '栏目'),
                  h('select', {
                    className: 'mr-select', value: createColumn || state.columns[0].id, 'aria-label': '选择栏目',
                    style: { maxWidth: 220 },
                    onChange: (event) => setCreateColumn(event.target.value),
                  }, state.columns.map((row) => h('option', { key: row.id, value: row.id }, row.name))),
                  h('button', {
                    className: 'mr-btn mini primary', type: 'button', disabled: Boolean(busy),
                    onClick: () => startArticle(item, createColumn || state.columns[0].id),
                  }, '确认生成初稿'),
                  h('button', { className: 'mr-btn mini', type: 'button', onClick: () => setCreateFor('') }, '取消'),
                )
                : null,
            ),
            h('div', { style: { flex: 'none' } },
              h('button', {
                className: 'mr-btn primary', type: 'button', disabled: Boolean(busy),
                'aria-expanded': String(picking),
                onClick: () => {
                  if (picking) { setCreateFor(''); return }
                  setCreateFor(item.id)
                  setCreateColumn(prefs.column || state.columns[0].id)
                },
              }, picking ? '收起' : '写这篇'),
            ),
          )
        }

        return h('div', null,
          pageHead('发现', '默认看精选；同一来源最多 3 条，素材不够不硬凑，需要更多再切到全部素材。'),
          h('div', { className: 'mr-filters' },
            h('div', { className: 'mr-chips' },
              h('button', { type: 'button', className: 'mr-chip', 'data-on': String(discoverMode === 'picked'), onClick: () => setDiscoverMode('picked') }, '精选 ' + pickedItems.length),
              h('button', { type: 'button', className: 'mr-chip', 'data-on': String(discoverMode === 'all'), onClick: () => setDiscoverMode('all') }, '全部素材 ' + state.items.length),
            ),
            h('span', { className: 'mr-grow' }),
            h('button', { className: 'mr-btn primary', type: 'button', onClick: collect, disabled: Boolean(busy) }, '立即采集'),
          ),
          h('div', { className: 'mr-filters' },
            h('div', { className: 'mr-chips' },
              h('button', { type: 'button', className: 'mr-chip', 'data-on': String(feedCat === 'all'), onClick: () => setFeedCat('all') }, '全部分类'),
              categories.map((row) => h('button', {
                key: row.id, type: 'button', className: 'mr-chip', 'data-on': String(feedCat === row.id),
                onClick: () => setFeedCat(row.id),
              }, row.name)),
            ),
            h('span', { className: 'mr-grow' }),
            h('input', {
              className: 'mr-input', placeholder: '搜索标题 / 摘要 / 标签', value: feedQuery,
              style: { width: 200, maxWidth: '100%' }, 'aria-label': '搜索素材',
              onChange: (event) => setFeedQuery(event.target.value),
            }),
          ),
          items.length === 0
            ? h('div', { className: 'mr-empty' },
              h('b', null, discoverMode === 'picked' ? '精选里暂时没有素材' : '没有符合条件的素材'),
              discoverMode === 'picked'
                ? h('button', { className: 'mr-btn mini', type: 'button', onClick: () => setDiscoverMode('all') }, '切到全部素材')
                : h('button', { className: 'mr-btn mini', type: 'button', onClick: () => { setFeedQuery(''); setFeedCat('all') } }, '清除筛选'),
            )
            : h('div', { className: 'mr-list' }, items.map(card)),
          h('div', { className: 'mr-card', style: { marginTop: 'var(--mr-s4)' } },
            h('div', { className: 'mr-h' },
              h('h4', { style: { margin: 0 } }, '选题线索'),
              h('span', { className: 'mr-note' }, '关键词出现次数与事件聚合'),
              h('span', { className: 'mr-spacer' }),
              h('button', {
                className: 'mr-btn mini', type: 'button', 'aria-expanded': String(showTrends),
                onClick: () => setShowTrends(!showTrends),
              }, showTrends ? '收起' : '展开'),
            ),
            showTrends
              ? h('div', null,
                state.keywords.length === 0
                  ? h('div', { className: 'mr-empty-sm' }, '还没有关键词统计，先跑一轮采集。')
                  : h('div', { className: 'mr-technical' },
                    keywordTop.map((row) => h('button', {
                      key: row.term, type: 'button', className: 'mr-kw', title: '按此关键词过滤素材',
                      onClick: () => { setFeedQuery(row.term); setFeedCat('all'); setDiscoverMode('all') },
                    }, h('i', null), row.term, h('b', null, row.count)))),
                state.keywords.length > 12
                  ? h('div', { style: { marginTop: 6 } },
                    h('button', { className: 'mr-btn mini ghost', type: 'button', onClick: () => setShowAllKeywords(!showAllKeywords) },
                      showAllKeywords ? '只看前 12' : '展开全部 ' + state.keywords.length))
                  : null,
                  h('div', { className: 'mr-note', style: { marginTop: 8 } }, '按累计出现次数排序；没有历史对比数据，不能当成上升趋势。'),
                  h('div', { className: 'mr-h', style: { marginTop: 12 } },
                    h('h3', null, '事件聚合'), h('span', { className: 'mr-note' }, state.events.length + ' 个')),
                  state.events.length === 0
                    ? h('div', { className: 'mr-empty-sm' }, '暂无聚合事件。')
                    : h('div', { className: 'mr-list' }, state.events.slice(0, 10).map((event) => h('div', { key: event.id, className: 'mr-row' },
                      h('div', { className: 'mr-row-main' },
                        h('div', { className: 'mr-row-title clamp2', title: event.title }, event.title),
                        h('div', { className: 'mr-row-meta' },
                          h('span', { className: 'mr-status' }, event.count + ' 条相关素材'),
                          h('span', null, relTime(event.lastSeen)),
                        ),
                      ),
                    ))),
              )
              : null,
          ),
        )
      }

      /* ---------- 视图：我的文章（列表 + 单篇工作区） ---------- */

      const renderArticles = () => {
        const drafts = state.drafts || []
        const active = drafts.filter((draft) => draft.status !== 'published')
        const published = drafts.filter((draft) => draft.status === 'published')
        const shown = articleFilter === 'active' ? active : articleFilter === 'published' ? published : drafts
        return h('div', null,
          pageHead('我的文章', '每篇文章一个阶段、一个下一步；资料、检查、确认都在文章里完成。'),
          h('div', { className: 'mr-filters' },
            h('div', { className: 'mr-chips' },
              h('button', { type: 'button', className: 'mr-chip', 'data-on': String(articleFilter === 'active'), onClick: () => setArticleFilter('active') }, '进行中 ' + active.length),
              h('button', { type: 'button', className: 'mr-chip', 'data-on': String(articleFilter === 'all'), onClick: () => setArticleFilter('all') }, '全部 ' + drafts.length),
              h('button', { type: 'button', className: 'mr-chip', 'data-on': String(articleFilter === 'published'), onClick: () => setArticleFilter('published') }, '已发布 ' + published.length),
            ),
            h('span', { className: 'mr-grow' }),
            h('button', { className: 'mr-btn', type: 'button', onClick: () => goto('discover'), disabled: Boolean(busy) }, '去发现找素材'),
          ),
          shown.length === 0
            ? h('div', { className: 'mr-empty' },
              h('b', null, articleFilter === 'published' ? '还没有已发布文章' : '还没有文章'),
              h('span', null, '去「发现」挑一条素材，点「写这篇」开始。'),
            )
            : h('div', { className: 'mr-list' }, shown.map((draft) => {
              const stage = stageOf(draft)
              const checks = checksOf(draft)
              const bad = checks.filter((check) => !check.ok).length
              return h('div', { key: draft.id, className: 'mr-row' },
                h('div', { className: 'mr-row-main' },
                  h('button', {
                    className: 'mr-row-title clamp2', type: 'button', title: draft.title,
                    style: { background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', width: '100%' },
                    onClick: () => openArticle(draft),
                  }, draft.title),
                  h('div', { className: 'mr-row-meta' },
                    h('span', { className: 'mr-status', 'data-s': stage.tone }, stage.label),
                    h('span', null, '下一步：' + stage.next),
                    h('span', null, fmtTime(draft.updatedAt || draft.createdAt)),
                    bad ? h('span', { className: 'mr-status', 'data-s': 'review' }, bad + ' 项待处理') : null,
                  ),
                ),
                h('div', { style: { flex: 'none' } },
                  h('button', { className: 'mr-btn primary', type: 'button', onClick: () => openArticle(draft) }, '打开')),
              )
            })),
        )
      }

      const renderArticleWorkspace = (draft) => {
        const stage = stageOf(draft)
        const checks = checksOf(draft)
        const bad = checks.filter((check) => !check.ok)
        const good = checks.filter((check) => check.ok)
        const html = renderArticle(markdown, { theme, author }).html
        const topicReview = topicReviewOf(draft)
        const topic = state.topics.find((row) => row.id === draft.topicId) || null
        const reports = (state.research || []).filter((row) => row.topicId === draft.topicId)
        const toggle = (name) => setArtPanel(artPanel === name ? '' : name)
        const dirtyNow = isDirty()

        const nextStep = () => {
          if (stage.key === 'drafting' || stage.key === 'rejected') {
            return h('button', {
              className: 'mr-btn primary', type: 'button', disabled: Boolean(busy),
              onClick: () => submitTopicConfirm(draft),
            }, stage.key === 'rejected' ? '重新提交人工确认' : '提交人工确认')
          }
          if (stage.key === 'confirm') {
            return h('span', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
              h('button', { className: 'mr-btn primary', type: 'button', disabled: Boolean(busy), onClick: () => decideTopicInline(draft, 'approved') }, '通过'),
              h('button', { className: 'mr-btn danger', type: 'button', disabled: Boolean(busy), onClick: () => decideTopicInline(draft, 'rejected') }, '退回'),
            )
          }
          if (stage.key === 'ready') {
            return h('button', {
              className: 'mr-btn primary', type: 'button', disabled: Boolean(busy),
              onClick: () => setDraftStatus(draft.id, 'published'),
            }, '标记已发布')
          }
          if (stage.key === 'conflict') {
            return h('button', { className: 'mr-btn', type: 'button', onClick: () => setArtPanel('confirm') }, '查看确认记录')
          }
          return h('button', { className: 'mr-btn', type: 'button', onClick: () => goto('settings') }, '回填运营数据')
        }

        return h('div', null,
          h('button', { className: 'mr-btn mini ghost', type: 'button', style: { marginBottom: 8 }, onClick: () => guardLeave(() => { setDraftId(''); savedRef.current = ''; setSaveState('saved') }) }, '← 所有文章'),
          h('div', { className: 'mr-pagehead' },
            h('div', { className: 'mr-pagehead-main' },
              h('h2', { style: { fontSize: 'var(--mr-fs-sec)', lineHeight: 1.5, overflowWrap: 'break-word' } }, draftTitle || draft.title),
              h('p', null,
                h('span', { className: 'mr-status', 'data-s': stage.tone }, stage.label),
                ' · 下一步：' + stage.next),
            ),
            h('div', { className: 'mr-page-actions' },
              dirtyNow ? h('button', { className: 'mr-btn', type: 'button', onClick: saveDraft, disabled: Boolean(busy) }, saveState === 'saving' ? '保存中…' : '保存修改') : null,
              nextStep(),
            ),
          ),
          h('div', { className: 'mr-filters' },
            h('span', { className: 'mr-savebar', 'data-state': saveState, 'aria-live': 'polite' },
              { saved: '已保存', dirty: '有未保存修改', saving: '保存中…', error: '保存失败' }[saveState] || ''),
            h('span', { className: 'mr-grow' }),
            h('button', { className: 'mr-btn mini', type: 'button', onClick: copyArticle }, '复制到公众号'),
            h('button', { className: 'mr-btn mini', type: 'button', onClick: downloadArticle }, '下载 HTML'),
          ),
          h('div', { className: 'mr-chips', style: { marginBottom: 'var(--mr-s3)' } },
            h('button', { type: 'button', className: 'mr-chip', 'data-on': String(artPanel === 'research'), 'aria-expanded': String(artPanel === 'research'), onClick: () => toggle('research') }, '资料 ' + reports.length),
            h('button', { type: 'button', className: 'mr-chip', 'data-on': String(artPanel === 'format'), 'aria-expanded': String(artPanel === 'format'), onClick: () => toggle('format') }, '排版'),
            h('button', { type: 'button', className: 'mr-chip', 'data-on': String(artPanel === 'settings'), 'aria-expanded': String(artPanel === 'settings'), onClick: () => toggle('settings') }, '文章设置'),
            h('button', { type: 'button', className: 'mr-chip', 'data-on': String(artPanel === 'history'), 'aria-expanded': String(artPanel === 'history'), onClick: () => toggle('history') }, '历史记录'),
          ),
          artPanel === 'research'
            ? h('div', { className: 'mr-card' },
              h('div', { className: 'mr-h' },
                h('h4', { style: { margin: 0 } }, '资料准备'),
                h('span', { className: 'mr-note' }, reports.length + ' 份'),
                h('span', { className: 'mr-spacer' }),
                topic ? h('button', { className: 'mr-btn mini', type: 'button', disabled: Boolean(busy), onClick: () => openResearch(topic) }, '抓取 / 更新资料') : null,
              ),
              reports.length === 0
                ? h('div', { className: 'mr-empty-sm' }, '还没有资料包。点「抓取 / 更新资料」会抓原文并抽取结论、数据与局限。')
                : h('div', { className: 'mr-list' }, reports.map((report) => h('button', {
                  key: report.id, type: 'button', className: 'mr-row',
                  style: { textAlign: 'left', width: '100%', cursor: 'pointer' },
                  onClick: () => viewReport(report),
                },
                  h('div', { className: 'mr-row-main' },
                    h('div', { className: 'mr-row-title clamp2', title: report.titleCn || report.title }, report.titleCn || report.title),
                    h('div', { className: 'mr-row-meta' },
                      h('span', null, report.source || '—'),
                      h('span', null, report.peerReviewed ? '同行评审（来源标记）' : '未确认同行评审'),
                      h('span', null, fmtTime(report.createdAt)),
                    ),
                  ),
                  h('span', { className: 'mr-link' }, '查看'),
                ))),
              reportDetail && reportDetail.topicId === draft.topicId
                ? h('div', { style: { marginTop: 'var(--mr-s3)' } },
                  h('div', { className: 'mr-kv' }, h('span', null, '覆盖范围'), h('span', { style: { textAlign: 'right', overflowWrap: 'break-word' } }, reportDetail.coverageNote || '未记录抓取范围，引用前请核对原文。')),
                  reportDetail.abstractCn ? h('p', { style: { fontSize: 13, lineHeight: 1.75 } }, reportDetail.abstractCn.slice(0, 600)) : null,
                  h('div', { className: 'mr-note' }, '结论 ' + ((reportDetail.findings || []).length) + ' 条 · 数据 ' + ((reportDetail.dataPoints || []).length) + ' 处 · 局限 ' + ((reportDetail.limitations || []).length) + ' 条（完整内容见「查看」）'),
                )
                : null,
            )
            : null,
          artPanel === 'format'
            ? h('div', { className: 'mr-card' },
              h('h4', null, '排版与署名'),
              h('div', { className: 'mr-form' },
                h('div', { className: 'mr-field' }, h('label', { htmlFor: 'art-theme' }, '排版主题'),
                  h('select', { id: 'art-theme', className: 'mr-select', value: theme, onChange: (event) => setTheme(event.target.value) },
                    THEMES.map((row) => h('option', { key: row.id, value: row.id }, row.name)))),
                h('div', { className: 'mr-field' }, h('label', { htmlFor: 'art-author' }, '署名'),
                  h('input', { id: 'art-author', className: 'mr-input', value: author, placeholder: '可空', onChange: (event) => setAuthor(event.target.value) })),
              ),
              h('div', { className: 'mr-note', style: { marginTop: 8 } }, '主题与署名会被记住；切换只影响预览与导出，不重新生成正文。'),
            )
            : null,
          artPanel === 'settings'
            ? h('div', { className: 'mr-card' },
              h('h4', null, '文章设置'),
              h('div', { className: 'mr-kv' }, h('span', null, '选题'), h('span', { style: { textAlign: 'right', overflowWrap: 'break-word' } }, topic ? (topic.titleCn || topic.title) : '—')),
              h('div', { className: 'mr-kv' }, h('span', null, '栏目'), h('span', null, (state.columns.find((row) => row.id === draft.column) || {}).name || draft.column)),
              h('div', { className: 'mr-note', style: { marginTop: 8 } }, '选题与栏目在创建文章时确定，之后不再占用编辑器顶部。'),
              h('div', { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
                h('button', {
                  className: 'mr-btn mini', type: 'button',
                  onClick: () => {
                    const owner = state.topics.find((row) => row.id === draft.topicId)
                    const item = owner ? state.items.find((row) => row.id === owner.itemId) : null
                    if (!item) {
                      flash('找不到这条素材，无法重新委托')
                      return
                    }
                    const ok = typeof window === 'undefined' || typeof window.confirm !== 'function'
                      ? true
                      : window.confirm('会让子 Agent 另写一版并保存为新草稿，当前正文不会被覆盖。继续？')
                    if (ok) startArticle(item, draft.column)
                  },
                }, '交给 Agent 另写一版')),
            )
            : null,
          artPanel === 'history'
            ? h('div', { className: 'mr-card' },
              h('h4', null, '历史与审批记录'),
              h('div', { className: 'mr-kv' }, h('span', null, '创建'), h('span', null, fmtTime(draft.createdAt))),
              h('div', { className: 'mr-kv' }, h('span', null, '最近修改'), h('span', null, fmtTime(draft.updatedAt))),
              (state.reviews || []).filter((row) => (row.kind === 'topic' && row.refId === draft.topicId) || (row.kind === 'draft' && row.refId === draft.id)).slice(0, 12).map((row) => h('div', { key: row.id, className: 'mr-kv' },
                h('span', null, (row.kind === 'topic' ? '选题确认' : '稿件确认') + ' · ' + (row.status === 'pending' ? '待处理' : row.status === 'approved' ? '已通过' : '已退回')),
                h('span', null, fmtTime(row.decidedAt || row.createdAt)),
              )),
            )
            : null,
          h('div', { className: 'mr-split', 'data-pane': writePane },
            h('div', { className: 'mr-editor' },
              h('div', { className: 'mr-toolbar' },
                h('b', { style: { fontSize: 12.5, minWidth: 0, overflowWrap: 'break-word' } }, draftTitle || '未命名'),
                h('span', { className: 'mr-spacer' }),
                h('div', { className: 'mr-tabs mr-write-tabs', role: 'tablist', 'aria-label': '编辑 / 预览' },
                  h('button', { type: 'button', role: 'tab', 'aria-selected': String(writePane === 'edit'), 'data-on': String(writePane === 'edit'), onClick: () => setWritePane('edit') }, '编辑'),
                  h('button', { type: 'button', role: 'tab', 'aria-selected': String(writePane === 'preview'), 'data-on': String(writePane === 'preview'), onClick: () => setWritePane('preview') }, '预览'),
                ),
                h('button', { className: 'mr-btn mini', type: 'button', onClick: checkAiTells, disabled: Boolean(busy) }, '表达检查'),
              ),
              h('textarea', {
                value: markdown, spellCheck: false, 'aria-label': '文章正文 Markdown',
                onChange: (event) => setMarkdown(event.target.value),
              }),
            ),
            h('div', { className: 'mr-preview' },
              h('div', { className: 'mr-toolbar' },
                h('span', { className: 'mr-note' }, '预览 · ' + (THEMES.find((row) => row.id === theme) || {}).name),
                h('span', { style: { flex: 1 } }),
                h('span', { className: 'mr-status', 'data-s': validate(html).errors.length ? 'review' : 'published' }, validate(html).errors.length ? '平台校验未通过' : '平台校验通过'),
              ),
              h('div', { className: 'mr-preview-body' },
                h('div', { className: 'mr-paper', dangerouslySetInnerHTML: { __html: html } }),
              ),
            ),
          ),
          h('div', { className: 'mr-card' },
            h('div', { className: 'mr-h' },
              h('h4', { style: { margin: 0 } }, '检查'),
              bad.length
                ? h('span', { className: 'mr-status', 'data-s': 'review' }, bad.length + ' 项待处理')
                : h('span', { className: 'mr-status', 'data-s': 'published' }, '全部通过'),
            ),
            bad.length === 0
              ? h('div', { className: 'mr-empty-sm' }, '自动检查项全部通过。它不能核实事实，发布前仍请核对原文。')
              : h('div', null, bad.map((check) => h('div', { key: check.label, className: 'mr-check' },
                h('i', { 'data-bad': 'true' }, '!'),
                h('b', { style: { width: 76, fontWeight: 600, flex: 'none' } }, check.label),
                h('span', { style: { color: 'var(--mr-warn)' } }, check.detail),
              ))),
            good.length
              ? h('div', { style: { marginTop: 8 } },
                h('button', { className: 'mr-btn mini ghost', type: 'button', 'aria-expanded': String(!showChecks), onClick: () => setShowChecks(!showChecks) },
                  showChecks ? '收起已通过 ' + good.length + ' 项' : '展开已通过 ' + good.length + ' 项'),
                showChecks ? null : good.map((check) => h('div', { key: check.label, className: 'mr-check' },
                  h('i', null, '✓'),
                  h('b', { style: { width: 76, fontWeight: 600, flex: 'none' } }, check.label),
                  h('span', { style: { color: 'var(--mr-text-3)' } }, check.detail),
                )))
              : null,
          ),
          h('div', { className: 'mr-card' },
            h('div', { className: 'mr-h' },
              h('h4', { style: { margin: 0 } }, '人工确认'),
              h('span', { className: 'mr-status', 'data-s': stage.tone }, stage.label),
            ),
            topicReview
              ? h('div', null,
                h('div', { className: 'mr-kv' }, h('span', null, '确认对象'), h('span', null, '选题')),
                h('div', { className: 'mr-kv' }, h('span', null, '状态'), h('span', null, topicReview.status === 'pending' ? '等待处理' : topicReview.status === 'approved' ? '已通过' : '已退回')),
                h('div', { className: 'mr-kv' }, h('span', null, '处理人'), h('span', null, topicReview.status === 'pending' ? '—' : (topicReview.decidedBy || '—'))),
                h('div', { className: 'mr-kv' }, h('span', null, '时间'), h('span', null, fmtTime(topicReview.decidedAt || topicReview.createdAt))),
                topicReview.decisionNote ? h('div', { className: 'mr-note', style: { marginTop: 6 } }, '意见：' + topicReview.decisionNote) : null,
              )
              : h('div', { className: 'mr-empty-sm' }, '还没有提交人工确认。'),
            h('div', { className: 'mr-note', style: { marginTop: 8 } }, '决定权在人：Agent 只能提交，通过 / 退回只在这里点。发布条件不变——需要该选题有人工通过记录。'),
            h('div', { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
              topicReview && topicReview.status === 'pending'
                ? h('span', { style: { display: 'flex', gap: 8 } },
                  h('button', { className: 'mr-btn primary', type: 'button', disabled: Boolean(busy), onClick: () => decideTopicInline(draft, 'approved') }, '通过'),
                  h('button', { className: 'mr-btn danger', type: 'button', disabled: Boolean(busy), onClick: () => decideTopicInline(draft, 'rejected') }, '退回'),
                )
                : (!topicReview || topicReview.status === 'rejected')
                  ? h('button', { className: 'mr-btn', type: 'button', disabled: Boolean(busy), onClick: () => submitTopicConfirm(draft) }, '提交人工确认')
                  : h('span', { className: 'mr-note' }, '已通过，可以标记发布。'),
            ),
          ),
        )
      }

      /* ---------- 视图：设置（信源 / 评分 / 采集记录 / 运营数据） ---------- */

      const renderSettings = () => {
        const weights = draftWeights || state.weights
        const funnel = state.funnel
        const published = state.drafts.filter((draft) => draft.status === 'published')
        const metricOf = (draft) => (state.metrics || []).find((row) => row.draftId === draft.id) || null
        const filled = published.filter((draft) => metricOf(draft))
        const sumOf = (field) => filled.reduce((sum, draft) => sum + ((metricOf(draft)[field] || 0)), 0)
        const statusLabel = { ok: '成功', empty: '无新增', error: '失败', idle: '未采集' }
        const statusKey = { ok: 'published', empty: 'idle', error: 'error', idle: 'idle' }
        const query = srcQuery.trim().toLowerCase()
        const history = (state.history || []).slice(0, 20)
        const fieldInput = (draft, field, label) => {
          const key = draft.id + ':' + field
          const metric = metricOf(draft)
          const raw = Object.prototype.hasOwnProperty.call(metricEdit, key)
            ? metricEdit[key]
            : (metric && metric[field] !== undefined && metric[field] !== null ? String(metric[field]) : '')
          return h('div', { className: 'mr-field' },
            h('label', { htmlFor: 'metric-' + key }, label),
            h('input', {
              id: 'metric-' + key, className: 'mr-input', type: 'number', min: 0, placeholder: '未回填',
              value: raw,
              onChange: (event) => setMetricEdit(Object.assign({}, metricEdit, { [key]: event.target.value })),
              onBlur: () => {
                const next = Object.assign({}, metricEdit)
                delete next[key]
                setMetricEdit(next)
                saveMetrics(draft, { [field]: Number(raw || 0) })
              },
            }),
          )
        }

        return h('div', null,
          pageHead('设置', '日常不需要进这里；只在需要时调整信源、评分与查看采集记录。'),

          h('div', { className: 'mr-card' },
            h('div', { className: 'mr-h' },
              h('h4', { style: { margin: 0 } }, '信源'),
              h('span', { className: 'mr-note' }, '启用 ' + stats.sources + '/' + stats.sourcesTotal + ' · 上次采集 ' + (stats.lastCollect ? relTime(stats.lastCollect) : '从未')),
              h('span', { className: 'mr-spacer' }),
              h('button', {
                className: 'mr-btn mini', type: 'button',
                onClick: () => setSourceForm(Object.assign({}, sourceForm, { open: !sourceForm.open })),
              }, sourceForm.open ? '收起表单' : '+ 添加信源'),
            ),
            sourceForm.open
              ? h('div', { style: { marginBottom: 'var(--mr-s3)' } },
                h('div', { className: 'mr-form' },
                  h('div', { className: 'mr-field' }, h('label', { htmlFor: 'src-name' }, '名称'),
                    h('input', { id: 'src-name', className: 'mr-input', placeholder: '例如 Nature Medicine', value: sourceForm.name, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { name: event.target.value })) })),
                  h('div', { className: 'mr-field' }, h('label', { htmlFor: 'src-url' }, 'RSS / API 地址'),
                    h('input', { id: 'src-url', className: 'mr-input', placeholder: 'https://…', value: sourceForm.url, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { url: event.target.value })) })),
                  h('div', { className: 'mr-field' }, h('label', { htmlFor: 'src-kind' }, '类型'),
                    h('select', { id: 'src-kind', className: 'mr-select', value: sourceForm.kind, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { kind: event.target.value })) },
                      ['rss', 'atom', 'pubmed', 'europepmc', 'biorxiv', 'arxiv', 'hackernews', 'github', 'web', 'clinicaltrials', 'openfda'].map((kind) => h('option', { key: kind, value: kind }, kind)))),
                  h('div', { className: 'mr-field' }, h('label', { htmlFor: 'src-cat' }, '栏目'),
                    h('select', { id: 'src-cat', className: 'mr-select', value: sourceForm.category, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { category: event.target.value })) },
                      categories.map((row) => h('option', { key: row.id, value: row.id }, row.name)))),
                  h('div', { className: 'mr-field' }, h('label', { htmlFor: 'src-query' }, '查询词（论文类信源用）'),
                    h('input', { id: 'src-query', className: 'mr-input', placeholder: '可空', value: sourceForm.query, onChange: (event) => setSourceForm(Object.assign({}, sourceForm, { query: event.target.value })) })),
                ),
                h('div', { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
                  h('button', { className: 'mr-btn primary', type: 'button', onClick: addSource, disabled: Boolean(busy) }, '添加并启用'),
                  h('button', { className: 'mr-btn ghost', type: 'button', onClick: () => setSourceForm(Object.assign({}, sourceForm, { open: false })) }, '取消'),
                ),
              )
              : null,
            h('div', { className: 'mr-filters' },
              h('div', { className: 'mr-chips' },
                [['all', '全部'], ['ok', '成功'], ['empty', '无新增'], ['error', '失败'], ['idle', '未采集']].map(([id, label]) =>
                  h('button', { key: id, type: 'button', className: 'mr-chip', 'data-on': String(srcStatus === id), onClick: () => setSrcStatus(id) }, label))),
              h('span', { className: 'mr-grow' }),
              h('input', {
                className: 'mr-input', placeholder: '搜索名称 / 地址', value: srcQuery,
                style: { width: 180, maxWidth: '100%' }, 'aria-label': '搜索信源',
                onChange: (event) => setSrcQuery(event.target.value),
              }),
            ),
            categories.map((category) => {
              const all = state.sources.filter((source) => source.category === category.id)
              const rows = all.filter((source) => {
                const status = source.lastStatus || 'idle'
                if (srcStatus !== 'all' && status !== srcStatus) return false
                if (!query) return true
                return (String(source.name || '') + ' ' + String(source.url || '') + ' ' + String(source.kind || '')).toLowerCase().includes(query)
              })
              if (!all.length || !rows.length) return null
              const collapsed = Boolean(collapsedCats[category.id])
              return h('div', { key: category.id, className: 'mr-group', style: { marginBottom: 8 } },
                h('button', {
                  className: 'mr-group-head', type: 'button', 'aria-expanded': String(!collapsed),
                  onClick: () => setCollapsedCats(Object.assign({}, collapsedCats, { [category.id]: !collapsed })),
                },
                  h('span', { style: { width: 8, height: 8, borderRadius: 2, background: category.color, flex: 'none' } }),
                  h('span', null, category.name),
                  h('span', { className: 'mr-note' }, rows.filter((source) => source.enabled).length + '/' + all.length + ' 启用'),
                  h('span', { className: 'mr-spacer' }),
                  h('span', { className: 'mr-note' }, collapsed ? '展开' : '收起'),
                ),
                collapsed ? null : rows.map((source) => {
                  const status = source.lastStatus || 'idle'
                  const testing = busySource === source.id
                  return h('div', { key: source.id, className: 'mr-srcrow', 'data-off': String(!source.enabled) },
                    h('input', { type: 'checkbox', checked: Boolean(source.enabled), 'aria-label': '启用 ' + source.name, onChange: () => toggleSource(source) }),
                    h('div', { style: { minWidth: 0 } },
                      h('div', { className: 'mr-srcname' }, source.name),
                      h('div', { className: 'mr-srcmeta' },
                        h('span', { className: 'mr-tag' }, source.kind),
                        h('span', { className: 'mr-status', 'data-s': statusKey[status] || 'idle' },
                          status === 'ok' ? '成功 +' + source.lastCount : statusLabel[status] || status),
                        h('span', null, source.lastRun ? relTime(source.lastRun) : '从未采集'),
                        source.lastError ? h('span', { title: source.lastError, style: { color: 'var(--mr-danger)', overflowWrap: 'break-word' } }, source.lastError.slice(0, 60)) : null,
                      ),
                    ),
                    h('div', { style: { display: 'flex', gap: 6, flex: 'none', alignItems: 'center' } },
                      h('button', {
                        className: 'mr-btn mini', type: 'button', disabled: testing || Boolean(busy), 'data-loading': String(testing),
                        onClick: async () => { setBusySource(source.id); try { await testSource(source) } finally { setBusySource('') } },
                      }, testing ? '测试中…' : '测试'),
                      h('button', {
                        className: 'mr-btn mini ghost', type: 'button', 'aria-label': '删除 ' + source.name,
                        onClick: () => {
                          const ok = typeof window === 'undefined' || typeof window.confirm !== 'function' ? true : window.confirm('删除信源「' + source.name + '」？已采集的历史素材不受影响。')
                          if (ok) deleteSource(source)
                        },
                      }, '删除'),
                    ),
                  )
                }),
              )
            }),
            h('div', { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
              h('button', {
                className: 'mr-btn', type: 'button',
                title: '重置为内置信源列表（会移除手动添加的信源）',
                onClick: () => {
                  const ok = typeof window === 'undefined' || typeof window.confirm !== 'function' ? true : window.confirm('「恢复内置信源」会把信源列表重置为内置列表，你手动添加的信源会被移除。继续？')
                  if (ok) resetSources()
                },
              }, '恢复内置信源'),
            ),
          ),

          h('div', { className: 'mr-card' },
            h('div', { className: 'mr-h' },
              h('h4', { style: { margin: 0 } }, '评分配置'),
              h('span', { className: 'mr-note' }, '确定性启发式，改完立即重算'),
            ),
            h('div', { className: 'mr-weights' },
              Object.entries(weights).map(([key, value]) => h('div', { key, className: 'mr-weight' },
                h('label', null, { reach: '传播潜力', innovation: '创新程度', credibility: '信息可信度', freshness: '时效性', fit: '账号契合', differentiation: '内容差异' }[key] || key),
                h('input', {
                  type: 'range', min: 0, max: 40, value, 'aria-label': key,
                  onChange: (event) => setDraftWeights(Object.assign({}, weights, { [key]: Number(event.target.value) })),
                }),
                h('b', null, value),
              )),
            ),
            h('div', { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' } },
              h('button', { className: 'mr-btn mini primary', type: 'button', onClick: applyWeights, disabled: Boolean(busy), 'data-loading': String(busy === '重新评分') }, '应用并重新评分'),
              h('span', { className: 'mr-note' }, '不影响已通过的人工审查。'),
            ),
            h('div', { className: 'mr-funnel', style: { marginTop: 'var(--mr-s3)' } },
              h('div', { className: 'mr-step' }, h('b', null, funnel.raw), h('span', null, '全网素材')),
              h('div', { className: 'mr-step' }, h('b', null, funnel.deduped), h('span', null, '去重后')),
              h('div', { className: 'mr-step' }, h('b', null, funnel.filtered), h('span', null, '评分 ≥60')),
              h('div', { className: 'mr-step' }, h('b', null, funnel.scored), h('span', null, '评分 ≥75')),
              h('div', { className: 'mr-step' }, h('b', null, funnel.researchCandidates), h('span', null, '调研候选 ≥80')),
              h('div', { className: 'mr-step' }, h('b', null, funnel.selected), h('span', null, '已选题（选题级）')),
            ),
            h('div', { className: 'mr-note', style: { marginTop: 6 } }, '口径：前五项按素材综合分阈值统计；「已选题」是选题级计数。'),
          ),

          h('div', { className: 'mr-card' },
            h('div', { className: 'mr-h' },
              h('h4', { style: { margin: 0 } }, '采集记录'),
              h('span', { className: 'mr-note' }, state.history.length + ' 轮'),
            ),
            history.length === 0
              ? h('div', { className: 'mr-empty-sm' }, '还没有采集记录。')
              : h('table', { className: 'mr-table' },
                h('thead', null, h('tr', null, h('th', null, '时间'), h('th', null, '新增'), h('th', null, '信源'), h('th', null, '失败'))),
                h('tbody', null, history.map((row, index) => h('tr', { key: index },
                  h('td', null, fmtTime(row.at)),
                  h('td', null, '+' + row.added),
                  h('td', null, row.sources),
                  h('td', null, row.errors ? h('span', { className: 'mr-status', 'data-s': 'error' }, row.errors + ' 个失败') : '0'),
                ))),
              ),
          ),

          h('div', { className: 'mr-card' },
            h('div', { className: 'mr-h' },
              h('h4', { style: { margin: 0 } }, '运营数据'),
              h('span', { className: 'mr-note' }, '次级入口'),
              h('span', { className: 'mr-spacer' }),
              h('button', {
                className: 'mr-btn mini', type: 'button', 'aria-expanded': String(artPanel === 'analytics'),
                onClick: () => setArtPanel(artPanel === 'analytics' ? '' : 'analytics'),
              }, artPanel === 'analytics' ? '收起' : '展开'),
            ),
            artPanel === 'analytics'
              ? h('div', null,
                h('div', { className: 'mr-funnel' },
                  h('div', { className: 'mr-step' }, h('b', null, published.length), h('span', null, '已发布')),
                  h('div', { className: 'mr-step' }, h('b', null, filled.length), h('span', null, '已回填')),
                  h('div', { className: 'mr-step' }, h('b', null, filled.length ? sumOf('reads') : '未回填'), h('span', null, '总阅读')),
                  h('div', { className: 'mr-step' }, h('b', null, filled.length ? sumOf('likes') : '未回填'), h('span', null, '总点赞')),
                ),
                published.length === 0
                  ? h('div', { className: 'mr-empty-sm' }, '还没有已发布文章。标记已发布后在这里回填数据。')
                  : h('div', { className: 'mr-list', style: { marginTop: 'var(--mr-s3)' } }, published.map((draft) => {
                    const metric = metricOf(draft)
                    return h('div', { key: draft.id, className: 'mr-row' },
                      h('div', { className: 'mr-row-main' },
                        h('div', { className: 'mr-row-title clamp2', title: draft.title }, draft.title),
                        h('div', { className: 'mr-row-meta' },
                          h('span', { className: 'mr-status', 'data-s': metric ? 'published' : 'idle' }, metric ? '已回填' : '未回填'),
                          h('span', null, fmtTime(draft.updatedAt || draft.createdAt)),
                        ),
                      ),
                      h('div', { className: 'mr-row-main', style: { maxWidth: 300 } },
                        h('div', { className: 'mr-grid2' },
                          fieldInput(draft, 'reads', '阅读'),
                          fieldInput(draft, 'likes', '点赞'),
                          fieldInput(draft, 'shares', '分享'),
                          fieldInput(draft, 'saves', '收藏'),
                        ),
                      ),
                    )
                  })),
              )
              : null,
          ),
        )
      }

      const views = {
        discover: renderDiscover,
        articles: () => (draftId && articleOf(draftId) ? renderArticleWorkspace(articleOf(draftId)) : renderArticles()),
        settings: renderSettings,
      }

      return h('div', { className: 'mr-root' },
        h(StyleTag),
        h('aside', { className: 'mr-rail' },
          h('div', { className: 'mr-logo', title: 'MedTech Radar' }, h(MarkIcon, { size: 20, color: '#059669' })),
          h('nav', { className: 'mr-nav', 'aria-label': '工作台导航' },
            navItems.map(([id, label, badge]) => h('button', {
              key: id, type: 'button', className: 'mr-navbtn',
              'data-on': String(view === id),
              'aria-current': view === id ? 'page' : undefined,
              title: label,
              onClick: () => goto(id),
            },
              h('span', { className: 'mr-navicon' }, h(NavIcon, { name: id })),
              h('span', { className: 'mr-navlabel' }, label),
              badge ? h('span', { className: 'mr-badge' }, badge > 99 ? '99+' : badge) : null,
            )),
          ),
          h('div', { className: 'mr-rail-foot' }, '本地数据'),
        ),
        h('div', { className: 'mr-main' },
          h('header', { className: 'mr-top' },
            h('div', { className: 'mr-brand' },
              h('b', null, 'MedTech Radar'),
              h('span', null, '医疗 · AI · 科技资讯工作台'),
            ),
            h('div', { className: 'mr-spacer' }),
            busy ? h('span', { className: 'mr-busy' }, h('span', { className: 'mr-dot' }), busy + '…') : null,
            h('button', { className: 'mr-btn', type: 'button', onClick: load, disabled: Boolean(busy) }, '刷新'),
          ),
          error
            ? h('div', { style: { padding: 'var(--mr-s3) var(--mr-s4) 0' } },
              h('div', { className: 'mr-error', style: { margin: 0, alignItems: 'center' } },
                h('span', { style: { flex: 1, minWidth: 0 } }, error),
                commissionText
                  ? h('button', { className: 'mr-btn mini', type: 'button', onClick: copyCommission }, '复制写作委托')
                  : null,
              ))
            : null,
          commission
            ? h('div', { style: { padding: 'var(--mr-s3) var(--mr-s4) 0' } },
              h('div', { className: 'mr-card', style: { margin: 0, padding: '10px 12px' } },
                h('div', { className: 'mr-h', style: { margin: 0 } },
                  h('h4', { style: { margin: 0 } },
                    commission.status === 'running' ? '子 Agent 正在写…' : commission.status === 'done' ? '子 Agent 已写完' : '子 Agent 出错'),
                  h('span', { className: 'mr-note' }, commission.status === 'running' ? '完成后会自动打开草稿，可以先去做别的' : ''),
                  h('span', { className: 'mr-spacer' }),
                  commission.status === 'failed'
                    ? h('button', { className: 'mr-btn mini', type: 'button', onClick: copyCommission }, '复制写作委托')
                    : null,
                  commission.status !== 'running'
                    ? h('button', { className: 'mr-btn mini', type: 'button', onClick: () => setCommission(null) }, '关闭')
                    : null,
                ),
                commission.status === 'failed'
                  ? h('div', { className: 'mr-note', style: { color: 'var(--mr-danger)', marginTop: 4 } }, commission.error || '子 Agent 没有正常结束。')
                  : null,
                commission.status === 'done' && commission.note
                  ? h('div', { className: 'mr-note', style: { marginTop: 4 } }, commission.note)
                  : null,
                commission.status === 'done' && !commission.draftId
                  ? h('div', { className: 'mr-note', style: { color: 'var(--mr-warn)', marginTop: 4 } }, '子 Agent 结束了，但没有保存草稿。')
                  : null,
              ))
            : null,
          h('div', { className: 'mr-view' }, (views[view] || views.discover)()),
        ),
        toast ? h('div', { className: 'mr-toast', role: 'status', 'aria-live': 'polite' }, toast) : null,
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

    /* 面板是 session 作用域的：从 slot props 里尽量取到当前会话 id，交给 Host 派子 Agent */
    const sessionIdOf = (props) => {
      const bag = props || {}
      const candidates = [
        bag.session && bag.session.id,
        bag.sessionId,
        bag.standard && bag.standard.session && bag.standard.session.id,
        bag.standard && bag.standard.sessionId,
        bag.hooks && bag.hooks.tabInfo && bag.hooks.tabInfo.sessionId,
        bag.tabInfo && bag.tabInfo.sessionId,
      ]
      const found = candidates.find((value) => typeof value === 'string' && value.length > 0)
      return found || ''
    }

    function Panel(props) {
      return h(PanelBoundary, null, h(App, { sessionId: sessionIdOf(props) }))
    }

    function PanelIcon(props) {
      const size = (props && props.size) || 20
      return h(MarkIcon, { size: size - 2, color: props && props.active ? '#059669' : 'currentColor' })
    }

    /* ---------- 右侧栏 tab 注册 ---------- */

    /** Tab type id：注册表身份，也是正文/标题槽的 key。 */
    const TAB_TYPE_ID = 'dsh-medtech-radar:panel'
    /** The kind a guide row opens and `openTab` addresses. */
    const TAB_KIND = 'medtech-radar'
    /** 注册结果，供上报/测试观察。 */
    const tabState = { registered: false, error: null }

    /** The tab's chip title in the right sidebar's strip. */
    function MedTechTabTitle() {
      return h('span', { style: { whiteSpace: 'nowrap' } }, PANEL_LABEL)
    }

    /**
     * Register the workbench as a native right-sidebar tab type with a guide row.
     *
     * ORDERING (same as the reference right-sidebar plugins): the native seat
     * declares `sidebar.right.pane.tab` BEFORE it provides `sidebarRightTabs`, so
     * waiting on the SERVICE through `ctx.inject` is what makes the registration
     * land — the body re-runs whenever the service appears or is replaced.
     */
    function registerRightSidebarTab(ctx) {
      return ctx.inject(['sidebarRightTabs'], (scoped) => {
        const tabs = scoped.get('sidebarRightTabs')
        if (tabs === undefined || tabs === null) return undefined

        const disposers = []
        const release = () => {
          for (const dispose of disposers.reverse()) {
            try {
              dispose()
            } catch {
              // Already released.
            }
          }
          tabState.registered = false
        }

        try {
          disposers.push(
            tabs.register({
              id: TAB_TYPE_ID,
              kind: TAB_KIND,
              title: () => PANEL_LABEL,
              guide: [
                {
                  id: TAB_KIND,
                  order: 30,
                  title: () => PANEL_LABEL,
                  description: () => '医疗 · AI · 科技资讯工作台',
                  icon: (iconProps) => h(MarkIcon, { size: (iconProps && iconProps.size) || 16, color: iconProps && iconProps.active ? '#059669' : 'currentColor' }),
                },
              ],
            }),
          )
          disposers.push(
            ctx.slots.inject('sidebar.right.pane.tab', () =>
              ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_TYPE_ID }, Panel)),
          )
          disposers.push(
            ctx.slots.inject('sidebar.right.pane.tab.title', () =>
              ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: TAB_TYPE_ID }, MedTechTabTitle)),
          )
        } catch (error) {
          release()
          tabState.error = String((error && error.message) || error)
          throw error
        }
        tabState.registered = true
        tabState.error = null
        return release
      })
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const seat = registerRightSidebarTab(ctx)
        if (seat && typeof ctx.effect === 'function') {
          ctx.effect(() => () => {
            if (seat && typeof seat.dispose === 'function') seat.dispose()
          }, 'medtech-radar: right sidebar tab type')
        }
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
