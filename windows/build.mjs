import { copyFileSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
const out = process.env.CM_OUT || 'dist'
mkdirSync('.work', { recursive: true })
copyFileSync(process.execPath, out + '/node.exe')
copyFileSync(join(dirname(process.execPath), 'LICENSE'), out + '/Node-LICENSE.txt')
const image = readFileSync(out + '/web/icon192.png')
const header = Buffer.alloc(22)
header[2] = 1
header[4] = 1
header[6] = 192
header[7] = 192
header[10] = 1
header[12] = 32
header.writeUInt32LE(image.length, 14)
header.writeUInt32LE(22, 18)
writeFileSync('.work/icon.ico', Buffer.concat([header, image]))
execFileSync(
  join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  [
    '/nologo',
    '/codepage:65001',
    '/target:winexe',
    '/optimize+',
    '/win32icon:.work\\icon.ico',
    `/out:${out}\\CodexMaster.exe`,
    'windows\\Launcher.cs',
  ],
  { stdio: 'inherit' },
)
if (existsSync('README.md')) copyFileSync('README.md', out + '/README.md')
copyFileSync('windows/Firewall.cmd', out + '/Firewall.cmd')
writeFileSync(out + '/Firewall.ps1', '\ufeff' + readFileSync('windows/Firewall.ps1', 'utf8'))
console.log('Windows tray application ready')
