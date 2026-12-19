// Optional LAN integration test. After npm run java, pass one private IP;
// only an isolated fixture is shared on the selected adapter for a few seconds.
import { fixture, id } from '../tests/fixture.mjs'
import { interfaces } from '../server/relay.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { request } from 'node:https'
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
const cp = [
  '.work/jvm',
  '.work/json.jar',
  join(
    process.env.ANDROID_HOME || join(process.env.LOCALAPPDATA, 'Android/Sdk'),
    'platforms/android-36/android.jar',
  ),
].join(';')
execFileSync(
  'javac.exe',
  ['-encoding', 'UTF-8', '-cp', cp, '-d', '.work/jvm', 'tests/RelocationCheck.java'],
  { stdio: 'inherit' },
)
const tmp = createServer()
tmp.listen(0, '127.0.0.1')
await once(tmp, 'listening')
const port = tmp.address().port
await new Promise((ok) => tmp.close(ok))
const actual = interfaces().find((i) => i.ip === process.argv[2])
if (!actual) throw Error('need private test adapter')
let current = { name: actual.name, ip: '127.0.0.1', mask: '255.255.255.255' }
const f = await fixture(undefined, undefined, { networks: () => [current], lanPort: port })
try {
  const { origin: url } = await f.admin('network', { ip: current.ip })
  await f.admin('share', { id, on: true })
  const ca = JSON.parse(readFileSync(join(f.home, 'tls-127.0.0.1.json'))).cert
  function post(action, fields) {
    return new Promise((ok, no) => {
      const r = request(
        url + '/api/' + action,
        { method: 'POST', ca, headers: { 'X-CM': '1', 'Content-Type': 'application/json' } },
        (res) => {
          let data = ''
          res.on('data', (c) => (data += c))
          res.on('end', () => ok(JSON.parse(data)))
        },
      )
      r.on('error', no)
      r.end(JSON.stringify(fields))
    })
  }
  const invite = (await f.admin('invite')).invite
  const { id: checkId } = await post('pair', {
    token: new URL(invite.url).hash.slice(6).split('.')[0],
    label: 'Sandbox',
  })
  await f.admin('decide', { id: checkId, approve: true, write: false })
  const { key, publicPin } = await post('check', { id: checkId })
  current = actual
  await new Promise((ok) => setTimeout(ok, 4850))
  const newUrl = (await f.admin('state')).origin
  if (!newUrl || newUrl === url) throw Error('not rebound')
  const p = spawn('java.exe', ['-cp', cp, 'local.codexmaster.mobile.RelocationCheck'], {
    stdio: ['pipe', 'inherit', 'inherit'],
    windowsHide: true,
  })
  p.stdin.end(JSON.stringify({ key, url, newUrl, publicPin }) + '\n')
  const [code] = await once(p, 'exit')
  if (code !== 0) throw Error('discovery failed')
} finally {
  f.relay.close()
}
