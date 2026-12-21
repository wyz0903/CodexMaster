import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, X509Certificate } from 'node:crypto'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { request } from 'node:https'
import { visible, Codex } from '../server/codex.mjs'
import { fixture, id, newId } from './fixture.mjs'

async function paired(f, write = true) {
  const current = await f.admin('state')
  const state = current.origin ? current : await f.admin('network', { ip: '127.0.0.1' })
  const tls = JSON.parse(readFileSync(join(f.home, 'tls-127.0.0.1.json')))
  let key = ''
  const post = (path, p = {}, overrides = {}) =>
    new Promise((ok, no) => {
      const req = request(
        state.origin + path,
        {
          method: 'POST',
          ca: tls.cert,
          headers: {
            'Content-Type': 'application/json',
            'X-CM': '1',
            ...(key ? { Authorization: 'Bearer ' + key } : {}),
            ...overrides,
          },
        },
        (res) => {
          let raw = ''
          res
            .setEncoding('utf8')
            .on('data', (s) => (raw += s))
            .on('end', () => ok({ status: res.statusCode, ...JSON.parse(raw) }))
        },
      )
      req.on('error', no)
      req.end(JSON.stringify(p))
    })
  assert.equal((await post('/manage/state')).status, 404)
  assert.equal((await post('/api/list')).status, 401)
  assert.equal((await post('/api/list', {}, { Origin: 'https://invalid.invalid' })).status, 403)
  assert.equal((await post('/api/list', {}, { Host: '127.0.0.1:1' })).status, 403)
  const { invite } = await f.admin('invite')
  const [token, pin] = new URL(invite.url).hash.slice(6).split('.')
  assert.equal(pin, state.pin)
  const check = await post('/api/pair', { token, label: 'test' })
  assert.equal((await post('/api/pair', { token })).status, 410)
  const pending = (await f.admin('state')).pending[0]
  assert.equal(pending.code, check.code)
  assert.ok((await post('/api/check', { id: check.id })).waiting)
  const s = await f.admin('decide', { id: pending.id, approve: true, write })
  const provisional = s.devices.at(-1)
  assert(provisional.connecting)
  assert(
    !JSON.parse(readFileSync(join(f.home, 'relay.json'), 'utf8')).devices.some(
      (d) => d.id === provisional.id,
    ),
  )
  key = (await post('/api/check', { id: check.id })).key
  assert(
    JSON.parse(readFileSync(join(f.home, 'relay.json'), 'utf8')).devices.some(
      (d) => d.id === provisional.id,
    ),
  )
  assert.equal(key.length, 43)
  assert.equal((await post('/api/check', { id: check.id })).status, 410)
  return { post, device: s.devices.at(-1), key }
}
test('allowlist excludes tools, metadata and private events', async () => {
  for (const type of [
    'reasoning',
    'mcpToolCall',
    'commandExecution',
    'fileChange',
    'webSearch',
    'agentX',
  ]) {
    assert.equal(visible({ item: { type, text: 'private', id: 'a' } }), null)
  }
  const text = ' \n  hello  👋\n'
  const m = visible({
    turnId: 'a',
    item: {
      type: 'userMessage',
      id: 'm',
      content: [
        { type: 'text', text },
        { type: 'image', url: 'file://hidden' },
      ],
    },
  })
  assert.equal(m.text, text)
  assert.ok(!JSON.stringify(m).includes('hidden'))
  for (const rpc of [
    'thread/resume',
    'turn/start',
    'turn/steer',
    'turn/interrupt',
    'command/exec',
    'thread/queue/delete',
    'thread/inject_items',
  ])
    await assert.rejects(new Codex().call(rpc, {}), /Forbidden/)
})
test('one-time pairing, permission check, share limits, revocation', async (t) => {
  const f = await fixture()
  t.after(() => f.relay.close())
  const { post, device } = await paired(f, false)
  assert.equal((await post('/api/list')).threads.length, 0)
  await f.admin('share', { id, on: true })
  assert.equal((await post('/api/list')).threads.length, 1)
  assert.equal((await post('/api/history', { thread: newId(3) })).status, 403)
  assert.equal((await post('/api/send', { thread: id, text: 'x', id: randomUUID() })).status, 403)
  assert.equal(f.codex.pending.length, 0)
  assert.equal((await post('/api/history', { thread: id })).status, 200)
  await f.admin('share', { id, on: false })
  assert.equal((await post('/api/history', { thread: id })).status, 403)
  await f.admin('revoke', { id: device.id })
  assert.equal((await post('/api/list')).status, 401)
})
test('exact text, no shell, no duplicates across requests and restarts', async (t) => {
  let f = await fixture()
  t.after(() => f.relay.close())
  let { post, key } = await paired(f)
  await f.admin('share', { id, on: true })
  const payload = {
    id: randomUUID(),
    text: '中文 👩🏽‍💻 \n "quotes" $env:HOME >& \n\n',
    thread: id,
  }
  const rs = await Promise.all([post('/api/send', payload), post('/api/send', payload)])
  assert.equal(rs[0].state, 'queued')
  assert.equal(f.codex.pending.length, 1)
  assert.equal(f.codex.pending[0].text, payload.text)
  assert.equal((await post('/api/send', { ...payload, text: 'different' })).status, 409)
  assert.equal((await post('/api/send', { ...payload, text: ' '.repeat(3) })).status, 400)
  const disk = readFileSync(join(f.home, 'relay.json'), 'utf8')
  assert.ok(!disk.includes(key) && !disk.includes('quotes'))
  f.relay.close()
  f = await fixture(f.codex, f.home)
  const r = await paired(f)
  assert.equal((await r.post('/api/send', payload)).status, 409)
  const resumed = await r.post('/api/send', payload, {
    Authorization: 'Bearer ' + key,
  })
  assert.equal(resumed.qid, rs[0].qid)
  assert.equal(f.codex.pending.length, 1)
})
test('an unconfirmed enqueue is not automatically attempted twice', async (t) => {
  const f = await fixture()
  t.after(() => f.relay.close())
  let attempts = 0
  f.codex.enqueue = async () => {
    attempts++
    throw Error('lost')
  }
  const { post } = await paired(f)
  await f.admin('share', { id, on: true })
  const p = { thread: id, text: 'keep', id: randomUUID() }
  for (let i = 0; i < 2; i++) assert.equal((await post('/api/send', p)).state, 'unknown')
  assert.equal(attempts, 1)
})
test('phone selection is private, separately granted, and revocable', async (t) => {
  const f = await fixture()
  t.after(() => f.relay.close())
  const { post, device } = await paired(f)
  const other = await paired(f)
  const select = { thread: id, on: true }
  const launch = {
    base: id,
    text: '独立任务',
    model: 'demo',
    effort: 'high',
    id: randomUUID(),
  }
  for (const [action, params] of [
    ['catalog', {}],
    ['choose', select],
    ['new', launch],
    ['models', {}],
    ['configure', { thread: id }],
  ]) {
    assert.equal((await post('/api/' + action, params)).status, 403)
  }
  await f.admin('permission', { id: device.id, extend: true, write: false })
  assert.ok((await post('/api/catalog')).threads.length)
  assert.equal((await post('/api/choose', select)).selected, true)
  assert.equal((await post('/api/new', launch)).status, 403)
  assert.equal((await other.post('/api/history', { thread: id })).status, 403)
  await f.admin('permission', { id: device.id, write: true })
  assert.equal((await post('/api/new', { ...launch, base: newId(3) })).status, 403)
  let actual = 0
  const create = f.codex.createMobile
  f.codex.createMobile = (...args) => {
    actual++
    return create(...args)
  }
  for (let n = 0; n < 2; n++)
    assert.equal((await post('/api/new', launch)).thread.title, '独立任务')
  assert.equal(actual, 1)
  assert.equal((await post('/api/list')).threads.length, 2)
  assert.equal((await other.post('/api/list')).threads.length, 0)
  await f.admin('permission', { id: device.id, extend: false })
  assert.equal((await post('/api/history', { thread: id })).status, 403)
  assert.equal((await post('/api/list')).threads.length, 0)
})
test('1.1 pairings survive upgrade; same adapter IP changes retain the key and renew the IP SAN', async () => {
  const f = await fixture()
  const { device } = await paired(f)
  await f.admin('share', { id, on: true })
  const old = await f.admin('state')
  f.relay.close()
  const db = join(f.home, 'relay.json'),
    config = JSON.parse(readFileSync(db))
  delete config.adapter
  delete config.devices[0].extend
  delete config.devices[0].extra
  writeFileSync(db, JSON.stringify(config))
  unlinkSync(join(f.home, 'tls-device.json'))
  let ip = '127.0.0.1'
  const g = await fixture(undefined, f.home, {
    networks: () => [{ name: 'WLAN', ip, mask: '255.255.255.255' }],
  })
  try {
    const state = await g.admin('state')
    assert.equal(state.pin, old.pin)
    assert.equal(state.devices[0].id, device.id)
    assert.equal(state.devices[0].extend, false)
    assert.equal(state.threads[0].id, id)
    const cert = (a) =>
      new X509Certificate(JSON.parse(readFileSync(join(f.home, 'tls-' + a + '.json'))).cert)
    const initial = cert(ip)
    ip = '127.0.0.2'
    await new Promise((r) => setTimeout(r, 3000))
    const next = await g.admin('state')
    assert.equal(next.network?.ip, ip)
    assert.notEqual(next.pin, old.pin)
    assert.equal(cert(ip).checkIP(ip), ip)
    assert.ok(initial.publicKey.equals(cert(ip).publicKey))
    await g.admin('network', { ip: null })
    await new Promise((r) => setTimeout(r, 2500))
    assert.equal((await g.admin('state')).origin, '')
  } finally {
    g.relay.close()
  }
})

test('desktop choice replies become readable history and answer previews, never internal ids', async (t) => {
  const clientId = randomUUID()
  const items = [
    {
      questionItemId: JSON.stringify(['request_user_input_async', 'call_private_example', 0]),
      question: '确认保留这四个会话？',
      answer: '是，保留 😎',
    },
    {
      questionItemId: JSON.stringify(['request_user_input_async', 'call_private_example', 1]),
      question: '还有补充吗？',
      answer: '保留换行\n和 "引号"',
    },
  ]
  const raw =
    '<send_user_message_question_reply>\r\n' +
    JSON.stringify(items) +
    '\r\n</send_user_message_question_reply>'
  const text =
    '问　确认保留这四个会话？\n答　是，保留 😎\n\n问　还有补充吗？\n答　保留换行\n和 "引号"'
  const entry = {
    turnId: 'turn',
    startedAtMs: 123,
    item: {
      id: 'choice',
      type: 'userMessage',
      clientId,
      content: [
        { type: 'text', text: raw.slice(0, 46) },
        { type: 'text', text: raw.slice(46) },
      ],
    },
  }
  const c = new Codex()
  let submitted
  c.call = async (method, p) => {
    if (method === 'thread/read') return { thread: { id, name: '示例', updatedAt: 1 } }
    if (method === 'thread/items/list') return { data: [entry] }
    if (method === 'thread/queue/list')
      return {
        data: [{ id: 'q', clientUserMessageId: clientId, input: entry.item.content }],
      }
    if (method === 'thread/queue/add') {
      submitted = p.input[0].text
      return { queuedSubmission: { ...p, id: 'q' } }
    }
    throw new Error(method)
  }
  const f = await fixture(c)
  t.after(() => f.relay.close())
  const { post } = await paired(f)
  await f.admin('share', { id, on: true })
  const list = await post('/api/list')
  assert.equal(list.threads[0].snippet, items.map((i) => i.answer).join(' · '))
  for (const cursor of [null, 'older']) {
    const page = await post('/api/history', { thread: id, cursor })
    assert.equal(page.messages[0].text, text)
    assert.equal(page.messages[0].clientId, clientId)
    assert.equal(page.messages[0].id, 'turn:choice')
    assert.equal(page.messages[0].role, 'user')
    if (!cursor) assert.equal(page.queue[0].text, text)
    assert.doesNotMatch(
      JSON.stringify([list, page]),
      /call_private_example|questionItemId|send_user_message_question_reply/,
    )
  }
  for (const sample of [
    '“' + raw + '”\n这是手机上看到的',
    '~~~json\n' + raw + '\n~~~',
    raw + ' 另外一句',
    raw.replace('request_user_input_async', 'other'),
    raw.replace('[{', '[{!'),
  ]) {
    const msg = visible({
      ...entry,
      item: { ...entry.item, content: [{ type: 'text', text: sample }] },
    })
    assert.equal(msg.text, sample)
  }
  assert.equal(
    visible({
      ...entry,
      item: { type: 'agentMessage', id: 'agent', text: raw },
    }).text,
    raw,
  )
  assert.equal(await c.enqueue(id, clientId, raw), 'q')
  assert.equal(submitted, raw)
})

test('a timed-out RPC leaves its worker and unrelated calls alive', async (t) => {
  const worker = new Codex({
    exe: process.execPath,
    args: [
      '--input-type=module',
      '-e',
      `
      import {createInterface} from 'node:readline'
      for await (const line of createInterface({input:process.stdin})) {
        const {method,params,id}=JSON.parse(line)
        if(id==null || params?.hold) continue
        console.log(JSON.stringify({id,result:{pid:process.pid}}))
      }
    `,
    ],
  })
  t.after(() => worker.stop())
  const { pid } = await worker.call('thread/read', {})
  worker.timeoutMs = 120
  const overdue = assert.rejects(
    worker.call('thread/read', { hold: true }),
    (e) => e.code === 'timeout',
  )
  assert.equal((await worker.call('thread/read', {})).pid, pid)
  await overdue
  assert.equal((await worker.call('thread/read', {})).pid, pid)
})

test('slow cache requests are shared and late failures cannot discard fresh data', async (t) => {
  const c = new Codex()
  t.after(() => c.stop())
  let fail
  const wait = c.memo(
    'key',
    0,
    () =>
      new Promise((resolve, reject) => {
        fail = reject
      }),
  )
  await Promise.resolve()
  assert.equal(
    c.memo('key', 0, () => assert.fail('duplicate request')),
    wait,
  )
  c.cache.delete('key')
  const next = c.memo('key', 10000, async () => 12)
  fail(Error('old'))
  await assert.rejects(wait, /old/)
  assert.equal(await c.memo('key', 10000, () => assert.fail('discarded fresh data')), 12)
  assert.equal(await next, 12)
})

test('list concurrency, partial failure, revision and revocation during a read', async (t) => {
  const f = await fixture()
  t.after(() => f.relay.close())
  let peak = 0,
    active = 0,
    started,
    resume
  f.codex.info = async (id) => ({
    id,
    title: '项目',
    updated: 10,
    project: 'Project',
  })
  f.codex.page = async (id) => {
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setTimeout(resolve, 12))
    active--
    if (id === newId(3)) throw Error('temporary')
    return { messages: [{ id, text: id, role: 'agent', time: 12 }] }
  }
  const { post } = await paired(f)
  for (let i = 0; i < 12; i++) await f.admin('share', { id: newId(i), on: true })
  const list = await post('/api/list')
  assert.equal(peak, 4)
  assert.equal(list.threads.length, 12)
  assert.equal(list.threads.filter((t) => t.failed).length, 1)
  const next = await post('/api/list', { revision: list.revision })
  assert.equal(next.unchanged, true)
  assert.equal(next.threads, undefined)
  const hold = new Promise((ok) => {
    started = ok
  })
  f.codex.page = async (thread) => {
    if (thread === id) {
      started()
      await new Promise((ok) => {
        resume = ok
      })
    }
    return { messages: [{ id: thread, role: 'user', text: 'Synthetic' }] }
  }
  const request = post('/api/list')
  await hold
  await f.admin('share', { id, on: false })
  resume()
  const filtered = await request
  assert.equal(filtered.threads.length, 11)
  assert(!filtered.threads.some((t) => t.id === id))
  const { revision } = await post('/api/history', { thread: newId(1) })
  assert.equal((await post('/api/history', { thread: newId(1), revision })).unchanged, true)
})

test('history overlaps independent queue reads and skips private-only pages', async (t) => {
  const c = new Codex()
  t.after(() => c.stop())
  const started = []
  let active = 0,
    peak = 0
  c.call = async (method, { cursor }) => {
    peak = Math.max(peak, ++active)
    started.push(method)
    await new Promise((done) => setTimeout(done, 12))
    active--
    if (method === 'thread/queue/list') return { data: [] }
    if (!cursor)
      return {
        data: [{ item: { type: 'commandExecution', id: 'a' } }],
        nextCursor: 'next',
      }
    return {
      data: [
        {
          turnId: 'turn',
          item: { type: 'agentMessage', id: 'message', text: 'answer' },
        },
      ],
      nextCursor: 'next',
    }
  }
  const r = await c.history(id)
  assert.equal(r.messages[0].text, 'answer')
  assert.equal(r.cursor, null)
  assert.equal(peak, 2)
  assert.equal(started.length, 3)
  assert.deepEqual(r.queue, [])
  assert.equal((await c.page(id)).messages[0].text, 'answer')
  assert.equal(started.length, 3)
})

test('conditional caching is limited to static application assets', async (t) => {
  const f = await fixture()
  t.after(() => f.relay.close())
  const script = await fetch(f.url + '/main.js', {
    headers: { 'Accept-Encoding': 'gzip' },
  })
  assert.equal(script.status, 200)
  assert.equal(script.headers.get('content-encoding'), 'gzip')
  const tag = script.headers.get('etag')
  assert(tag)
  await script.arrayBuffer()
  const cached = await fetch(f.url + '/main.js', {
    headers: { 'If-None-Match': tag },
  })
  assert.equal(cached.status, 304)
  for (const path of ['markdown.js', 'syntax.js', 'chunk.js', 'katex.js', 'math.css']) {
    const file = await fetch(f.url + '/' + path)
    assert(file.ok, path)
    await file.arrayBuffer()
  }
  const data = await fetch(f.url + '/api/list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CM': '1' },
    body: '{}',
  })
  assert.equal(data.headers.get('cache-control'), 'no-store')
  assert(!data.headers.has('etag'))
  assert((await data.json()).threads)
})

test('permission is checked after a slow connection opens and before an enqueue', async (t) => {
  const client = new Codex()
  t.after(() => client.stop())
  let fire = false,
    grant = true,
    ready
  client.connection = () =>
    new Promise((resolve) => {
      ready = () =>
        resolve(() => {
          fire = true
        })
    })
  const request = client.enqueue(id, randomUUID(), 'fixture', () => grant)
  grant = false
  ready()
  await assert.rejects(request, (err) => err.code === 'restricted')
  assert(!fire)
})
test('abandoned replacement cannot invalidate the current phone', async (t) => {
  const f = await fixture()
  t.after(() => f.relay.close())
  const { post, device } = await paired(f)
  const { invite } = await f.admin('invite')
  const token = new URL(invite.url).hash.slice(6).split('.')[0]
  const check = await post('/api/pair', { token, label: 'replacement' })
  const { devices } = await f.admin('decide', {
    id: check.id,
    approve: true,
    write: true,
  })
  assert.equal(devices.length, 2)
  await f.admin('revoke', { id: devices.at(-1).id })
  assert.equal((await post('/api/check', { id: check.id })).status, 410)
  assert.equal((await post('/api/list')).status, 200)
  const active = (await f.admin('state')).devices
  assert.deepEqual(
    active.map((d) => d.id),
    [device.id],
  )
})

test('usage exposes only validated windows and shares pending reads', async () => {
  const c = new Codex()
  let calls = 0
  c.call = async (method, params) => {
    calls++
    assert.equal(method, 'account/rateLimits/read')
    assert.equal(params.excludeResetCreditDetails, true)
    return {
      accountId: 'private',
      rateLimitsByLimitId: {
        codex: {
          credits: { balance: 'private' },
          primary: {
            usedPercent: 27,
            windowDurationMins: 300,
            resetsAt: 1888888888,
          },
          secondary: { usedPercent: 102, resetsAt: 'private' },
        },
      },
    }
  }
  const [a, b] = await Promise.all([c.usage(), c.usage()])
  assert.equal(calls, 1)
  assert.equal(a, b)
  assert.deepEqual(a, {
    windows: [
      { remaining: 73, minutes: 300, reset: 1888888888000 },
      { remaining: 0, minutes: null, reset: null },
    ],
    checked: a.checked,
  })
  const old = new Codex()
  old.call = async () => ({
    rateLimits: { primary: { usedPercent: 'private' } },
  })
  await assert.rejects(old.usage(), /暂未提供/)
})
test('stale quota connection recovers independently of conversations and closes on stop', async () => {
  const c = new Codex()
  let reads = 0,
    workers = 0,
    closed = 0
  c.call = async () => {
    reads++
    throw Error('private')
  }
  c.newUsageWorker = () => {
    workers++
    return {
      stop: () => closed++,
      call: async () => ({
        rateLimitsByLimitId: { codex: {} },
        rateLimits: { secondary: { usedPercent: 34, windowDurationMins: 10080 } },
      }),
    }
  }
  const [a, b] = await Promise.all([c.usage(), c.usage()])
  assert.equal(a, b)
  assert.equal(a.windows[0].remaining, 66)
  c.cache.clear()
  await c.usage()
  assert.deepEqual([reads, workers, closed], [1, 1, 0])
  assert(!c.stopped)
  c.stop()
  assert.equal(closed, 1)
  await assert.rejects(c.usage())
})
test('usage retry never returns provider details', async () => {
  const c = new Codex()
  c.call = async () => {
    throw Error('private')
  }
  c.newUsageWorker = () => ({ stop() {}, call: c.call })
  await assert.rejects(
    c.usage(),
    (e) => e.code === 'usage_unavailable' && !e.message.includes('private'),
  )
  assert.equal(c.usageWorker, null)
})
test('usage requires explicit device permission even while requests are pending', async (t) => {
  const f = await fixture()
  t.after(() => f.relay.close())
  const {
    post,
    device: { id },
  } = await paired(f, false)
  assert.equal((await post('/api/usage')).status, 403)
  await f.admin('permission', { id, usage: true })
  f.codex.usage = async () => ({ windows: [] })
  assert.equal((await post('/api/usage')).status, 200)
  f.codex.usage = async () => {
    await f.admin('permission', { id, usage: false })
    return { windows: [] }
  }
  assert.equal((await post('/api/usage')).status, 403)
})
