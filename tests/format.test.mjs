import test from 'node:test'
import assert from 'node:assert/strict'
import { md, prepare } from '../web/markdown.js'
test('TeX inline and display, tables, code and unsafe input', async () => {
  await prepare([{ role: 'agent', text: '$x$' }])
  for (const body of [
    '\\(\\alpha_i\\)',
    '$x^2$',
    '\\[x^2\\]',
    '$$\n\\frac{1}{2}\n$$',
    '\x60\x60\x60math\nx^2\n\x60\x60\x60',
  ]) {
    assert.match(md.render(body), /class="katex"/)
  }
  for (const raw of [
    '\x60$x$\x60',
    '\x60\x60\x60js\nlet t="$x$"\n\x60\x60\x60',
    '$20 and $40',
    '\\$20',
    '\\(\\unknownmacro{42}\\)',
  ]) {
    assert.doesNotMatch(md.render(raw), /class="katex"/)
  }
  assert.match(md.render('| a | b |\n|---|---|\n|$x$|2|'), /<table>/)
  assert.doesNotMatch(
    md.render(
      '$$\\includegraphics{https://invalid.example}$$\n![](https://invalid.example) <script>hi</script>',
    ),
    /<img|<script|<a /,
  )
})

test('load source highlighting on demand and leave unknown languages as text', async () => {
  const fence = (lang) => '\x60\x60\x60' + lang + '\npublic class Test { int i = 1; }\n\x60\x60\x60'
  await prepare([{ role: 'agent', text: fence('java') }])
  assert.match(md.render(fence('java')), /hljs-keyword/)
  assert.match(md.render(fence('csharp')), /hljs-keyword/)
  assert.doesNotMatch(md.render(fence('unknown')), /hljs-keyword/)
  assert.match(md.render(fence('js')), /class="copyCode"/)
})
