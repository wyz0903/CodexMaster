import { useRef, useState, useLayoutEffect, useEffect } from 'preact/hooks'
import { api } from './api'

let markdown
export const formatMessage = (text) => markdown?.md.render(text)
export async function prepareMessages(messages) {
  if (!messages.some((m) => m.role === 'agent')) return
  try {
    markdown ??= await import('./markdown.js')
    await markdown.prepare(messages)
  } catch {
    /* Keep raw text available when an optional module cannot load. */
  }
}

// Keep already rendered history and reuse unchanged message objects when the tail changes.
export function mergeTail(old, list) {
  if (!old.length) return list
  const incoming = new Map(list.map((m) => [m.id, m]))
  const offset = old.findIndex((m) => incoming.has(m.id))
  if (offset < 0) return list
  const index = new Map(old.slice(offset).map((m) => [m.id, m]))
  const merged = old.slice(0, offset)
  for (const m of list) {
    const prev = index.get(m.id)
    merged.push(
      prev &&
        prev.text === m.text &&
        prev.time === m.time &&
        prev.phase === m.phase &&
        prev.clientId === m.clientId &&
        prev.role === m.role
        ? prev
        : m,
    )
  }
  return merged.length === old.length && merged.every((m, i) => m === old[i]) ? old : merged
}

// One page of lookahead. Only reveal a small batch as the reader nears the top.
export function useHistory({ thread, scroll, rows, set, loading, pending, stick, jump, back, invalid }) {
  const history = useRef(null)
  const [reading, setReading] = useState(false),
    [problem, show] = useState('')
  const anchor = useRef(null)
  const pump = useRef()
  function reset(cursor) {
    history.current = {
      cursor,
      waiting: false,
      buffer: [],
      visited: new Set(),
      frame: 0,
      blocked: false,
      skipped: 0,
    }
    show('')
    setReading(false)
  }
  useLayoutEffect(
    () => () => {
      history.current = null
    },
    [],
  )
  const schedule = () => {
    const page = history.current
    if (!page || page.frame || page.waiting || page.blocked) return
    page.frame = requestAnimationFrame(() => {
      page.frame = 0
      if (history.current === page) pump.current()
    })
  }
  pump.current = async () => {
    const page = history.current,
      el = scroll.current
    if (!page || page.waiting || page.blocked || !el || !el.clientHeight || loading || document.hidden)
      return
    const top = el.scrollTop
    const threshold = Math.min(330, el.clientHeight * 0.4)
    if (!page.force && top > Math.min(900, el.clientHeight)) return
    // A fast scroll may cross the preload and reveal thresholds in one frame.
    if (page.buffer.length) {
      if (!page.force && top > threshold) return
      page.force = false
      const batch = page.buffer.splice(-8)
      const first = el.querySelector('article')
      anchor.current = { first, y: first?.getBoundingClientRect().top }
      set((old) => {
        const ids = new Set(old.map((m) => m.id))
        return [...batch.filter((m) => !ids.has(m.id)), ...old]
      })
      return
    }
    if (!page.cursor || page.visited.has(page.cursor)) return
    const cursor = page.cursor
    page.waiting = true
    if (page.force || top <= threshold) setReading(true)
    try {
      const r = await api('history', { thread, cursor })
      if (history.current !== page) return
      await prepareMessages(r.messages)
      if (history.current !== page) return
      page.visited.add(cursor)
      page.cursor = r.cursor
      const ids = new Set(rows.map((m) => m.id))
      page.buffer = r.messages.filter((m) => !ids.has(m.id) && ids.add(m.id))
      page.skipped = page.buffer.length ? 0 : page.skipped + 1
      if (page.skipped >= 5 && page.cursor) {
        page.blocked = true
        show('这段历史没有文本，继续向前读取')
      }
    } catch (e) {
      if (history.current !== page) return
      if (e.code === 'unauthorized') return invalid(e.message)
      if (e.code === 'unshared') return back()
      page.blocked = true
      show('未能读取更早消息，点按重试')
    } finally {
      if (history.current === page) {
        page.waiting = false
        setReading(false)
        schedule()
      }
    }
  }
  function position(el) {
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 72
    stick.current = atBottom
    jump(atBottom)
    if (history.current?.waiting) setReading(history.current.force || el.scrollTop < 90)
    schedule()
  }
  useLayoutEffect(() => {
    const el = scroll.current
    const pin = anchor.current
    anchor.current = null
    if (pin?.first?.isConnected) {
      // Restore a real message's viewport position, including when new replies
      // arrive at the other end of the timeline during a history request.
      el.scrollTop += pin.first.getBoundingClientRect().top - pin.y
    } else if (stick.current) el.scrollTop = el.scrollHeight
    position(el)
  }, [rows, loading, pending.length])
  useEffect(() => {
    const el = scroll.current
    const resize = () => {
      if (stick.current) el.scrollTop = el.scrollHeight
      schedule()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    document.addEventListener('visibilitychange', resize)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', resize)
    }
  }, [])
  function retry() {
    if (!history.current) return
    history.current.blocked = false
    history.current.skipped = 0
    show('')
    schedule()
  }
  const current = history.current
  const hasEarlier = !!(
    current?.buffer.length ||
    (current?.cursor && !current.visited.has(current.cursor))
  )
  function more() {
    if (current) {
      current.force = true
      retry()
    }
  }
  return { reset, position, reading, problem, retry, hasEarlier, more }
}
