import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { fixture, id } from './fixture.mjs'
mkdirSync('.work/jvm', { recursive: true })
const json = '.work/json.jar'
if (!existsSync(json))
  execFileSync('curl.exe', [
    '-fsS',
    'https://repo.maven.apache.org/maven2/org/json/json/20250517/json-20250517.jar',
    '-o',
    json,
  ])
if (
  createHash('sha256').update(readFileSync(json)).digest('hex') !==
  '3ea61b2a06e31edf1c91134fe9106b0ebb16628be169f3db75bc7a2b06b45796'
)
  throw Error('Wrong JSON test library checksum')
const cp = [
  '.work/jvm',
  '.work/zxing.jar',
  json,
  join(
    process.env.ANDROID_HOME || join(process.env.LOCALAPPDATA, 'Android/Sdk'),
    'platforms/android-36/android.jar',
  ),
].join(';')
execFileSync(
  'javac.exe',
  [
    '-encoding',
    'UTF-8',
    '-cp',
    cp,
    '-d',
    '.work/jvm',
    'android/src/Transport.java',
    'tests/TransportCheck.java',
  ],
  { stdio: 'inherit' },
)
const f = await fixture()
let check
try {
  await f.admin('share', { id, on: true })
  await f.admin('network', { ip: '127.0.0.1' })
  const grant = await f.admin('invite')
  const qr = join(f.home, 'sample.png')
  writeFileSync(qr, Buffer.from(grant.invite.image.split(',')[1], 'base64'))
  let busy = false
  check = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      const wait = (await f.admin('state')).pending[0]
      if (wait) await f.admin('decide', { id: wait.id, approve: true, write: true })
    } finally {
      busy = false
    }
  }, 70)
  const proc = spawn(
    'java.exe',
    ['-Djava.awt.headless=true', '-cp', cp, 'local.codexmaster.mobile.TransportCheck', qr],
    { stdio: 'inherit' },
  )
  const [code] = await once(proc, 'exit')
  if (code !== 0) throw Error('Java transport check failed')
} finally {
  clearInterval(check)
  f.relay.close()
}
