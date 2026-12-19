import { render } from 'preact'
import { useState, useEffect, useRef, useMemo, useLayoutEffect } from 'preact/hooks'
import { md } from './markdown'
import { Actions, Recover, describeModel } from './actions'
import { useHistory } from './history'
import { memo } from 'preact/compat'
import {
  ArrowUp,
  ArrowLeft,
  ArrowDown,
  Bell,
  Clock3,
  Code2,
  Eye,
  Folder,
  Link2,
  LockKeyhole,
  Plus,
  Search,
  SlidersHorizontal,
  X,
  Monitor,
  RefreshCw,
  ScanLine,
  Settings2,
  Unplug,
  Inbox,
  Palette,
  QrCode,
} from 'lucide-preact'
import { local, native, bridge, api, time, forget } from './api'
import { Logo, SearchBar, CopyButton, ErrorBox, Theme, Disconnect, usePoll } from './common'
import { Admin } from './admin'
import './style.css'

const preview = local && location.search.includes('preview')
function snippet(value = '') {
  return value
    .split(/\n| {2,}/)
    .filter((t) => !/^\s*(?:\||```|~~~)/.test(t))
    .join(' ')
    .replace(/!?(?:\[([^\]]*)\])\([^)]+\)/g, '$1')
    .split(/\s+\|[- :|]{3,}|\s+\|\s+[^|]+\s+\||```/)[0]
    .replace(/[#*`|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
const readId = (t) => localStorage.getItem('cm.read.' + t)
const mark = (thread, id) => {
  if (id) localStorage.setItem('cm.read.' + thread, id)
}
const savedUrl = location.hash.startsWith('#join=') ? location.href : ''
if (savedUrl && !native) history.replaceState(null, '', location.pathname + location.search)
function Pair({ done, reason, cancel }) {
  const [pending, set] = useState(null),
    [url, input] = useState(savedUrl),
    [busy, wait] = useState(false),
    [error, err] = useState(reason || ''),
    [paste, show] = useState(!native)
  async function start(scan) {
    err('')
    wait(true)
    try {
      const value = scan ? (await bridge('scan')).url : url.trim()
      if (!value) return
      let result
      if (native) result = await bridge('connect', { url: value })
      else {
        const u = new URL(value)
        if (u.origin !== location.origin || !u.hash.startsWith('#join='))
          throw new Error('请打开电脑生成的当前配对链接。')
        result = await api('pair', { token: u.hash.slice(6).split('.')[0], label: '手机浏览器' })
      }
      set(result)
    } catch (e) {
      err(e.message)
    } finally {
      wait(false)
    }
  }
  usePoll(
    async (off) => {
      try {
        const r = await api('check', { id: pending.id })
        if (off() || r.waiting) return
        if (r.denied) {
          err('电脑已拒绝请求。')
          set(null)
          return
        }
        if (!native) localStorage.setItem('cm.key', r.key)
        done()
      } catch (e) {
        if (!off()) {
          err(e.message)
          set(null)
        }
      }
    },
    1400,
    [pending?.id],
    !!pending,
  )
  return (
    <div class="mobile welcome">
      <div class="mobileHead">
        {cancel && (
          <button class="icon" aria-label="取消重新配对" onClick={cancel}>
            <ArrowLeft size={18} />
          </button>
        )}
        <Logo />
        <span class="grow" />
        <Theme compact />
      </div>
      <div class="pairBody">
        <div class="pairInner">
          {pending ? (
            <>
              <Monitor class="pairIcon" size={34} />
              <h1>在电脑上确认</h1>
              <p>核对 {pending.name} 控制台上的配对数字。</p>
              <div class="verification">{pending.code}</div>
              <button class="btn full" onClick={() => set(null)}>
                返回
              </button>
            </>
          ) : (
            <>
              <QrCode class="pairIcon" size={36} />
              <h1>{cancel ? '重新连接电脑' : '连接你的电脑'}</h1>
              <p class="pairHelp">
                在电脑端开启转发并生成配对码。手机和电脑可连接同一 Wi-Fi 或手机热点。
                {cancel && '配对成功前，保留原连接。'}
              </p>
              <ErrorBox text={error} />
              {native && (
                <button class="btn primary full" disabled={busy} onClick={() => start(true)}>
                  <ScanLine size={19} />
                  扫码配对
                </button>
              )}
              {paste ? (
                <div class="manual">
                  <input
                    type="password"
                    autoComplete="off"
                    spellcheck={false}
                    placeholder="粘贴电脑生成的配对链接"
                    value={url}
                    onInput={(e) => input(e.target.value)}
                  />
                  <button
                    class={'btn full ' + (native ? '' : 'primary')}
                    disabled={busy || !url.trim()}
                    onClick={() => start(false)}
                  >
                    请求配对
                  </button>
                </div>
              ) : (
                <button class="link more" onClick={() => show(true)}>
                  <Link2 size={16} />
                  使用配对链接
                </button>
              )}
            </>
          )}
        </div>
      </div>
      <div class="footer row middle">
        <LockKeyhole size={14} />
        局域网加密连接 · 仅同步已共享的会话
      </div>
    </div>
  )
}
const Message = memo(
  function Message({ m }) {
    const [raw, toggle] = useState(false)
    const user = m.role === 'user'
    const html = useMemo(() => (!user && !raw ? md.render(m.text) : ''), [m.text, raw, user])
    return (
      <article class={user ? 'out' : 'in'}>
        <div class="by row">
          {user ? (
            '我'
          ) : (
            <>
              <img src="/icon192.png" alt="" />
              Codex {m.phase === 'commentary' && <span>进度</span>}
            </>
          )}
          <small class="grow">{time(m.time)}</small>
          {!user && (
            <button
              class={'action ' + (raw ? 'accent' : '')}
              onClick={() => toggle(!raw)}
              aria-label={raw ? '显示排版' : '显示原文'}
            >
              {raw ? <Eye size={16} /> : <Code2 size={16} />}
            </button>
          )}
          <CopyButton text={m.text} />
        </div>
        {user || raw ? (
          <div class="text">{m.text}</div>
        ) : (
          <div class="markdown" dangerouslySetInnerHTML={{ __html: html }} />
        )}
      </article>
    )
  },
  (old, next) => old.m === next.m,
)
function Chat({ t, back, invalid, canWrite, repair, draft }) {
  const [model, openModel] = useState(false),
    [preferences, info] = useState(null)
  const reloadModel = usePoll(
    async (off) => {
      try {
        const result = await api('models', { thread: t.id })
        if (!off()) info(result)
      } catch {
        if (!off()) info((prev) => (prev ? { ...prev, editable: false } : { error: true }))
      }
    },
    30000,
    [t.id],
    !model,
  )
  const [rows, set] = useState([]),
    [pending, queue] = useState([]),
    [text, input] = useState(draft.current.get(t.id) || '')
  const [loading, load] = useState(true),
    [sending, busy] = useState(false),
    [write, permit] = useState(canWrite)
  const [error, err] = useState(''),
    [sendErr, warn] = useState(''),
    [bottom, jump] = useState(true),
    [qerr, noQueue] = useState(false)
  const scroll = useRef(),
    box = useRef(),
    stick = useRef(true),
    last = useRef(''),
    sent = useRef(null),
    revision = useRef(null)
  const older = useHistory({
    thread: t.id,
    scroll,
    rows,
    set,
    loading,
    pending,
    stick,
    jump,
    back,
    invalid,
  })
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  const refresh = usePoll(
    async (off) => {
      try {
        const data = await api('history', { thread: t.id, revision: revision.current })
        if (off()) return
        if (data.unchanged) {
          err('')
          return
        }
        if (preferences?.error) reloadModel()
        revision.current = data.revision
        const list = data.messages
        if (list.length) {
          const newest = list.at(-1)
          mark(t.id, newest.id)
          if (last.current !== newest.id || last.currentText !== newest.text) {
            const overlap = last.current && list.some((m) => m.id === last.current)
            if (!overlap) {
              older.reset(data.cursor)
              set(list)
            } else set((old) => [...old.filter((m) => !list.some((x) => m.id === x.id)), ...list])
            last.current = newest.id
            last.currentText = newest.text
          }
        } else if (!last.current) older.reset(data.cursor)
        if (data.queue) {
          queue(data.queue)
          noQueue(false)
        } else noQueue(true)
        permit(data.write)
        err('')
        load(false)
      } catch (e) {
        if (off()) return
        if (e.code === 'unauthorized') invalid(e.message)
        else if (e.code === 'unshared') back()
        else err(e.message)
      }
    },
    2200,
    [t.id],
    !sending,
  )
  useLayoutEffect(() => {
    if (box.current) {
      box.current.style.height = 'auto'
      box.current.style.height = Math.min(152, box.current.scrollHeight) + 'px'
    }
    if (stick.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [text])
  async function send() {
    if (!text.trim() || sending || !write) return
    const payload =
      sent.current?.text === text ? sent.current : { id: crypto.randomUUID(), text, thread: t.id }
    sent.current = payload
    warn('')
    busy(true)
    try {
      const r = await api('send', payload)
      if (!alive.current) return
      if (r.state === 'queued') {
        revision.current = null
        queue((prev) => [
          ...prev.filter((m) => m.clientId !== payload.id),
          { ...payload, id: r.qid, clientId: payload.id },
        ])
        draft.current.delete(t.id)
        input('')
        sent.current = null
        stick.current = true
      } else if (r.state === 'failed') {
        sent.current = null
        warn('Codex 拒绝了入队请求。请检查会话和版本。')
      } else warn('未能确认是否入队，请先在电脑核对。不会自动重发。')
    } catch (e) {
      if (e.code === 'unauthorized') invalid(e.message)
      else warn(e.message + ' 请核对队列，再使用原文重试。')
    } finally {
      busy(false)
    }
  }
  const shown = pending.filter((q) => !rows.some((r) => r.clientId && r.clientId === q.clientId))
  return (
    <div class="mobile chat">
      <div class="chathead row">
        <button disabled={sending} aria-label="返回会话" class="icon" onClick={back}>
          <ArrowLeft size={22} />
        </button>
        <div class="grow">
          <div class="title">{t.title}</div>
          <small class="modelLine">
            <span class="modelSummary">
              {preferences
                ? preferences.error
                  ? '模型信息暂不可用'
                  : describeModel(preferences)
                : '正在读取模型…'}
            </span>
            <span class="projectHint">{t.project}</span>
          </small>
        </div>
        {!preview && write && preferences?.editable && (
          <button class="icon" onClick={() => openModel(true)} aria-label="模型与思考强度">
            <SlidersHorizontal size={19} />
          </button>
        )}
      </div>
      {model && (
        <Actions initial="model" close={() => openModel(false)} thread={t} onConfigured={info} />
      )}
      <Recover error={error} retry={refresh} repair={repair} />
      <div ref={scroll} class="timeline" onScroll={(e) => older.position(e.currentTarget)}>
        <div class="historyEdge" role="status">
          {older.problem ? (
            <button class="link" onClick={older.retry}>
              {older.problem}
            </button>
          ) : older.reading ? (
            <span>正在读取更早的消息…</span>
          ) : null}
        </div>
        {!rows.length && !error && <div class="empty">{loading ? '正在同步消息…' : '暂无文本消息'}</div>}
        {rows.map((m) => (
          <Message key={m.id} m={m} />
        ))}
      </div>
      {!bottom && (
        <button
          class="down"
          aria-label="回到底部"
          onClick={() => {
            scroll.current.scrollTop = scroll.current.scrollHeight
          }}
        >
          <ArrowDown size={18} />
        </button>
      )}
      <div class="composer">
        {!!shown.length && (
          <div class="queued">
            {shown.map((q) => (
              <div key={q.id}>
                <Clock3 size={14} />
                <b>已排队</b>
                <span>{q.text}</span>
              </div>
            ))}
          </div>
        )}
        {qerr && <small>暂时无法读取排队状态</small>}
        <ErrorBox text={sendErr} />
        {write ? (
          <>
            <div class="compose row">
              <textarea
                ref={box}
                rows={1}
                maxLength={50000}
                placeholder="发消息给 Codex"
                value={text}
                disabled={sending}
                onInput={(e) => {
                  const value = e.currentTarget.value
                  draft.current.set(t.id, value)
                  input(value)
                }}
              />
              <button
                class="submit"
                disabled={!text.trim() || sending}
                aria-label="排队发送"
                title="排队发送"
                onClick={send}
              >
                <ArrowUp size={21} />
              </button>
            </div>
          </>
        ) : (
          <div class="readonly">
            <LockKeyhole size={14} />
            {preview ? '电脑预览 · 只读' : '只读模式，请在电脑上开启发送权限'}
          </div>
        )}
      </div>
    </div>
  )
}
function Mobile() {
  const draft = useRef(new Map())
  const [ready, change] = useState(preview || (!native && !!localStorage.getItem('cm.key') && !savedUrl))
  const [init, loading] = useState(native),
    [list, update] = useState([]),
    [write, setWrite] = useState(false),
    [error, err] = useState(''),
    [reason, explain] = useState('')
  const [name, label] = useState(''),
    [query, search] = useState(''),
    [tab, open] = useState('chats'),
    [current, select] = useState(null),
    [unread, filter] = useState(false)
  const [watch, tracking] = useState(false),
    [removing, remove] = useState(false)
  const [more, actions] = useState(false),
    [extended, extend] = useState(false),
    [pairing, repair] = useState(false),
    [searching, find] = useState(false)
  function showThread(t) {
    actions(false)
    open('chats')
    filter(false)
    search('')
    find(false)
    if (!native && !current) history.pushState({}, '', '#chat')
    update((old) => [t, ...old.filter((x) => x.id !== t.id)])
    select(t)
  }
  function paired() {
    draft.current.clear()
    repair(false)
    change(true)
    explain('')
    update([])
    select(null)
    label('')
    extend(false)
    setWrite(false)
    open('chats')
    actions(false)
    search('')
    filter(false)
    err('')
    find(false)
    refresh()
  }
  useEffect(() => {
    if (native)
      bridge('bootstrap')
        .then((r) => {
          change(r.paired)
          tracking(r.watch)
          label(r.name || '')
        })
        .catch((e) => explain(e.message))
        .finally(() => loading(false))
  }, [])
  useLayoutEffect(() => {
    window.cmBack = () => {
      if (pairing) {
        repair(false)
        return true
      }
      if (current) {
        select(null)
        return true
      }
      if (tab !== 'chats') {
        open('chats')
        return true
      }
      return false
    }
    const pop = () => select(null)
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [current, tab, pairing])
  function invalid(why) {
    draft.current.clear()
    forget()
    change(false)
    repair(false)
    extend(false)
    actions(false)
    find(false)
    select(null)
    open('chats')
    explain(why)
    update([])
    label('')
    err('')
    tracking(false)
    remove(false)
    search('')
    filter(false)
  }
  const refresh = usePoll(
    async (off) => {
      try {
        const r = await api('list')
        if (off()) return
        label(r.name)
        setWrite(r.write)
        extend(!!r.extend)
        update(r.threads)
        err('')
      } catch (e) {
        if (!off()) {
          if (e.code === 'unauthorized') invalid(e.message)
          else err(e.message)
        }
      }
    },
    4500,
    [],
    ready && !current && !pairing,
  )
  async function notify() {
    try {
      const r = await bridge('watch', { on: !watch })
      tracking(r.watch)
      err('')
    } catch (e) {
      err(e.message)
    }
  }
  if (init)
    return (
      <div class="loading">
        <Logo />
      </div>
    )
  if (!ready || pairing)
    return <Pair reason={reason} done={paired} cancel={pairing ? () => repair(false) : null} />
  if (current)
    return (
      <Chat
        key={current.id}
        t={current}
        draft={draft}
        canWrite={write}
        repair={() => repair(true)}
        invalid={invalid}
        back={() => {
          if (!native) history.back()
          else select(null)
        }}
      />
    )
  const isNew = (t) => t.role === 'agent' && t.lastId && readId(t.id) !== t.lastId
  const filtered = list.filter(
    (t) =>
      (!unread || isNew(t)) &&
      (t.project + t.title + (t.snippet || '')).toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <div class="mobile home">
      <div class="mobileHead">
        {tab === 'chats' ? (
          <>
            <Logo small />
            <button
              class={'status ' + (error ? 'bad' : '')}
              aria-label="连接设置"
              onClick={() => open('settings')}
            >
              <i class={'dot ' + (!error && name ? 'live' : '')} />
            </button>
            <span class="grow" />
            {!preview && (
              <button class="icon accent" aria-label="添加会话" onClick={() => actions(true)}>
                <Plus size={21} />
              </button>
            )}
            <button class="icon" aria-label="设置" onClick={() => open('settings')}>
              <Settings2 size={19} />
            </button>
          </>
        ) : (
          <>
            <button class="icon" aria-label="会话" onClick={() => open('chats')}>
              <ArrowLeft size={21} />
            </button>
            <h2 class="grow">设置</h2>
            <button class="icon" aria-label="刷新" onClick={refresh}>
              <RefreshCw size={17} />
            </button>
          </>
        )}
      </div>
      {more && (
        <Actions
          close={() => actions(false)}
          threads={list}
          write={write}
          extend={extended}
          reload={refresh}
          created={showThread}
        />
      )}
      <div class="page" key={tab}>
        <Recover error={error} retry={refresh} repair={() => repair(true)} />
        {tab === 'chats' ? (
          <>
            <div class="mobileTools">
              <div class="tabs">
                <button aria-pressed={!unread} onClick={() => filter(false)}>
                  全部会话 <span>{list.length}</span>
                </button>
                <button aria-pressed={unread} onClick={() => filter(true)}>
                  未读 <span>{list.filter(isNew).length}</span>
                </button>
                <span class="grow" />
                <button
                  class="icon"
                  aria-label="搜索"
                  onClick={() => {
                    if (searching) search('')
                    find(!searching)
                  }}
                >
                  {searching ? <X size={17} /> : <Search size={17} />}
                </button>
              </div>
              {searching && <SearchBar value={query} onInput={search} focus />}
            </div>
            {filtered.map((t) => (
              <button
                class={'threadRow ' + (isNew(t) ? 'new' : '')}
                key={t.id}
                onClick={() => {
                  if (!native) history.pushState({}, '', '#chat')
                  select(t)
                }}
              >
                <div class="grow">
                  <div class="row">
                    <div class="title grow">{t.title}</div>
                    <small>{time(t.updated)}</small>
                  </div>
                  <div class="snippet">
                    {t.failed
                      ? '暂时无法同步'
                      : (t.role === 'user' ? '我 · ' : '') + (snippet(t.snippet) || '查看会话')}
                  </div>
                  <div class="row">
                    <small class="project">
                      <Folder size={13} />
                      {t.project}
                    </small>
                    <span class="grow" />
                    {isNew(t) && <i class="dot newDot" aria-label="未读" />}
                  </div>
                </div>
              </button>
            ))}
            {!filtered.length && !error && (
              <div class="empty">
                <Inbox size={31} />
                <b>
                  {!name
                    ? '正在连接…'
                    : !list.length
                      ? '还没有共享的会话'
                      : unread
                        ? '没有未读消息'
                        : '没有搜索结果'}
                </b>
                {!list.length &&
                  name &&
                  (extended ? (
                    <button class="link" onClick={() => actions(true)}>
                      添加会话
                    </button>
                  ) : (
                    <p>在电脑上勾选会话，或授权这台手机自选。</p>
                  ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div class="setting">
              <Monitor size={19} />
              <div class="grow">
                <b>{name || '电脑'}</b>
                <p>{preview ? '电脑预览' : write ? '可查看和排队发送消息' : '只读权限'}</p>
              </div>
            </div>
            <div class="setting">
              <Palette size={19} />
              <b class="grow">外观主题</b>
              <Theme />
            </div>
            {native && (
              <button class="setting" role="switch" aria-checked={watch} onClick={notify}>
                <Bell size={19} />
                <div class="grow">
                  <b>后台消息提醒</b>
                  <p>保持常驻通知，收到新回复时提醒。系统省电策略可能延迟提醒。</p>
                </div>
                <span class={'toggle ' + (watch ? 'yes' : '')} />
              </button>
            )}
            {native && (
              <button class="setting" onClick={() => repair(true)}>
                <ScanLine size={19} />
                <b>重新扫码配对</b>
              </button>
            )}
            {!preview && (
              <div class="remove">
                <button class="btn full red" onClick={() => remove(true)}>
                  <Unplug size={16} />
                  解除配对
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {removing && (
        <Disconnect
          name={name}
          close={() => remove(false)}
          onConfirm={async () => {
            remove(false)
            try {
              await api('unlink')
            } catch {}
            invalid('')
          }}
        />
      )}
    </div>
  )
}
if (preview) document.body.classList.add('preview')
if (!local && !native && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('/sw.js').catch(() => {})
render(local && !preview ? <Admin /> : <Mobile />, document.getElementById('app'))
