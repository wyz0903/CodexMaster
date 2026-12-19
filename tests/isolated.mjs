/* Integration test: two real Codex processes, disposable CODEX_HOME and a localhost mock model.
 * No existing thread, user account, external model or tool execution is used.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { Codex } from '../server/codex.mjs'

mkdirSync('.work', { recursive: true })
const cwd = mkdtempSync(resolve('.work/sandbox-'))
let count = 0,
  first
const requests = []
const http = createServer(async (req, res) => {
  let payload = ''
  for await (const chunk of req) payload += chunk
  if (payload) requests.push(JSON.parse(payload))
  if (!req.url.endsWith('/responses')) {
    res.writeHead(404)
    res.end()
    return
  }
  const i = ++count,
    response = { id: 'resp_' + i, object: 'response', status: 'completed', model: 'dummy' }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  function emit(type, fields) {
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n')
  }
  emit('response.created', { response: { ...response, status: 'in_progress' } })
  if (i === 1) await new Promise((done) => (first = done))
  const item = {
    id: 'msg_' + i,
    type: 'message',
    role: 'assistant',
    phase: 'final_answer',
    status: 'completed',
    content: [{ type: 'output_text', text: '已收到 ' + i, annotations: [] }],
  }
  emit('response.output_item.added', {
    output_index: 0,
    item: { ...item, status: 'in_progress', content: [] },
  })
  emit('response.output_text.delta', {
    output_index: 0,
    content_index: 0,
    item_id: item.id,
    delta: item.content[0].text,
  })
  emit('response.output_item.done', { output_index: 0, item })
  emit('response.completed', { response: { ...response, output: [item] } })
  res.end()
})
await new Promise((done) => http.listen(0, '127.0.0.1', done))
const exe = process.env.CM_CODEX || 'codex.exe'
const opts = {
  exe,
  cwd,
  env: {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    USERPROFILE: cwd,
    LOCALAPPDATA: cwd,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    CODEX_HOME: cwd,
    NO_PROXY: '127.0.0.1,localhost',
  },
  args: [
    'app-server',
    '--stdio',
    '-c',
    'model_provider="dummy"',
    '-c',
    'model_providers.dummy.name="demo"',
    '-c',
    'model_providers.dummy.base_url="http://127.0.0.1:' + http.address().port + '/v1"',
    '-c',
    'model_providers.dummy.wire_api="responses"',
    '-c',
    'model="dummy"',
  ],
}
const p = spawn(exe, opts.args, {
  cwd,
  env: opts.env,
  stdio: ['pipe', 'pipe', 'ignore'],
  windowsHide: true,
})
const lines = createInterface({ input: p.stdout })
const send = (id, method, params) => p.stdin.write(JSON.stringify({ id, method, params }) + '\n')
const c = new Codex(opts)
const text = '  保留原文 👋\n  const x = "你好"  \n\n'
const client = randomUUID()
let session,
  finished = 0,
  failed,
  seen = false
async function until(test, ms = 12000) {
  const stop = Date.now() + ms
  while (!test() && Date.now() < stop) {
    if (failed) throw failed
    await delay(150)
  }
  return test()
}
try {
  p.on('error', (e) => (failed = e))
  lines.on('line', (line) => {
    const m = JSON.parse(line)
    if (m.error) failed = Error('Test RPC error: ' + m.error.code)
    if (m.id === 1) {
      send(undefined, 'initialized', {})
      send(2, 'thread/start', { cwd, sandbox: 'read-only', approvalPolicy: 'never' })
    }
    if (m.id === 2) {
      session = m.result.thread.id
      send(3, 'turn/start', { threadId: session, input: [{ type: 'text', text: '测试' }] })
    }
    if (m.method === 'turn/completed') {
      finished++
      console.log('Test turn', finished, m.params.turn.status)
    }
    if (
      m.method === 'item/completed' &&
      m.params.item?.type === 'userMessage' &&
      m.params.item.content[0]?.text === text
    )
      seen = true
  })
  send(1, 'initialize', { clientInfo: { name: 'cm_test', version: '1.0' } })
  assert.ok(await until(() => !!first), 'Mock model not contacted')
  const qid = await c.enqueue(session, client, text),
    q = await c.queue(session)
  assert.equal(q[0]?.text, text)
  assert.equal(q[0]?.id, qid)
  assert.equal(count, 1)
  assert.equal(finished, 0)
  console.log('Queue verified during active turn. No interruption.')
  first()
  assert.ok(
    await until(() => finished >= 2, 16000),
    'Desktop-like process did not consume queue within 16s',
  )
  await delay(350)
  const page = await c.history(session)
  const user = page.messages.find((m) => m.text === text)
  console.log(
    'History:',
    page.messages.map((m) => m.role),
    'clientId matched:',
    user?.clientId === client,
    'visible user event:',
    seen,
  )
  assert.ok(user, 'No exact text in history')
  assert.ok(page.messages.some((m) => m.text === '已收到 2'))
  assert.equal(user.clientId, client)
  assert.equal(seen, true)
  console.log('Original process received message intact and generated follow-up.')
  await c.enqueue(session, randomUUID(), '空闲时发送')
  assert.ok(await until(() => finished >= 3, 10000))
  console.log('Idle follow-up processed')
  const available = await c.models()
  const option = available.find((m) => m.efforts.includes('high') && m.efforts.includes('medium'))
  assert.ok(option)
  assert.equal((await c.preferences(session)).editable, false)
  await assert.rejects(c.configure(session, option.model, 'high'), /桌面/)
  const mobile = await c.createMobile(
    session,
    '独立手机任务',
    randomUUID(),
    option.model,
    'medium',
    () => true,
  )
  assert.ok(await until(() => requests.length >= 4))
  assert.equal(requests[3].model, option.model)
  assert.equal(requests[3].reasoning.effort, 'medium')
  await delay(1200)
  const changed = available.find((m) => m.model !== option.model && m.efforts.includes('high')) || option
  await c.configure(mobile.id, changed.model, 'high')
  await c.enqueue(mobile.id, randomUUID(), '调整下一轮')
  assert.ok(await until(() => requests.length >= 5))
  assert.equal(requests[4].model, changed.model)
  assert.equal(requests[4].reasoning.effort, 'high')
  assert.equal(finished, 3)
  console.log(
    'Phone-created thread: model + reasoning applied on first and queued follow-up requests. Desktop unchanged.',
  )
} finally {
  if (first) first()
  c.stop()
  p.stdin.destroy()
  p.stdout.destroy()
  p.kill()
  http.close()
  http.closeAllConnections()
}
