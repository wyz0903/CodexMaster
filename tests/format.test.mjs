import test from 'node:test'
import assert from 'node:assert/strict'
import { md } from '../web/markdown.js'
test('TeX inline and display, tables, code and unsafe input', () => {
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
