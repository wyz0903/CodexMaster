import { createServer as httpServer } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { createHash, randomBytes, randomInt, X509Certificate } from 'node:crypto'
import { networkInterfaces, hostname } from 'node:os'
import { join, extname } from 'node:path'
import { readFileSync, mkdirSync, existsSync, writeFileSync, renameSync } from 'node:fs'
import { createSocket } from 'node:dgram'
import { gzipSync } from 'node:zlib'
import { Fault } from './codex.mjs'

const random = () => randomBytes(32).toString('base64url')
const digest = (s) => createHash('sha256').update(s).digest('hex')
const assert = (ok, msg = '请求格式错误', status = 400, code = 'invalid') => {
  if (!ok) throw new Fault(msg, status, code)
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const privateIp = (a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a)
export const interfaces = () =>
  Object.entries(networkInterfaces())
    .flatMap(([name, rows]) =>
      rows
        .filter((r) => r.family === 'IPv4' && !r.internal && privateIp(r.address))
        .map((r) => ({ name, ip: r.address, mask: r.netmask })),
    )
    .sort(
      (a, b) => Number(/wi-?fi|wlan|无线/i.test(b.name)) - Number(/wi-?fi|wlan|无线/i.test(a.name)),
    )
function sameSubnet(a, b, mask) {
  const x = a.split('.'),
    y = b.split('.')
  return (
    (privateIp(a) || a === '127.0.0.1') &&
    mask.split('.').every((m, i) => (x[i] & m) === (y[i] & m))
  )
}
function load(file, fallback) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback
}
function save(file, object) {
  writeFileSync(file + '.new', JSON.stringify(object), { mode: 0o600 })
  renameSync(file + '.new', file)
}
// Keep one trusted PC key while issuing a certificate with the correct IP SAN.
async function certificate(home, ip) {
  const file = join(home, 'tls-' + ip + '.json')
  const current = load(file, null)
  const identity = join(home, 'tls-device.json')
  const key = load(identity, null)?.key || current?.key
  if (current && key === current.key && !existsSync(identity)) save(identity, { key })
  if (
    current &&
    key === current.key &&
    Date.parse(new X509Certificate(current.cert).validTo) > Date.now() + 86400000
  )
    return current
  const {
    default: { pki, md },
  } = await import('node-forge')
  const privateKey = key ? pki.privateKeyFromPem(key) : pki.rsa.generateKeyPair(2048).privateKey
  const publicKey = pki.rsa.setPublicKey(privateKey.n, privateKey.e)
  if (!existsSync(identity)) save(identity, { key: pki.privateKeyToPem(privateKey) })
  const cert = pki.createCertificate()
  cert.publicKey = publicKey
  cert.serialNumber = '01' + randomBytes(15).toString('hex')
  cert.validity.notBefore = new Date(Date.now() - 86400000)
  cert.validity.notAfter = new Date(Date.now() + 365 * 86400000)
  cert.setSubject([{ name: 'commonName', value: 'CodexMaster ' + ip }])
  cert.setIssuer(cert.subject.attributes)
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 7, ip }] },
  ])
  cert.sign(privateKey, md.sha256.create())
  const info = {
    cert: pki.certificateToPem(cert),
    key: pki.privateKeyToPem(privateKey),
  }
  save(file, info)
  return info
}
function listen(server, port, host) {
  return new Promise((ok, fail) => {
    const error = (e) =>
      fail(
        new Fault(
          e.code === 'EADDRINUSE'
            ? '端口已占用，请检查程序是否已经启动。'
            : '监听失败，请检查所选网卡。',
        ),
      )
    server.once('error', error)
    server.listen(port, host, () => {
      server.off('error', error)
      ok(server.address().port)
    })
  })
}
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
}
const assets = new Set([
  '/index.html',
  '/main.js',
  '/chunk.js',
  '/markdown.js',
  '/katex.js',
  '/syntax.js',
  '/theme.js',
  '/main.css',
  '/math.css',
  '/icon.png',
  '/icon192.png',
  '/app.webmanifest',
  '/sw.js',
])
async function bodyOf(req) {
  assert(
    req.headers['content-type'] === 'application/json' && req.headers['x-cm'] === '1',
    '请求来源无效',
    403,
  )
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    assert(size <= 256 * 1024, '消息过长，未发送。', 413)
    chunks.push(chunk)
  }
  let data
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {}
  assert(data && typeof data === 'object' && !Array.isArray(data))
  return data
}
export function createRelay({
  codex,
  home,
  web,
  port = 37421,
  lanPort = 37422,
  networks = interfaces,
  tls = null,
  name = hostname(),
}) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const file = join(home, 'relay.json')
  const db = load(file, { threads: [], devices: [], sent: {}, network: null })
  const commit = () => save(file, db)
  const clients = new Map(),
    rates = new Map(),
    lastSeen = new Map()
  const extras = (d) => (d.extend === true ? d.extra || [] : [])
  const available = (d) => [
    ...db.threads,
    ...extras(d).filter((t) => !db.threads.some((shared) => shared.id === t.id)),
  ]
  const inFlight = new Set(),
    files = new Map()
  let inviteSerial = 0
  let grant = null,
    lan = null,
    network = null,
    origin = '',
    pin = '',
    adminOrigin = '',
    switching = false
  const local = httpServer(handler(true))
  function limit(key, n) {
    const now = Date.now()
    if (rates.size > 4096) rates.clear()
    if (!rates.has(key) || rates.get(key).until < now)
      rates.set(key, { until: now + 60000, count: 0 })
    assert(++rates.get(key).count <= n, '请求太频繁，请稍后再试。', 429)
  }
  let beacon,
    monitor,
    publicPin = '',
    paused = false
  function advertise() {
    if (!lan || db.discover === false || !db.devices.length || !privateIp(network.ip)) return
    if (!beacon) {
      const socket = createSocket('udp4')
      beacon = socket
      socket.on('error', () => {
        if (beacon === socket) beacon = null
        try {
          socket.close()
        } catch {}
      })
      socket.bind(0, network.ip, () => {
        if (beacon === socket) socket.setBroadcast(true)
      })
      return
    }
    const mask = network.mask.split('.')
    const broadcast = network.ip
      .split('.')
      .map((b, i) => Number(b) | (255 ^ Number(mask[i])))
      .join('.')
    if (broadcast !== network.ip)
      beacon.send('CodexMaster/1 ' + new URL(origin).port, 37423, broadcast, () => {})
  }
  async function reconcile() {
    if (!db.network || switching || paused) return
    const candidates = networks()
    const ip = network?.ip || db.network
    const exact = candidates.find((n) => n.ip === ip && (!db.adapter || db.adapter === n.name))
    if (lan && exact && exact.mask === network.mask) return
    const next =
      exact ||
      (db.discover !== false && db.adapter && candidates.find((n) => n.name === db.adapter))
    if (!next) {
      if (lan) stopLan()
      return
    }
    try {
      await connect(next.ip)
    } catch {
      /* retry after DHCP settles */
    }
  }
  function stopLan() {
    if (beacon) {
      try {
        beacon.close()
      } catch {}
      beacon = null
    }
    publicPin = ''
    grant = null
    inviteSerial++
    clients.clear()
    if (lan) {
      lan.close()
      lan.closeAllConnections()
    }
    lan = null
    origin = ''
    pin = ''
    network = null
  }
  async function connect(ip) {
    assert(!switching, '正在切换网卡，请稍候。', 409)
    switching = true
    try {
      stopLan()
      if (ip) {
        const iface = networks().find((n) => n.ip === ip)
        assert(iface, '网卡地址变更，请重新选择。')
        const keys = tls || (await certificate(home, ip))
        if (paused) return
        const cert = new X509Certificate(keys.cert)
        assert(cert.checkIP(ip), '证书没有包含所选的 IP 地址。')
        const next = httpsServer(
          {
            ...keys,
            minVersion: 'TLSv1.2',
            requestTimeout: 12000,
            headersTimeout: 10000,
          },
          handler(false),
        )
        const actual = await listen(next, lanPort, ip)
        if (paused) {
          next.close()
          return
        }
        origin = 'https://' + ip + ':' + actual
        pin = digest(cert.raw)
        publicPin = digest(cert.publicKey.export({ format: 'der', type: 'spki' }))
        network = iface
        lan = next
      }
      db.adapter = network?.name || null
      db.network = ip || null
      commit()
    } finally {
      switching = false
    }
  }
  function cleanup() {
    const now = Date.now()
    if (grant?.expires <= now) grant = null
    for (const [id, c] of clients) if (c.expires <= now) clients.delete(id)
  }
  // Keep approvals provisional until the requesting device collects one.
  function devices() {
    const result = [...db.devices]
    for (const client of clients.values()) if (client.device) result.push(client.device)
    return result
  }
  function removeDevice(id) {
    db.devices = db.devices.filter((d) => d.id !== id)
    lastSeen.delete(id)
    for (const [token, c] of clients)
      if (c.device?.id === id || c.replace === id) clients.delete(token)
    commit()
  }
  function settings() {
    cleanup()
    return {
      name,
      origin,
      network,
      interfaces: networks(),
      threads: db.threads,
      pin,
      customTls: !!tls,
      discover: db.discover !== false,
      waitingNetwork: !!db.network && !network,
      invite: grant ? { url: grant.url, image: grant.image, expires: grant.expires } : null,
      pending: [...clients]
        .filter(([, c]) => !c.answer)
        .map(([id, { label, code, ip }]) => ({ id, label, code, ip })),
      devices: devices().map(({ id, label, created, write, extend, usage, extra, connecting }) => ({
        connecting: !!connecting,
        id,
        label,
        created,
        write,
        extend: !!extend,
        usage: usage === true,
        extraCount: extend ? (extra || []).length : 0,
        last: lastSeen.get(id) || 0,
        online: !!origin && (lastSeen.get(id) || 0) > Date.now() - 20000,
      })),
    }
  }
  async function manage(action, p) {
    cleanup()
    if (action === 'state') {
      const data = settings()
      if (data.invite || data.pending.length) return data
      const revision = digest(JSON.stringify(data))
      return p.revision === revision ? { unchanged: true } : { ...data, revision }
    }
    if (action === 'catalog') {
      assert(!p.query || (typeof p.query === 'string' && p.query.length <= 150))
      assert(!p.cursor || (typeof p.cursor === 'string' && p.cursor.length <= 4096))
      return codex.list(p.query || '', p.cursor || null)
    }
    if (action === 'network') await connect(p.ip)
    else if (action === 'discover') {
      db.discover = p.on === true
      commit()
    } else if (action === 'invite') {
      assert(lan, '请先开启局域网。')
      const raw = random(),
        url = origin + '/#join=' + raw + '.' + pin
      const serial = ++inviteSerial
      grant = null
      const { default: QRCode } = await import('qrcode')
      const image = await QRCode.toDataURL(url, {
        width: 480,
        margin: 3,
        errorCorrectionLevel: 'M',
        color: { dark: '#1c2638ff', light: '#ffffffff' },
      })
      assert(serial === inviteSerial && lan, '配对请求已取消。', 409)
      grant = { raw, url, image, expires: Date.now() + 120000 }
    } else if (action === 'cancel') {
      inviteSerial++
      grant = null
    } else if (action === 'decide') {
      const c = clients.get(p.id)
      assert(c && !c.answer && c.expires > Date.now(), '配对请求已过期。', 410)
      if (p.approve === true) {
        const previous = db.devices.find((d) => d.id === c.replace)
        assert(previous || devices().length < 12, '设备数量达到上限。')
        const key = random()
        c.device = {
          connecting: true,
          id: random().slice(0, 20),
          label: c.label,
          created: Date.now(),
          hash: digest(key),
          write: p.write === true,
          extend: p.extend === true,
          extra: [],
        }
        c.answer = { key, name, publicPin }
      } else c.answer = { denied: true }
    } else if (action === 'revoke') {
      removeDevice(p.id)
    } else if (action === 'permission') {
      const d = devices().find((d) => d.id === p.id)
      assert(d, '找不到设备。')
      if (typeof p.usage === 'boolean') d.usage = p.usage
      if (typeof p.write === 'boolean') d.write = p.write
      if (typeof p.extend === 'boolean') {
        d.extend = p.extend
        if (!d.extend) d.extra = []
      }
      commit()
    } else if (action === 'share') {
      assert(uuid.test(p.id))
      if (p.on === true) {
        const summary = await codex.info(p.id)
        if (!db.threads.some((t) => t.id === p.id)) {
          assert(db.threads.length < 12, '最多同时共享 12 个会话。')
          db.threads.unshift(summary)
        }
      } else {
        db.threads = db.threads.filter((t) => t.id !== p.id)
        for (const device of db.devices)
          if (device.extra) device.extra = device.extra.filter((t) => t.id !== p.id)
      }
      commit()
    } else throw new Fault('未知操作', 404)
    return settings()
  }
  async function device(action, p, key, addr, preview) {
    cleanup()
    if (action === 'pair' && !preview) {
      limit('pair:' + addr, 10)
      assert(grant && grant.raw === p.token, '二维码已使用或过期，请在电脑上重新生成。', 410)
      grant = null
      const id = random(),
        code = String(randomInt(100000, 1000000))
      const label = String(p.label || '手机')
        .replace(/[\p{C}]/gu, '')
        .slice(0, 28)
      const replace = key ? db.devices.find((d) => d.hash === digest(key))?.id : null
      clients.set(id, {
        ip: addr,
        label,
        code,
        replace,
        expires: Date.now() + 120000,
      })
      return { id, code, name }
    }
    if (action === 'check' && !preview) {
      const c = clients.get(p.id)
      assert(c && c.ip === addr, '配对请求已过期，请重新扫码。', 410)
      if (c.device) {
        const previous = db.devices.find((d) => d.id === c.replace)
        assert(previous || db.devices.length < 12, '设备数量达到上限。', 409)
        const { connecting, ...device } = c.device
        if (previous && device.extend) device.extra = extras(previous)
        const old = db.devices
        db.devices = [...old.filter((d) => d.id !== c.replace), device]
        try {
          commit()
        } catch (error) {
          db.devices = old
          throw error
        }
        if (previous) lastSeen.delete(previous.id)
      }
      if (c.answer) clients.delete(p.id)
      return c.answer || { waiting: true }
    }
    const keyHash = preview ? null : digest(key)
    const dev = preview
      ? { id: 'preview', write: false }
      : db.devices.find((d) => d.hash === keyHash)
    assert(dev, '此设备尚未配对或授权已撤销。', 401, 'unauthorized')
    lastSeen.set(dev.id, Date.now())
    const current = () => preview || db.devices.includes(dev)
    if (action === 'usage') {
      const check = () =>
        assert(
          preview || (current() && dev.usage === true),
          '请在电脑上为此设备开启「查看额度」。',
          403,
          'restricted',
        )
      check()
      const result = await codex.usage()
      check()
      return result
    }
    const has = (id) =>
      current() && (db.threads.some((t) => t.id === id) || extras(dev).some((t) => t.id === id))
    const extended = () =>
      assert(
        !preview && dev.extend === true && current(),
        '请先在电脑端为这台手机开启「自选与新建会话」。',
        403,
        'restricted',
      )
    if (action === 'catalog') {
      extended()
      assert(!p.query || (typeof p.query === 'string' && p.query.length <= 150))
      assert(!p.cursor || (typeof p.cursor === 'string' && p.cursor.length <= 4096))
      const page = await codex.list(p.query || '', p.cursor || null)
      extended()
      return {
        ...page,
        threads: page.threads.map((t) => ({
          ...t,
          shared: db.threads.some((x) => x.id === t.id),
          selected: has(t.id),
        })),
      }
    }
    if (action === 'choose') {
      extended()
      assert(uuid.test(p.thread))
      if (p.on === true) {
        const info = await codex.info(p.thread)
        extended()
        if (!has(p.thread)) {
          assert(available(dev).length < 12, '最多同步 12 个会话，请先移除不需要的会话。')
          ;(dev.extra ??= []).unshift(info)
        }
      } else dev.extra = extras(dev).filter((t) => t.id !== p.thread)
      commit()
      return { selected: has(p.thread) }
    }
    if (action === 'models') {
      if (p.thread) {
        assert(has(p.thread), '此会话未共享。', 403)
        const pref = await codex.preferences(p.thread)
        const editable = !!(dev.write && dev.extend && pref.editable)
        const models = editable ? await codex.models() : []
        assert(has(p.thread), '此会话未共享。', 403)
        const allowed = editable && !!(dev.write && dev.extend)
        return { ...pref, editable: allowed, models: allowed ? models : [] }
      }
      extended()
      assert(dev.write, '此设备为只读。', 403)
      const models = await codex.models()
      extended()
      assert(dev.write, '此设备为只读。', 403)
      return { models }
    }
    if (action === 'configure') {
      extended()
      assert(dev.write && has(p.thread), '没有调整此会话的权限。', 403)
      return codex.configure(
        p.thread,
        p.model,
        p.effort,
        () => current() && dev.write && dev.extend && has(p.thread),
      )
    }
    if (action === 'new') {
      extended()
      const canStart = () =>
        current() && dev.extend && dev.write && has(p.base) && available(dev).length < 12
      assert(
        uuid.test(p.id) && typeof p.text === 'string' && p.text.trim() && p.text.length <= 50000,
      )
      assert(dev.write && has(p.base), '没有在该项目新建会话的权限。', 403)
      const fingerprint = digest(JSON.stringify(['new', dev.id, p.base, p.model, p.effort, p.text]))
      const old = db.sent[p.id]
      if (old) {
        assert(old.fingerprint === fingerprint, '该请求已提交。', 409)
        const thread = available(dev).find((t) => t.id === old.thread)
        assert(thread, '创建结果待核实，请先查看会话列表。', 409)
        return { thread }
      }
      assert(canStart(), '请先移除一个会话，最多同步 12 个。', 409)
      assert(!inFlight.has(dev.id), '正在新建会话，请稍候。', 409)
      limit('new:' + dev.id, 5)
      const rec = { fingerprint, result: { state: 'unknown' } }
      db.sent[p.id] = rec
      commit()
      inFlight.add(dev.id)
      try {
        const thread = await codex.createMobile(p.base, p.text, p.id, p.model, p.effort, canStart)
        assert(canStart(), '会话已创建，但共享权限或列表有变化，请在电脑上查看。', 409)
        ;(dev.extra ??= []).unshift(thread)
        rec.thread = thread.id
        commit()
        return { thread }
      } finally {
        inFlight.delete(dev.id)
      }
    }
    if (action === 'list') {
      const batch = available(dev)
      let index = 0
      const threads = new Array(batch.length)
      // Keep slots free for live history and queue RPCs even with a full list.
      async function next() {
        while (index < batch.length && current()) {
          const i = index++,
            t = batch[i]
          if (!has(t.id)) continue
          try {
            const page = await codex.page(t.id)
            const m = page.messages.at(-1)
            threads[i] = {
              ...t,
              updated: m?.time || t.updated,
              lastId: m?.id || '',
              snippet: m?.preview || m?.text.slice(0, 140) || '',
              role: m?.role,
              phase: m?.phase,
            }
          } catch {
            threads[i] = { ...t, failed: true }
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, batch.length) }, next))
      const shared = new Set(db.threads.map((t) => t.id))
      const result = {
        name,
        publicPin,
        write: dev.write,
        extend: !!dev.extend,
        usage: preview || dev.usage === true,
        threads: threads
          .filter((t) => has(t.id))
          .map((t) => ({ ...t, personal: !shared.has(t.id) }))
          .sort((a, b) => b.updated - a.updated),
      }
      const revision = digest(JSON.stringify(result))
      return revision === p.revision
        ? { unchanged: true, revision, publicPin }
        : { ...result, revision }
    }
    if (action === 'unlink') {
      removeDevice(dev.id)
      return {}
    }
    assert(has(p.thread), '电脑已停止共享这个会话。', 403, 'unshared')
    if (action === 'history') {
      assert(!p.cursor || (typeof p.cursor === 'string' && p.cursor.length <= 4096))
      const page = await codex.history(p.thread, p.cursor || null)
      assert(has(p.thread), '会话已取消共享', 403, 'unshared')
      const revision = digest(JSON.stringify([page.messages, page.queue, page.cursor, dev.write]))
      if (!p.cursor && p.revision === revision) return { unchanged: true }
      return { ...page, revision, write: dev.write }
    }
    if (action === 'send') {
      assert(dev.write, '电脑未授予此设备发送权限。', 403, 'readonly')
      assert(
        typeof p.text === 'string' &&
          p.text.trim().length &&
          p.text.length <= 50000 &&
          uuid.test(p.id),
        '消息为空、过长或格式无效。',
      )
      const fingerprint = digest(JSON.stringify([dev.id, p.thread, p.text]))
      const existing = db.sent[p.id]
      if (existing) {
        assert(fingerprint === existing.fingerprint, '消息编号已使用。', 409)
        return existing.result
      }
      limit('send:' + dev.id, 24)
      // Commit *before* the RPC. An uncertain outcome never triggers automatic replay.
      const rec = { fingerprint, result: { state: 'unknown' } }
      db.sent[p.id] = rec
      commit()
      try {
        const qid = await codex.enqueue(p.thread, p.id, p.text, () => !!dev.write && has(p.thread))
        rec.result = { state: 'queued', qid }
      } catch (e) {
        if (e.rpc !== undefined || e.code === 'restricted') rec.result = { state: 'failed' }
      }
      commit()
      return rec.result
    }
    throw new Fault('未知接口', 404)
  }
  function handler(isLocal) {
    return async (req, res) => {
      const json = (status, value) => {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
        })
        res.end(JSON.stringify(value))
      }
      try {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('Referrer-Policy', 'no-referrer')
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self'; font-src 'self' data:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        )
        const addr = req.socket.remoteAddress
        const here = isLocal ? adminOrigin : origin
        assert(here && req.headers.host === new URL(here).host, '地址无效', 403)
        assert(
          isLocal ? addr === '127.0.0.1' : network && sameSubnet(addr, network.ip, network.mask),
          '仅限同一子网访问',
          403,
        )
        if (!isLocal) limit(addr, 240)
        const path = req.url.split('?')[0]
        if (req.method === 'GET') {
          const asset = path === '/' ? '/index.html' : path
          assert(assets.has(asset), '页面不存在', 404)
          // Cache just the compiled application shell. Never cache a response containing user data.
          let file = files.get(asset)
          if (!file) {
            const data = readFileSync(join(web, asset.slice(1)))
            const type = types[extname(asset)]
            file = { data, type, etag: 'W/"' + digest(data) + '"' }
            files.set(asset, file)
          }
          res.setHeader('Content-Type', file.type)
          res.setHeader('Cache-Control', 'private, no-cache')
          res.setHeader('ETag', file.etag)
          res.setHeader('Vary', 'Accept-Encoding')
          if (req.headers['if-none-match'] === file.etag) {
            res.writeHead(304)
            return res.end()
          }
          const gzip =
            file.data.length > 1000 &&
            !file.type.startsWith('image/') &&
            (req.headers['accept-encoding'] || '').split(',').some((v) => v.trim() === 'gzip')
          if (gzip) {
            file.gzip ??= gzipSync(file.data, { level: 5 })
            res.setHeader('Content-Encoding', 'gzip')
          }
          return res.end(gzip ? file.gzip : file.data)
        }
        assert(
          req.method === 'POST' && (!req.headers.origin || req.headers.origin === here),
          '请求来源无效',
          403,
        )
        const data = await bodyOf(req)
        const key = (req.headers.authorization || '').replace(/^Bearer /, '')
        if (isLocal && path.startsWith('/manage/'))
          return json(200, await manage(path.slice(8), data))
        assert(path.startsWith('/api/'), '接口不存在', 404)
        const result = await device(path.slice(5), data, key, addr, isLocal)
        if (!isLocal && key)
          assert(
            db.devices.some((d) => d.hash === digest(key)) || path === '/api/unlink',
            '设备已解绑',
            401,
            'unauthorized',
          )
        json(200, result)
      } catch (e) {
        if (!res.headersSent)
          json(e.status || 500, {
            error: e instanceof Fault ? e.message : '本机服务异常，请检查存储或网络。',
            code: e.code || 'error',
          })
      }
    }
  }
  return {
    async start() {
      adminOrigin = 'http://127.0.0.1:' + (await listen(local, port, '127.0.0.1'))
      await reconcile()
      monitor = setInterval(() => {
        reconcile().catch(() => {})
        try {
          advertise()
        } catch {}
      }, 2200)
      monitor.unref()
      return adminOrigin
    },
    close() {
      paused = true
      clearInterval(monitor)
      stopLan()
      local.close()
      local.closeAllConnections()
      codex.stop?.()
    },
  }
}
