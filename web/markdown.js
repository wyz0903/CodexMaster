import MarkdownIt from 'markdown-it'
let katex, hljs, style
function loadFonts() {
  if (style || typeof document === 'undefined') return style
  return (style = new Promise((resolve) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = '/math.css'
    link.onload = link.onerror = resolve
    document.head.append(link)
  }))
}

export async function prepare(messages) {
  const has = (pattern) => messages.some((m) => m.role === 'agent' && pattern.test(m.text))
  const jobs = []
  if (!katex && has(/\$\$|\$(?=\S)[^$\n]{1,6000}\$|\\[([]|(?:\x60\x60\x60|~~~)\s*(?:math|tex|latex)\b/i))
    jobs.push(
      Promise.all([import('katex'), loadFonts()]).then(([m]) => {
        katex = m.default
      }),
    )
  if (!hljs && has(/(?:\x60\x60\x60|~~~)\s*[\w+-]/))
    jobs.push(
      import('./syntax.js').then((m) => {
        hljs = m.default
      }),
    )
  if (jobs.length) await Promise.allSettled(jobs)
}
export const md = new MarkdownIt({
  html: false,
  breaks: true,
  linkify: false,
  typographer: false,
  highlight(code, language) {
    if (language && code.length < 32000 && hljs?.getLanguage(language))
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
    '<div class="codeLang"><span>' +
    escape(label.slice(0, 40) || '代码') +
    '</span><button class="copyCode" aria-label="复制代码">复制</button></div>' +
    fence(tokens, i, ...rest) +
    '</div>'
  )
}
function math(text, displayMode) {
  try {
    if (katex && text.length < 6000)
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
