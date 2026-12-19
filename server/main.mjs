import { createRelay } from './relay.mjs'
import { Codex } from './codex.mjs'
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { homedir } from 'node:os'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'

async function findCodex() {
  if (process.env.CM_CODEX) return process.env.CM_CODEX
  if (process.platform !== 'win32') return 'codex'
  // A launch inside the packaged app already has its resources on PATH.
  const apps = join(process.env.ProgramFiles || 'C:\\Program Files', 'WindowsApps')
  for (const dir of (process.env.PATH || '').split(';')) {
    const exe = resolve(dir, 'codex.exe')
    if (
      /^OpenAI\.Codex_[^\\]+\\app\\resources\\codex\.exe$/i.test(relative(apps, exe)) &&
      existsSync(exe)
    )
      return exe
  }
  try {
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation',
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 6000 },
    )
    const loc = stdout.trim()
    const exe = join(loc, 'app', 'resources', 'codex.exe')
    if (loc && existsSync(exe)) return exe
  } catch {}
  return 'codex.exe'
}
const home = process.env.CM_HOME || join(process.env.LOCALAPPDATA || homedir(), 'CodexMaster')
const web = join(__dirname, 'web')
const port = Number(process.env.CM_PORT || 37421)
const tls =
  process.env.CM_TLS_CERT && process.env.CM_TLS_KEY
    ? { cert: readFileSync(process.env.CM_TLS_CERT), key: readFileSync(process.env.CM_TLS_KEY) }
    : null
const app = createRelay({
  codex: new Codex({ exe: findCodex, cwd: homedir() }),
  home,
  web,
  port,
  lanPort: Number(process.env.CM_LAN_PORT || 37422),
  tls,
})
function openBrowser(url) {
  if (process.argv.includes('--open') && process.platform === 'win32')
    spawn('explorer.exe', [url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref()
}
app
  .start()
  .then((url) => {
    console.log('\n  CodexMaster   ' + url + '\n\n  Keep this window open. Press Ctrl+C to stop.\n')
    openBrowser(url)
  })
  .catch((e) => {
    console.error(e.message)
    process.stdin.pause()
    process.exitCode = 1
  })
for (const event of ['SIGINT', 'SIGTERM'])
  process.on(event, () => {
    app.close()
    process.exit()
  })
if (process.argv.includes('--tray')) {
  process.stdin.on('end', () => {
    app.close()
    process.exit()
  })
  process.stdin.resume()
}
