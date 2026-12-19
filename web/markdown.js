import MarkdownIt from 'markdown-it'
import katex from 'katex'
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import python from 'highlight.js/lib/languages/python'
import bash from 'highlight.js/lib/languages/bash'
import json from 'highlight.js/lib/languages/json'
import sql from 'highlight.js/lib/languages/sql'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import cpp from 'highlight.js/lib/languages/cpp'

for (const [name, language] of Object.entries({
  javascript,
  typescript,
  python,
  bash,
  json,
  sql,
  xml,
  css,
  cpp,
}))
  hljs.registerLanguage(name, language)
export const md = new MarkdownIt({
  html: false,
  breaks: true,
  linkify: false,
  typographer: false,
  highlight(code, language) {
    if (language && code.length < 32000 && hljs.getLanguage(language))
      return hljs.highlight(code, { language, ignoreIllegals: true }).value
    return ''
  },
})
const escape = md.utils.escapeHtml
md.renderer.rules.image = (tokens, i) => escape(tokens[i].content || '图片')
md.renderer.rules.link_open = (tokens, i) =>
  '<span class="url" title="' + escape(tokens[i].attrGet('href') || '') + '">'
md.renderer.rules.link_close = () => '</span>'
const fence = md.renderer.rules.fence
md.renderer.rules.fence = (tokens, i, ...rest) => {
  const label = tokens[i].info.trim().split(/\s+/)[0]
  if (/^(math|latex|tex)$/i.test(label)) return math(tokens[i].content, true)
  return (
    '<div class="codeBlock">' +
    (label ? '<div class="codeLang">' + escape(label.slice(0, 40)) + '</div>' : '') +
    fence(tokens, i, ...rest) +
    '</div>'
  )
}
function math(text, displayMode) {
  try {
    if (text.length < 6000)
      return katex.renderToString(text, {
        displayMode,
        throwOnError: true,
        trust: false,
        strict: 'ignore',
        maxSize: 20,
        maxExpand: 500,
        output: 'htmlAndMathml',
      })
  } catch {}
  return '<code class="mathFallback">' + escape(text) + '</code>'
}
// Parse before escaping backslashes. Code ticks, fences and escaped dollars keep their literal meaning.
const pairs = [
  ['\\[', '\\]'],
  ['$$', '$$'],
  ['\\(', '\\)'],
  ['$', '$'],
]
md.inline.ruler.before('escape', 'formula', (state, silent) => {
  const { src, pos, posMax } = state
  const pair = pairs.find(([start]) => src.startsWith(start, pos))
  if (!pair) return false
  const [start, end] = pair,
    from = pos + start.length
  if (start === '$' && /\s/.test(src[from])) return false
  let stop = from
  while ((stop = src.indexOf(end, stop)) >= 0 && stop < posMax) {
    if (src[stop - 1] === '\\' && src[stop - 2] !== '\\') {
      stop += end.length
      continue
    }
    if (stop === from || stop - from > 6000) return false
    if (
      start === '$' &&
      (/\s/.test(src[stop - 1]) || /\d/.test(src[stop + 1]) || src.slice(from, stop).includes('\n'))
    )
      return false
    if (!silent) {
      const token = state.push('formula', 'math', 0)
      token.content = src.slice(from, stop)
      token.block = start === '$$' || start === '\\['
    }
    state.pos = stop + end.length
    return true
  }
  return false
})
md.block.ruler.before(
  'fence',
  'formula_block',
  (state, line, max, silent) => {
    const first = state.bMarks[line] + state.tShift[line]
    const row = state.src.slice(first, state.eMarks[line])
    const end = row.startsWith('$$') ? '$$' : row.startsWith('\\[') ? '\\]' : null
    if (!end || state.sCount[line] - state.blkIndent >= 4) return false
    const from = first + 2
    const stop = state.src.indexOf(end, from)
    if (stop < from || stop - from > 6000) return false
    let last = line
    while (last < max && state.eMarks[last] < stop + 2) last++
    if (last >= max || state.src.slice(stop + 2, state.eMarks[last]).trim()) return false
    if (silent) return true
    const t = state.push('formula', 'math', 0)
    t.map = [line, last + 1]
    t.block = true
    t.content = state.src.slice(from, stop)
    state.line = last + 1
    return true
  },
  { alt: ['paragraph', 'blockquote', 'list'] },
)
md.renderer.rules.formula = (tokens, i) => math(tokens[i].content, tokens[i].block)
