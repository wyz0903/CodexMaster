import { useState, useEffect, useRef, useMemo } from 'preact/hooks'
import {
  Settings2,
  Smartphone,
  RefreshCw,
  Check,
  Power,
  ChevronDown,
  X,
  ScanLine,
  Folder,
  ChevronRight,
} from 'lucide-preact'
import { api, time, fold as normalize } from './api'
import {
  Usage,
  version,
  Logo,
  ErrorBox,
  SearchBar,
  CopyButton,
  Theme,
  Disconnect,
  usePoll,
} from './common'
const manage = (path, data) => api('manage/' + path, data)

function PairRequest({ d, act }) {
  const [write, set] = useState(true),
    [extend, expand] = useState(false)
  return (
    <section class="request">
      <div class="row">
        <Smartphone size={20} />
        <strong>{d.label}</strong>
        <small>{d.ip}</small>
      </div>
      <div class="verification">{d.code}</div>
      <p>请核对手机上的 6 位数字。仅在数字一致时允许配对。</p>
      <label class="row">
        <input type="checkbox" checked={write} onChange={(e) => set(e.target.checked)} />
        允许排队发送
      </label>
      <label class="row">
        <input type="checkbox" checked={extend} onChange={(e) => expand(e.target.checked)} />
        自选与新建会话
      </label>
      <small>开启后这台手机可浏览全部本机会话。新建还需发送权限。</small>
      <div class="row">
        <button class="btn" onClick={() => act('decide', { id: d.id, approve: false })}>
          拒绝
        </button>
        <button
          class="btn primary"
          onClick={() => act('decide', { id: d.id, approve: true, write, extend })}
        >
          允许配对
        </button>
      </div>
    </section>
  )
}
function ProjectList({ list, selected, busy, act, searching }) {
  const [folded, fold] = useState(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('cm.closedProjects') || '[]'))
    } catch {
      return new Set()
    }
  })
  const [searchFolds, setSearchFolds] = useState(new Set())
  useEffect(() => setSearchFolds(new Set()), [searching])
  const profiles = useMemo(() => {
    const projects = new Map()
    for (const t of [...new Map(list.map((t) => [t.id, t])).values()].sort(
      (a, b) => b.updated - a.updated,
    )) {
      const name = t.project || '本地项目'
      if (!projects.has(name)) projects.set(name, [])
      projects.get(name).push(t)
    }
    return [...projects]
  }, [list])
  const collapsed = searching ? searchFolds : folded
  function save(next) {
    if (searching) setSearchFolds(next)
    else {
      fold(next)
      try {
        localStorage.setItem('cm.closedProjects', JSON.stringify([...next]))
      } catch {}
    }
  }
  function toggle(name) {
    const next = new Set(collapsed)
    if (!next.delete(name)) next.add(name)
    save(next)
  }
  const expanded = profiles.some(([name]) => !collapsed.has(name))
  return (
    <>
      {profiles.length > 1 && (
        <div class="projectSummary row">
          <small class="grow">
            {profiles.length} 个项目 ·{' '}
            {profiles.reduce((total, [, threads]) => total + threads.length, 0)} 个会话
          </small>
          <button
            class="action"
            onClick={() => {
              const next = new Set(collapsed)
              for (const [name] of profiles) expanded ? next.add(name) : next.delete(name)
              save(next)
            }}
          >
            {expanded ? '全部折叠' : '全部展开'}
          </button>
        </div>
      )}
      {profiles.map(([name, threads]) => {
        const open = !collapsed.has(name)
        const count = threads.filter((t) => selected.has(t.id)).length
        return (
          <section key={name} class="projectBlock">
            <button
              aria-expanded={open}
              class="projectHead row"
              onClick={() => toggle(name)}
              title={name}
            >
              <ChevronRight size={14} />
              <Folder size={16} />
              <span class="title">{name}</span>
              <small>{threads.length}</small>
              <span class="grow" />
              {count > 0 && <small class="accent">已共享 {count}</small>}
            </button>
            {open &&
              threads.map((t) => (
                <button
                  key={t.id}
                  class={'gridRow threadRow ' + (selected.has(t.id) ? 'shared' : '')}
                  disabled={busy}
                  title={t.title}
                  onClick={() => act('share', { id: t.id, on: !selected.has(t.id) })}
                  aria-pressed={selected.has(t.id)}
                >
                  <span class="checkbox">{selected.has(t.id) && <Check size={12} />}</span>
                  <div class="title">{t.title}</div>
                  <small>{time(t.updated)}</small>
                </button>
              ))}
          </section>
        )
      })}
    </>
  )
}

export function Admin() {
  const [s, set] = useState(null),
    [net, choose] = useState(''),
    [error, err] = useState(''),
    [busy, wait] = useState(false)
  const [catalog, items] = useState({ threads: [] }),
    [query, search] = useState(''),
    [tab, select] = useState('all')
  const [loadError, setLoadError] = useState(''),
    [loading, progress] = useState(true)
  const [settings, options] = useState(false)
  const [remove, setRemove] = useState(null)
  const [panel, setPanel] = useState('library')
  const searchArea = useRef(null)
  const [lookup, lookUp] = useState('')
  const loaded = useRef([])
  const stateRevision = useRef('')
  const activeQuery = useRef('')
  activeQuery.current = query
  useEffect(() => {
    if (!query) {
      lookUp('')
      return
    }
    const id = setTimeout(() => lookUp(query), 175)
    return () => clearTimeout(id)
  }, [query])
  const viewport = useRef()
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0
  }, [query, tab])
  usePoll(
    async (cancelled) => {
      try {
        const next = await manage('state', { revision: stateRevision.current })
        if (!cancelled()) {
          if (next.unchanged) {
            if (error === '本地服务已停止，请重新启动。') err('')
            return
          }
          stateRevision.current = next.revision || ''
          set(next)
          choose((old) =>
            next.interfaces.some((n) => n.ip === old)
              ? old
              : next.network?.ip || next.interfaces[0]?.ip || '',
          )
          if (error === '本地服务已停止，请重新启动。') err('')
        }
      } catch {
        if (!cancelled()) err('本地服务已停止，请重新启动。')
      }
    },
    1500,
    [],
    !busy,
  )
  async function act(path, data = {}) {
    if (busy) return
    wait(true)
    err('')
    try {
      const next = await manage(path, data)
      stateRevision.current = ''
      set(next)
    } catch (e) {
      err(e.message)
    } finally {
      wait(false)
    }
  }
  const fetchList = usePoll(
    async (cancelled) => {
      try {
        const data = await manage('catalog', { query: lookup.trim() })
        if (!cancelled() && lookup === activeQuery.current) {
          items((old) => (old.query === query && old.expanded ? old : { ...data, query }))
          setLoadError('')
        }
      } catch (e) {
        if (!cancelled()) setLoadError(e.message)
      } finally {
        if (!cancelled()) progress(false)
      }
    },
    30000,
    [lookup],
    tab === 'all',
  )
  async function more() {
    try {
      progress(true)
      const data = await manage('catalog', {
        query: query.trim(),
        cursor: catalog.cursor,
      })
      if (activeQuery.current !== query) return
      items((old) =>
        old.query !== query
          ? old
          : {
              ...data,
              threads: [...old.threads, ...data.threads],
              expanded: true,
              query,
            },
      )
    } catch (e) {
      setLoadError(e.message)
    } finally {
      progress(false)
    }
  }
  function reload() {
    progress(true)
    items({ threads: [] })
    select('all')
    setPanel('library')
    fetchList()
  }
  useEffect(() => {
    function keys(e) {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'F5') {
        e.preventDefault()
        reload()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPanel('library')
        requestAnimationFrame(() => searchArea.current?.querySelector('input')?.focus())
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  useEffect(() => {
    if (s?.pending.length) setPanel('devices')
  }, [s?.pending.length])
  const selected = useMemo(() => new Map((s?.threads || []).map((t) => [t.id, t])), [s?.threads])
  const term = normalize(query)
  const list = useMemo(() => {
    const matches = (t) => normalize(t.project + ' ' + t.title).includes(term)
    if (tab === 'shared') return [...selected.values()].filter(matches)
    const local = catalog.query === '' ? catalog.threads : loaded.current
    return term
      ? [...local.filter(matches), ...(catalog.query === query ? catalog.threads : [])]
      : local
  }, [tab, term, query, catalog, selected])
  if (catalog.query === '') loaded.current = catalog.threads
  if (!s)
    return (
      <div class="loading">
        <Logo />
        <ErrorBox text={error} />
      </div>
    )
  const current = net === s.network?.ip && !!s.origin
  const phase = !s.origin ? 0 : s.pending.length ? 2 : s.invite ? 1 : s.devices.length ? 3 : 1
  return (
    <div class="console" data-panel={panel}>
      <header class="bar row">
        <Logo />
        <span class="consoleName">本机控制台</span>
        <div class="grow" />
        <div class="row muted relayStatus">
          <i class={'dot ' + (s.origin ? 'live' : '')} />
          {s.origin ? '转发中' : s.waitingNetwork ? '等待网络' : '未开启'}
        </div>
        <Theme compact />
        <button class="icon" aria-label="设置" title="设置" onClick={() => options(true)}>
          <Settings2 size={18} />
        </button>
      </header>
      <nav class="narrowBar tabs">
        {[
          ['library', '会话'],
          ['devices', '连接与设备'],
        ].map(([v, label]) => (
          <button key={v} aria-pressed={panel === v} onClick={() => setPanel(v)}>
            {label}
          </button>
        ))}
      </nav>
      <ErrorBox text={error} />
      <main class="desk">
        <section class="catalog pane">
          <Usage allowed />
          <div class="tools" ref={searchArea}>
            <div class="row">
              <h2>会话</h2>
              <small class="quota" title="所有配对设备可见">
                已共享 {s.threads.length} / 12
              </small>
              <span class="grow" />
              <a class="action" href="/?preview" target="_blank" rel="noopener">
                <Smartphone size={15} />
                手机预览
              </a>
              <button class="icon" title="刷新会话 · F5" aria-label="刷新会话" onClick={reload}>
                <RefreshCw size={15} class={loading ? 'spin' : ''} />
              </button>
            </div>
            <SearchBar
              value={query}
              hint={tab === 'all' ? '搜索会话或项目' : '搜索已共享会话或项目'}
              onInput={search}
            />
            <div class="row">
              <div class="tabs">
                {[
                  ['all', '全部'],
                  ['shared', '已共享'],
                ].map(([v, label]) => (
                  <button
                    key={v}
                    aria-pressed={tab === v}
                    onClick={() => {
                      select(v)
                      search('')
                    }}
                  >
                    {label}
                    {v === 'shared' && <span> {s.threads.length}</span>}
                  </button>
                ))}
              </div>
              <span class="grow" />
              <small>所有配对设备都能看到勾选的会话</small>
            </div>
            <ErrorBox text={loadError} />
          </div>
          <div class="scrollList" ref={viewport}>
            <ProjectList list={list} selected={selected} busy={busy} act={act} searching={term} />
            {!list.length && !loadError && (
              <div class="empty">
                {loading
                  ? '正在读取本机 Codex…'
                  : query
                    ? '没有匹配的会话'
                    : tab === 'all'
                      ? '请先在 Codex 桌面端发起对话。'
                      : '在「全部」中勾选要共享的会话。'}
              </div>
            )}
            {tab === 'all' && catalog.query === query && catalog.cursor && (
              <button class="link more" disabled={loading} onClick={more}>
                加载更多
              </button>
            )}
          </div>
        </section>
        <aside class="devicePane pane">
          <section class="pairing">
            <div class="paneHead">
              <h2>{s.devices.length ? '我的设备' : '连接手机'}</h2>
              <span class="grow" />
              {s.origin && (
                <button class="action" onClick={() => options(true)} title="网络设置">
                  {s.network.ip}
                  <ChevronDown size={14} />
                </button>
              )}
            </div>
            {!s.origin && (
              <>
                <p>
                  {s.waitingNetwork
                    ? '原网络不可用，请选择当前网络。'
                    : '手机和电脑连接同一 Wi-Fi，或让电脑连接手机热点。'}
                </p>
                <select
                  id="net"
                  value={net}
                  onChange={(e) => choose(e.target.value)}
                  aria-label="网络接口"
                >
                  {s.interfaces.map((n) => (
                    <option key={n.ip} value={n.ip}>
                      {n.name} · {n.ip}
                    </option>
                  ))}
                  {!s.interfaces.length && <option value="">未检测到局域网</option>}
                </select>
              </>
            )}
            <ol class="progressSteps" aria-label="配对进度">
              {['开启转发', '手机扫码', '电脑确认'].map((name, i) => (
                <li key={i} class={phase > i ? 'done' : ''}>
                  {phase > i ? <Check size={14} /> : <span>{i + 1}</span>}
                  {name}
                </li>
              ))}
            </ol>
            {!s.origin ? (
              <button
                class="btn primary full"
                disabled={!net || busy}
                onClick={() => act('network', { ip: net })}
              >
                <Power size={15} />
                开启转发
              </button>
            ) : s.pending.length ? (
              s.pending.map((d) => <PairRequest key={d.id} d={d} act={act} />)
            ) : s.invite ? (
              <div class="center">
                <img class="qr" src={s.invite.image} alt="一次性配对二维码" />
                <div class="timer">
                  用手机扫码 · {Math.max(0, Math.ceil((s.invite.expires - Date.now()) / 1000))}{' '}
                  秒后失效
                </div>
                <div class="row middle">
                  <CopyButton text={s.invite.url} label="复制配对链接" />
                  <button class="action" onClick={() => act('cancel')}>
                    <X size={14} />
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <button
                disabled={busy}
                class={'btn full ' + (s.devices.length ? '' : 'primary')}
                onClick={() => act('invite')}
              >
                <ScanLine size={15} />
                {s.devices.length ? '重新扫码或添加设备' : '生成配对码'}
              </button>
            )}
          </section>
          {s.devices.map((d) => (
            <div class="device" key={d.id}>
              <div class="row">
                <Smartphone size={16} />
                <b class="grow">{d.label}</b>
                <small class={d.online ? 'online' : ''}>
                  {d.connecting
                    ? '等待手机连接'
                    : s.origin && (d.online ?? d.last > Date.now() - 20000)
                      ? '在线'
                      : '未连接'}
                </small>
              </div>
              <label class="row">
                <input
                  type="checkbox"
                  checked={d.write}
                  disabled={busy}
                  onChange={(e) => act('permission', { id: d.id, write: e.target.checked })}
                />
                允许排队发送
              </label>
              <label class="row">
                <input
                  type="checkbox"
                  checked={d.extend}
                  disabled={busy}
                  onChange={(e) => act('permission', { id: d.id, extend: e.target.checked })}
                />
                自选与新建会话
              </label>
              <small>
                {d.extend
                  ? '可浏览所有本机会话 · 已自选 ' + d.extraCount + ' 个'
                  : '开启后可浏览全部本机会话，新建还需发送权限。'}
              </small>
              <label class="row">
                <input
                  type="checkbox"
                  checked={!!d.usage}
                  disabled={busy}
                  onChange={(e) => act('permission', { id: d.id, usage: e.target.checked })}
                />
                查看额度
              </label>
              <button class="action red" onClick={() => setRemove(d)}>
                解绑
              </button>
            </div>
          ))}
        </aside>
      </main>
      {remove && (
        <Disconnect
          name={remove.label}
          close={() => setRemove(null)}
          onConfirm={() => {
            act('revoke', { id: remove.id })
            setRemove(null)
          }}
        />
      )}
      {settings && (
        <Preferences
          close={() => options(false)}
          {...{ s, net, choose, busy, act, current, error }}
        />
      )}
    </div>
  )
}
function Preferences({ close, s, net, choose, busy, act, current, error }) {
  const ref = useRef()
  useEffect(() => {
    ref.current.showModal()
  }, [])
  return (
    <dialog class="preferences" ref={ref} onClose={close}>
      <div class="row">
        <h2 class="grow">设置</h2>
        <small>v{version}</small>
        <button class="icon" aria-label="关闭设置" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <b>外观主题</b>
      <Theme />
      <Usage allowed />
      <label for="settingsNet">
        <b>局域网接口</b>
      </label>
      <select id="settingsNet" value={net} onChange={(e) => choose(e.target.value)}>
        {s.interfaces.map((n) => (
          <option key={n.ip} value={n.ip}>
            {n.name} · {n.ip}
          </option>
        ))}
      </select>
      <label class="row">
        <input
          type="checkbox"
          checked={s.discover}
          onChange={(e) => act('discover', { on: e.target.checked })}
        />
        地址变化后自动重连
      </label>
      <small>跟随所选网卡的私网地址。配对后在子网内广播服务端口，手机验证电脑身份后再连接。</small>
      <button
        class={'btn ' + (current ? '' : 'primary')}
        disabled={busy || (!current && !net)}
        onClick={() => act('network', { ip: current ? null : net })}
      >
        {current ? '关闭转发' : s.origin ? '切换网络' : '开启转发'}
      </button>
      {s.waitingNetwork && (
        <button class="btn" onClick={() => act('network', { ip: null })}>
          停止等待原网络
        </button>
      )}
      <ErrorBox text={error} />
      <details>
        <summary>连接信息</summary>
        <p>
          {s.name} · {s.origin || '转发未开启'}
        </p>
        <small>
          检查防火墙是否允许局域网访问。
          {s.customTls ? '已配置自定义证书。' : '浏览器需要受信任的 HTTPS 证书。'}
        </small>
        {s.pin && <small class="fingerprint">SHA-256 · {s.pin}</small>}
      </details>
    </dialog>
  )
}
