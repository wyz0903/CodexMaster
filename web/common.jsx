import { useEffect, useRef, useState } from 'preact/hooks'
import { X, Search, Check, Copy, Monitor, Sun, Moon, AlertCircle } from 'lucide-preact'
import { copy } from './api'
export { version } from '../package.json'
export function Logo({ small = false }) {
  return (
    <div class={'logo ' + (small ? 'sm' : '')}>
      <img src="/icon192.png" alt="" />
      CodexMaster
    </div>
  )
}
export function ErrorBox({ text }) {
  return text ? (
    <div role="alert" class="notice">
      <AlertCircle size={16} />
      {text}
    </div>
  ) : null
}
export function SearchBar({ value, onInput, focus = false, hint = '搜索会话或项目' }) {
  return (
    <label class="search">
      <Search size={17} />
      <input
        type="search"
        aria-label={hint}
        maxLength={150}
        autoFocus={focus}
        value={value}
        onInput={(e) => onInput(e.currentTarget.value)}
        placeholder={hint}
      />
      {value && (
        <button aria-label="清空搜索" onClick={() => onInput('')}>
          <X size={16} />
        </button>
      )}
    </label>
  )
}

export function CopyButton({ text, label = '' }) {
  const [msg, set] = useState('')
  function go() {
    copy(text)
      .then(() => set('已复制'))
      .catch(() => set('复制失败'))
      .finally(() => setTimeout(() => set(''), 2000))
  }
  return (
    <button type="button" class="action" onClick={go} title="复制原文" aria-label="复制原文">
      {msg === '已复制' ? <Check size={15} /> : <Copy size={15} />}
      {msg || label}
    </button>
  )
}
const modes = [
  ['system', '系统', Monitor],
  ['light', '浅色', Sun],
  ['dark', '深色', Moon],
]
export function Theme({ compact = false }) {
  const [mode, set] = useState(document.documentElement.dataset.mode)
  useEffect(() => {
    const changed = () => set(document.documentElement.dataset.mode)
    window.addEventListener('cm-theme', changed)
    return () => window.removeEventListener('cm-theme', changed)
  }, [])
  if (compact) {
    const idx = Math.max(
      0,
      modes.findIndex((m) => m[0] === mode),
    )
    const [, label, Icon] = modes[idx],
      next = modes[(idx + 1) % 3]
    const title = '外观 · ' + label + '，切换到' + next[1]
    return (
      <button class="icon" onClick={() => window.changeTheme(next[0])} aria-label={title} title={title}>
        <Icon size={17} />
      </button>
    )
  }
  return (
    <div class="themes" role="group" aria-label="外观主题">
      {modes.map(([value, label, Icon]) => (
        <button
          key={value}
          aria-pressed={mode === value}
          title={value === 'system' ? '跟随系统' : label}
          onClick={() => window.changeTheme(value)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export function Disconnect({ name, onConfirm, close }) {
  const dialog = useRef()
  useEffect(() => {
    dialog.current.showModal()
  }, [])
  return (
    <dialog ref={dialog} onClose={close} aria-labelledby="remove-title">
      <h2 id="remove-title">解除配对</h2>
      <p>解除与「{name}」的配对后，需要重新扫码才能同步会话。</p>
      <div class="row end">
        <button class="btn" onClick={close}>
          取消
        </button>
        <button class="btn danger" onClick={onConfirm}>
          确认解绑
        </button>
      </div>
    </dialog>
  )
}
export function usePoll(run, interval, deps = [], active = true) {
  const ref = useRef(run)
  ref.current = run
  const [generation, bump] = useState(0)
  useEffect(() => {
    if (!active) return
    let cancelled = false,
      timer,
      busy = false
    const poll = async () => {
      if (busy || cancelled) return
      clearTimeout(timer)
      busy = true
      try {
        if (!document.hidden) await ref.current(() => cancelled)
      } finally {
        busy = false
        if (!cancelled && !document.hidden) timer = setTimeout(poll, interval)
      }
    }
    poll()
    document.addEventListener('visibilitychange', poll)
    window.addEventListener('online', poll)
    return () => {
      cancelled = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('online', poll)
    }
  }, [generation, interval, active, ...deps])
  return () => bump((g) => g + 1)
}
