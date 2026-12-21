import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { win32 } from 'node:path'
import pkg from '../package.json' with { type: 'json' }

export class Fault extends Error {
  constructor(message, status = 503, code = 'unavailable') {
    super(message)
    this.status = status
    this.code = code
  }
}
const allowed = new Set([
  'account/rateLimits/read',
  'model/list',
  'thread/list',
  'thread/read',
  'thread/items/list',
  'thread/turns/list',
  'thread/queue/list',
  'thread/queue/add',
])
const unavailable = () => new Fault('无法连接本机 Codex，请检查安装及登录状态。')

// Existing desktop sessions only use the read/queue allowlist. A fresh worker
// may start a new phone conversation, never resume or take over a desktop task.
export class Codex {
  constructor({
    exe = process.env.CM_CODEX || 'codex',
    env = process.env,
    cwd = process.cwd(),
    args = ['app-server', '--stdio'],
    timeoutMs = 18000,
  } = {}) {
    this.exe = exe
    this.env = env
    this.cwd = cwd
    this.args = args
    this.timeoutMs = timeoutMs
    this.seq = 0
    this.cache = new Map()
    this.hosts = new Map()
  }
  async connection() {
    if (typeof this.exe === 'function') {
      this.resolving ??= this.exe()
      this.exe = await this.resolving
    }
    if (this.stopped) throw unavailable()
    if (this.ready) return this.ready
    if (this.retryAt > Date.now()) throw unavailable()
    const env = { ...this.env }
    for (const k of Object.keys(env))
      if (k.startsWith('CM_') || k === 'CODEX_THREAD_ID' || k === 'CODEX_TURN_ID') delete env[k]
    const child = spawn(this.exe, this.args, {
      env,
      cwd: this.cwd,
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const pending = new Map()
    const close = () => {
      if (this.child !== child) return
      this.cache.clear()
      this.ready = null
      this.child = null
      this.retryAt = Date.now() + 2500
      for (const call of pending.values()) call.reject(unavailable())
      pending.clear()
      child.stdin.destroy()
      child.stdout.destroy()
      if (child.exitCode === null) child.kill()
    }
    this.child = child
    child.on('error', close).on('exit', close)
    child.stdin.on('error', close)
    child.stdout.on('error', close)
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      if (msg.method) {
        if (msg.id != null) {
          // This headless client never grants requests on behalf of a user.
          const response = /\/(commandExecution|fileChange)\/requestApproval$/.test(msg.method)
            ? { result: { decision: 'decline' } }
            : {
                error: {
                  code: -32601,
                  message: 'Interactive request unavailable',
                },
              }
          child.stdin.write(JSON.stringify({ id: msg.id, ...response }) + '\n')
        }
        return
      }
      if (!pending.has(msg.id)) return
      const call = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) {
        const err = new Fault('Codex 无法执行该请求，请检查会话及客户端版本。', 502, 'rpc')
        err.rpc = msg.error.code
        err.legacy = /unsupported|not supported|paginated|legacy|pagination/i.test(
          msg.error.message || '',
        )
        call.reject(err)
      } else call.resolve(msg.result)
    })
    const write = (method, params, id) =>
      child.stdin.write(JSON.stringify({ method, params, id }) + '\n')
    const rpc = (method, params) =>
      new Promise((resolve, reject) => {
        if (this.child !== child) return reject(unavailable())
        if (pending.size >= 20) return reject(new Fault('请求过多，请稍后再试。'))
        const id = ++this.seq
        // A slow request must never tear down another active turn on this worker.
        const timer = setTimeout(
          () => {
            pending.delete(id)
            reject(new Fault('Codex 响应超时，请稍后再试。', 504, 'timeout'))
          },
          method === 'account/rateLimits/read' ? Math.min(this.timeoutMs, 7500) : this.timeoutMs,
        )
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer)
            resolve(v)
          },
          reject: (e) => {
            clearTimeout(timer)
            reject(e)
          },
        })
        write(method, params, id)
      })
    this.ready = rpc('initialize', {
      clientInfo: {
        name: 'codexmaster',
        title: 'CodexMaster',
        version: pkg.version,
      },
      capabilities: { experimentalApi: true },
    })
      .then(() => {
        write('initialized', {})
        return rpc
      })
      .catch((e) => {
        close()
        throw e
      })
    return this.ready
  }
  stop() {
    this.stopped = true
    this.usageWorker?.stop()
    this.usageWorker = null
    this.cache.clear()
    for (const { worker } of this.hosts.values()) worker?.stop()
    this.hosts.clear()
    this.child?.stdin.destroy()
    this.child?.stdout.destroy()
    this.child?.kill()
  }
  async call(method, params, authorized) {
    if (!allowed.has(method)) throw new Error('Forbidden RPC')
    const rpc = await this.connection()
    if (authorized && !authorized()) throw new Fault('授权已变更。', 403, 'restricted')
    return rpc(method, params)
  }
  memo(key, ttl, make) {
    const existing = this.cache.get(key)
    if (existing && existing.until > Date.now()) return existing.value
    if (!existing && this.cache.size >= 48) this.cache.delete(this.cache.keys().next().value)
    // Share pending calls, including those that take longer than the response TTL.
    const record = { until: Infinity }
    record.value = Promise.resolve()
      .then(make)
      .then(
        (value) => {
          record.until = Date.now() + ttl
          return value
        },
        (error) => {
          if (this.cache.get(key) === record) this.cache.delete(key)
          throw error
        },
      )
    this.cache.set(key, record)
    return record.value
  }
  newUsageWorker() {
    return new Codex({
      exe: this.exe,
      args: this.args,
      cwd: this.cwd,
      env: this.env,
      timeoutMs: 7500,
    })
  }
  async usage() {
    return this.memo('usage', 30000, async () => {
      if (this.stopped) throw unavailable()
      const read = async (worker) => {
        const response = await worker.call('account/rateLimits/read', {
          excludeResetCreditDetails: true,
        })
        for (const limits of [response?.rateLimitsByLimitId?.codex, response?.rateLimits]) {
          const windows = [limits?.primary, limits?.secondary]
            .filter((w) => Number.isFinite(w?.usedPercent) && w.usedPercent >= 0)
            .map(({ usedPercent, windowDurationMins: minutes, resetsAt }) => ({
              remaining: Math.max(0, 100 - Math.ceil(usedPercent)),
              minutes: Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null,
              reset:
                Number.isSafeInteger(resetsAt) && resetsAt > 0 && resetsAt < 8640000000000
                  ? resetsAt * 1000
                  : null,
            }))
          if (windows.length) return { windows, checked: Date.now() }
        }
        throw new Fault('此账户暂未提供可显示的额度。', 503, 'usage_empty')
      }
      try {
        return await read(this.usageWorker || this)
      } catch (error) {
        if (this.stopped) throw unavailable()
        if (error.code === 'usage_empty') throw error
        // A long-lived app-server may have an expired login. Reopen only the
        // usage reader, keeping live conversations and pending messages intact.
        this.usageWorker?.stop()
        this.usageWorker = this.newUsageWorker()
        try {
          return await read(this.usageWorker)
        } catch (retry) {
          this.usageWorker?.stop()
          this.usageWorker = null
          if (retry.code === 'usage_empty') throw retry
          if (retry.code === 'timeout')
            throw new Fault('额度查询超时，请检查电脑网络。', 504, 'timeout')
          throw new Fault(
            '额度暂不可用，请检查电脑上的 Codex 登录和网络。',
            503,
            'usage_unavailable',
          )
        }
      }
    })
  }
  async models() {
    return this.memo('models', 60000, async () => {
      const { data } = await this.call('model/list', {
        limit: 100,
        includeHidden: false,
      })
      return data
        .filter((m) => m.model && !m.hidden)
        .map((m) => ({
          model: m.model,
          label: m.displayName || m.model,
          efforts: (m.supportedReasoningEfforts || []).map((x) => x.reasoningEffort),
          defaultEffort: m.defaultReasoningEffort,
          preferred: m.isDefault,
        }))
    })
  }
  async validate(model, effort) {
    if (!model && !effort) return {}
    const entry = (await this.models()).find((m) => m.model === model)
    if (!entry || (effort && !entry.efforts.includes(effort)))
      throw new Fault('模型或思考强度不可用，请刷新列表。', 400, 'model')
    return { model: entry.model, effort: effort || entry.defaultEffort }
  }
  hosted(id) {
    const session = this.hosts.get(id)
    return session?.worker?.child ? session.settings : null
  }
  async preferences(threadId) {
    const live = this.hosted(threadId)
    if (live) return { ...live, editable: true }
    const { thread } = await this.call('thread/read', {
      threadId,
      includeTurns: false,
    })
    if (thread?.id !== threadId || thread.ephemeral) throw new Fault('此会话不可用。', 404)
    return {
      model: thread.model,
      effort: thread.reasoningEffort,
      editable: false,
    }
  }
  async configure(threadId, model, effort, authorized = () => true) {
    const options = await this.validate(model, effort)
    const host = this.hosts.get(threadId)
    if (!authorized() || !this.hosted(threadId) || !options.model)
      throw new Fault('此会话跟随桌面端设置。', 409)
    await host.rpc('thread/settings/update', { threadId, ...options })
    host.settings = options
    return { ...options, editable: true }
  }
  async createMobile(base, text, clientId, model, effort, canStart) {
    const options = await this.validate(model, effort)
    const { thread } = await this.call('thread/read', {
      threadId: base,
      includeTurns: false,
    })
    if (thread.id !== base || !thread.cwd || thread.ephemeral)
      throw new Fault('无法打开所选项目。', 400)
    const worker = new Codex({
      exe: this.exe,
      env: this.env,
      cwd: thread.cwd,
      args: this.args,
    })
    try {
      const rpc = await worker.connection()
      if (!canStart()) throw new Fault('授权已变更。', 403)
      const res = await rpc('thread/start', {
        cwd: thread.cwd,
        model: options.model,
      })
      const id = res.thread.id
      if (!id || id === base || !canStart()) throw new Fault('无法创建会话。', 403)
      await rpc('turn/start', {
        threadId: id,
        clientUserMessageId: clientId,
        input: [{ type: 'text', text, text_elements: [] }],
        ...options,
      })
      const settings = {
        model: options.model || res.model,
        effort: options.effort || res.reasoningEffort,
      }
      this.hosts.set(id, { worker, rpc, settings })
      worker.child?.once('exit', () => this.hosts.delete(id))
      return {
        ...summary(res.thread),
        title: text.trim().split('\n')[0].slice(0, 90),
        updated: Date.now(),
      }
    } catch (e) {
      worker.stop()
      throw e
    }
  }
  list(query = '', cursor = null) {
    return this.memo('list:' + JSON.stringify([query, cursor]), 2500, async () => {
      const res = await this.call('thread/list', {
        limit: 50,
        sortKey: 'updated_at',
        archived: false,
        searchTerm: query || null,
        cursor,
      })
      return {
        threads: res.data.filter((t) => !t.ephemeral).map(summary),
        cursor: res.nextCursor || null,
      }
    })
  }
  async info(threadId) {
    const { thread } = await this.call('thread/read', {
      threadId,
      includeTurns: false,
    })
    if (thread?.id !== threadId || thread.ephemeral) throw new Fault('此会话不可用。', 404)
    return summary(thread)
  }
  async page(threadId, cursor = null) {
    const read = async (cursor) => {
      let entries = [],
        next = null
      try {
        if (cursor?.startsWith('turn:')) throw { legacy: true }
        const r = await this.call('thread/items/list', {
          threadId,
          cursor,
          limit: 48,
          sortDirection: 'desc',
          deferImages: true,
          deferOutput: { commandExecution: true, mcpToolCall: true },
        })
        entries = r.data
        next = r.nextCursor || null
      } catch (e) {
        if (!e.legacy && e.rpc !== -32601) throw e
        const r = await this.call('thread/turns/list', {
          threadId,
          cursor: cursor?.slice(5) || null,
          limit: 3,
          sortDirection: 'desc',
          itemsView: 'full',
        })
        entries = r.data.flatMap((t) =>
          [...t.items].reverse().map((item) => ({
            item,
            turnId: t.id,
            startedAtMs: t.startedAt * 1000,
          })),
        )
        if (r.nextCursor) next = 'turn:' + r.nextCursor
      }
      const messages = []
      for (let i = entries.length - 1; i >= 0; i--) {
        const message = visible(entries[i])
        if (message) messages.push(message)
      }
      return { messages, cursor: next !== cursor ? next : null }
    }
    const load = async () => {
      let page = await read(cursor)
      // Long tool runs can fill an entire page with non-text events.
      for (let i = 0; !page.messages.length && page.cursor && i < 4; i++)
        page = await read(page.cursor)
      return page
    }
    return cursor ? load() : this.memo('page:' + threadId, 1500, load)
  }
  async history(threadId, cursor = null) {
    if (cursor) return this.page(threadId, cursor)
    const [page, queue] = await Promise.all([
      this.page(threadId),
      this.queue(threadId).catch(() => null),
    ])
    return { ...page, queue }
  }
  async queue(threadId) {
    return this.memo('queue:' + threadId, 1500, async () => {
      const r = await this.call('thread/queue/list', { threadId, limit: 100 })
      return r.data
        .map((q) => ({
          id: q.id,
          clientId: q.clientUserMessageId,
          text: displayInput(q.input).text,
        }))
        .filter((q) => q.text)
    })
  }
  async enqueue(threadId, id, text, authorized) {
    // Same queue RPC as codex queue. No shell interpolation and no resume.
    const r = await this.call(
      'thread/queue/add',
      {
        threadId,
        clientUserMessageId: id,
        input: [{ type: 'text', text, text_elements: [] }],
      },
      authorized,
    )
    this.cache.delete('queue:' + threadId)
    this.cache.delete('page:' + threadId)
    const q = r.queuedSubmission
    if (!q || q.clientUserMessageId !== id || asText(q.input) !== text)
      throw new Fault('入队回执不一致，请核对桌面端。')
    return q.id
  }
}
function asText(content) {
  return (content || [])
    .filter((v) => v.type === 'text')
    .map((v) => v.text)
    .join('')
}
// The desktop client saves inline question answers as a user message. Recognize
// only complete envelopes. Never rewrite a quotation, a code block or a send RPC.
const replyStart = '<send_user_message_question_reply>'
const replyEnd = '</send_user_message_question_reply>'
function displayInput(content) {
  const text = asText(content)
  const raw = text.trim()
  if (!raw.startsWith(replyStart) || !raw.endsWith(replyEnd)) return { text }
  try {
    const items = JSON.parse(raw.slice(replyStart.length, -replyEnd.length))
    if (!Array.isArray(items) || !items.length) return { text }
    for (const item of items) {
      if (
        typeof item?.question !== 'string' ||
        typeof item.answer !== 'string' ||
        typeof item.questionItemId !== 'string'
      )
        return { text }
      const id = JSON.parse(item.questionItemId)
      if (!Array.isArray(id) || id[0] !== 'request_user_input_async') return { text }
    }
    return {
      text: items.map(({ question, answer }) => '问　' + question + '\n答　' + answer).join('\n\n'),
      preview: items
        .map(({ answer }) => answer)
        .join(' · ')
        .slice(0, 140),
    }
  } catch {
    return { text }
  }
}
export function visible({ item: i, turnId, startedAtMs, completedAtMs }) {
  if (!i || !i.id || i.moderation?.moderated) return null
  const common = {
    id: turnId + ':' + i.id,
    time: startedAtMs || completedAtMs || null,
  }
  if (i.type === 'userMessage') {
    const body = displayInput(i.content)
    return body.text ? { ...common, role: 'user', ...body, clientId: i.clientId || null } : null
  }
  if (
    i.type === 'agentMessage' &&
    i.text &&
    (!i.phase || ['commentary', 'final_answer'].includes(i.phase))
  )
    return {
      ...common,
      role: 'agent',
      text: i.text,
      phase: i.phase || 'final_answer',
    }
  return null
}
function summary(t) {
  return {
    id: t.id,
    title: (t.name || t.preview || '未命名会话').trim().split('\n')[0].slice(0, 100),
    project: win32.basename(t.cwd || '') || '本地项目',
    updated: t.updatedAt * 1000,
  }
}
