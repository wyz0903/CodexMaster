import { build } from 'esbuild'
import { Resvg } from '@resvg/resvg-js'
import { mkdirSync, writeFileSync, copyFileSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
const out = process.env.CM_OUT || 'dist'
mkdirSync(out + '/web', { recursive: true })
await build({
  entryPoints: ['server/main.mjs'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: out + '/relay.cjs',
  minify: true,
  legalComments: 'eof',
})
await build({
  entryPoints: ['web/main.jsx'],
  bundle: true,
  format: 'esm',
  splitting: true,
  chunkNames: '[name]',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  target: 'es2020',
  minify: true,
  outdir: out + '/web',
  legalComments: 'eof',
})
for (const file of ['index.html', 'app.webmanifest', 'sw.js', 'theme.js'])
  copyFileSync('web/' + file, out + '/web/' + file)
const mark = readFileSync('web/brand.svg')
function icon(width) {
  return new Resvg(mark, { fitTo: { mode: 'width', value: width } }).render().asPng()
}
writeFileSync(out + '/web/icon.png', icon(512))
writeFileSync(out + '/web/icon192.png', icon(192))
copyFileSync('start.cmd', out + '/Start.cmd')
const math = readFileSync('node_modules/katex/dist/katex.min.css', 'utf8').replace(
  /src:url\(fonts\/(KaTeX_[\w-]+\.woff2)\)[^}]+/g,
  (_, font) =>
    'src:url(data:font/woff2;base64,' +
    readFileSync('node_modules/katex/dist/fonts/' + font).toString('base64') +
    ') format("woff2")',
)
if (math.includes('url(fonts/') || !math.includes('data:font/woff2'))
  throw Error('Missing bundled math fonts')
writeFileSync(out + '/web/math.css', math)

// Bundle the same license notices for the desktop distribution and standalone APK.
copyFileSync('LICENSE', out + '/LICENSE')
let licenses = 'CodexMaster third-party notices\n\n'
for (const [pkg, data] of Object.entries(JSON.parse(readFileSync('package-lock.json')).packages)) {
  if (!pkg || data.dev || !existsSync(pkg)) continue
  const f = readdirSync(pkg).find((x) => /^licen[cs]e(-MIT)?(\.(md|txt))?$/i.test(x))
  licenses +=
    '\n\n' + pkg.replace('node_modules/', '') + ' ' + data.version + ' · ' + data.license + '\n'
  if (!f) throw Error('Missing license for ' + pkg)
  licenses += readFileSync(join(pkg, f), 'utf8')
}
licenses +=
  '\n\nZXing core 3.5.3 · Copyright ZXing authors · Apache License 2.0\nhttps://github.com/zxing/zxing\n'
const apache = readFileSync('node_modules/playwright-core/LICENSE', 'utf8')
if (!apache.includes('Apache License')) throw Error('License required')
writeFileSync(out + '/THIRD-PARTY.txt', licenses + apache)
