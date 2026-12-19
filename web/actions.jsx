import { useEffect, useRef, useState } from 'preact/hooks'
import { X, Check, Plus, MessageSquarePlus, FolderOpen, ScanLine, RefreshCw } from 'lucide-preact'
import { api, native } from './api'
import { ErrorBox, SearchBar } from './common'

export function Recover({ error, retry, repair }) {
  if (!error) return null
  return (
    <div class="recovery">
      <ErrorBox text={error} />
      <div class="row">
        <button class="action" onClick={retry}>
          <RefreshCw size={15} />
          重试
        </button>
        {native && (
          <button class="action accent" onClick={repair}>
            <ScanLine size={16} />
            重新扫码
          </button>
        )}
      </div>
    </div>
  )
}

const effortLabels = {
  none: '关闭',
  minimal: '最低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  ultra: '超高',
}
export function describeModel(data) {
  const model = data.model || '默认模型'
  const effort = effortLabels[data.effort] || data.effort || '默认'
  return model + ' · 思考强度 ' + effort
}
function ModelPicker({ data, choice, set }) {
  const { models = [] } = data
  const entry = models.find((m) => m.model === choice.model)
  if (!models.length) return <p>使用电脑默认模型和思考强度</p>
  return (
    <div class="picker">
      <label>
        模型
        <select
          value={choice.model}
          onChange={(e) => {
            const model = e.target.value
            set({ model, effort: models.find((m) => m.model === model)?.defaultEffort || '' })
          }}
        >
          {!data.editable && <option value="">跟随电脑默认设置</option>}
          {models.map((m) => (
            <option value={m.model} key={m.model}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      {!!entry?.efforts.length && (
        <label>
          思考强度
          <select value={choice.effort} onChange={(e) => set({ ...choice, effort: e.target.value })}>
            {entry.efforts.map((level) => (
              <option key={level} value={level}>
                {effortLabels[level] || level}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}

function Browser({ reload }) {
  const [query, search] = useState(''),
    [data, show] = useState({ threads: [] }),
    [busy, wait] = useState(true),
    [error, err] = useState('')
  const version = useRef(0)
  async function load(cursor) {
    const n = ++version.current
    wait(true)
    err('')
    try {
      const page = await api('catalog', { query: query.trim(), cursor })
      if (n === version.current)
        show({ ...page, threads: cursor ? [...data.threads, ...page.threads] : page.threads })
    } catch (e) {
      if (n === version.current) err(e.message)
    } finally {
      if (n === version.current) wait(false)
    }
  }
  useEffect(() => {
    wait(true)
    const timer = setTimeout(() => load(), query ? 220 : 0)
    return () => {
      version.current++
      clearTimeout(timer)
    }
  }, [query])
  async function toggle(t) {
    try {
      wait(true)
      err('')
      const r = await api('choose', { thread: t.id, on: !t.selected })
      show((old) => ({
        ...old,
        threads: old.threads.map((x) => (x.id === t.id ? { ...x, selected: r.selected } : x)),
      }))
      reload()
    } catch (e) {
      err(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <SearchBar value={query} onInput={search} hint="搜索电脑上的会话" />
      <ErrorBox text={error} />
      <div class="choices">
        {data.threads.map((t) => (
          <button
            key={t.id}
            class="pick row"
            aria-pressed={t.selected}
            disabled={busy || t.shared}
            onClick={() => toggle(t)}
          >
            <div class="grow">
              <div class="title">{t.title}</div>
              <small>
                {t.project}
                {t.shared ? ' · 电脑已共享' : ''}
              </small>
            </div>
            {t.selected ? <Check class="accent" size={18} /> : <Plus size={18} />}
          </button>
        ))}
        {busy ? (
          <p>正在读取…</p>
        ) : !data.threads.length ? (
          <p>没有匹配的会话</p>
        ) : (
          data.cursor && (
            <button class="link more" onClick={() => load(data.cursor)}>
              加载更多
            </button>
          )
        )}
      </div>
      <small>勾选只对这台手机生效。再次点按可移除，不会删除原会话。</small>
    </>
  )
}

export function Actions({
  initial = 'add',
  close,
  threads = [],
  write,
  extend,
  reload,
  thread,
  created,
  onConfigured,
}) {
  const ref = useRef(),
    last = useRef()
  const [mode, open] = useState(initial),
    [busy, wait] = useState(false),
    [error, err] = useState(''),
    [data, show] = useState(null)
  const [text, input] = useState(''),
    [base, project] = useState(threads[0]?.id || '')
  const [choice, set] = useState({ model: '', effort: '' })
  useEffect(() => {
    ref.current.showModal()
  }, [])
  useEffect(() => {
    if (mode !== 'new' && mode !== 'model') return
    let stopped = false
    show(null)
    err('')
    api('models', mode === 'new' ? {} : { thread: thread.id })
      .then((result) => {
        if (stopped) return
        show(result)
        const active = result.models?.find((m) => m.model === result.model)
        if (active) set({ model: result.model, effort: result.effort || active.defaultEffort })
        else set({ model: '', effort: '' })
      })
      .catch((e) => {
        if (!stopped) err(e.message)
      })
    return () => {
      stopped = true
    }
  }, [mode])
  async function submit() {
    if (busy) return
    wait(true)
    err('')
    try {
      if (mode === 'new') {
        const params = { base, text, ...choice }
        const signature = JSON.stringify(params)
        if (last.current?.signature !== signature) last.current = { signature, id: crypto.randomUUID() }
        const { thread } = await api('new', { ...params, id: last.current.id })
        created(thread)
      } else {
        const changed = await api('configure', { thread: thread.id, ...choice })
        onConfigured(changed)
        close()
      }
    } catch (e) {
      err(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <dialog
      class="sheet"
      ref={ref}
      onCancel={(e) => {
        if (busy) e.preventDefault()
      }}
      onClose={close}
    >
      <div class="row">
        <h2 class="grow">
          {{ add: '添加会话', browse: '选择已有会话', new: '新建会话', model: '模型与思考强度' }[mode]}
        </h2>
        <button class="icon" disabled={busy} aria-label="关闭" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {mode === 'add' &&
        (extend ? (
          <>
            <button class="row pick" onClick={() => open('browse')}>
              <FolderOpen size={18} />
              选择已有会话
            </button>
            {write && threads.length > 0 && (
              <button class="row pick" onClick={() => open('new')}>
                <MessageSquarePlus size={18} />
                新建会话
              </button>
            )}
            {!threads.length && <small>先选一个会话，就可以在同一项目中新建。</small>}
          </>
        ) : (
          <p>在电脑上找到这台设备，开启「自选与新建会话」。授权一次后，就能在手机上选择其他会话。</p>
        ))}
      {mode === 'browse' && <Browser reload={reload} />}
      {mode === 'new' && (
        <>
          <label>
            选择所在项目
            <select value={base} onChange={(e) => project(e.target.value)}>
              {threads.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.project} · {t.title}
                </option>
              ))}
            </select>
          </label>
          <textarea
            rows={4}
            maxLength={50000}
            placeholder="想让 Codex 做什么？"
            value={text}
            disabled={busy}
            onInput={(e) => input(e.target.value)}
          />
          <small>
            使用所选会话的项目目录，独立开始。请保持电脑转发程序运行，需要人工批准的操作无法在此执行。
          </small>
        </>
      )}
      {mode === 'model' && data && !data.editable && (
        <div class="summaryLine">{describeModel(data)}</div>
      )}
      {data && (mode === 'new' || data.editable) && (
        <>
          <ModelPicker {...{ data, choice, set }} />
          {mode === 'model' && <small>从后续轮次开始生效，当前任务会继续运行。</small>}
          <button
            class="btn primary"
            disabled={busy || (mode === 'new' ? !text.trim() || !base : !choice.model)}
            onClick={submit}
          >
            {busy ? '处理中…' : mode === 'new' ? '新建并发送' : '应用设置'}
          </button>
        </>
      )}
      {(mode === 'model' || mode === 'new') && !data && !error && <small>读取可用模型…</small>}
      <ErrorBox text={error} />
    </dialog>
  )
}
