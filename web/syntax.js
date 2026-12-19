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
import java from 'highlight.js/lib/languages/java'
import csharp from 'highlight.js/lib/languages/csharp'
import powershell from 'highlight.js/lib/languages/powershell'
import go from 'highlight.js/lib/languages/go'
import rust from 'highlight.js/lib/languages/rust'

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
  java,
  csharp,
  powershell,
  go,
  rust,
}))
  hljs.registerLanguage(name, language)

export default hljs
