import { copyFileSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
const out = process.env.CM_OUT || 'dist'
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a numeric release version')
mkdirSync('.work', { recursive: true })
writeFileSync(
  '.work/Version.cs',
  `using System.Reflection;
[assembly: AssemblyTitle("CodexMaster")]
[assembly: AssemblyProduct("CodexMaster")]
[assembly: AssemblyDescription("CodexMaster 局域网转发控制台")]
[assembly: AssemblyVersion("${version}.0")]
[assembly: AssemblyFileVersion("${version}.0")]
[assembly: AssemblyInformationalVersion("${version}")]
`,
)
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
    '.work\\Version.cs',
  ],
  { stdio: 'inherit' },
)
if (existsSync('README.md')) copyFileSync('README.md', out + '/README.md')
copyFileSync('windows/Firewall.cmd', out + '/Firewall.cmd')
writeFileSync(out + '/Firewall.ps1', '\ufeff' + readFileSync('windows/Firewall.ps1', 'utf8'))
console.log('Windows tray application ready')
