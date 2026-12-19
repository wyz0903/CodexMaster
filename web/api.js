export const native = !!window.NativeCM
if (!crypto.randomUUID)
  crypto.randomUUID = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 15) | 64
    bytes[8] = (bytes[8] & 63) | 128
    return Array.from(
      bytes,
      (b, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0'),
    ).join('')
  }
export const local = location.protocol === 'http:' && location.hostname === '127.0.0.1' && !native
const waiting = new Map()
window.cmReply = (id, reply) => {
  const done = waiting.get(id)
  if (done) {
    waiting.delete(id)
    done(reply)
  }
}
export function bridge(action, body = {}) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const timeout = setTimeout(
      () => {
        waiting.delete(id)
        reject(new Error('连接超时，请检查 Wi-Fi。'))
      },
      action === 'scan' ? 130000 : 30000,
    )
    waiting.set(id, (res) => {
      clearTimeout(timeout)
      if (res.error) reject(Object.assign(new Error(res.error), { code: res.code }))
      else resolve(res)
    })
    window.NativeCM.post(JSON.stringify({ id, action, body }))
  })
}
export async function api(path, data = {}) {
  if (native) return bridge(path, data)
  const headers = { 'Content-Type': 'application/json', 'X-CM': '1' }
  const key = localStorage.getItem('cm.key')
  if (key && !local && !['pair', 'check'].includes(path)) headers.Authorization = 'Bearer ' + key
  const abort = new AbortController(),
    timeout = setTimeout(() => abort.abort(), 24000)
  try {
    const res = await fetch(path.startsWith('manage/') ? '/' + path : '/api/' + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(data),
      signal: abort.signal,
      redirect: 'error',
    })
    const obj = await res.json()
    if (!res.ok) throw Object.assign(new Error(obj.error), { code: obj.code })
    return obj
  } catch (e) {
    if (e.code && typeof e.code === 'string') throw e
    throw new Error('电脑连接中断，请检查 Wi-Fi 和转发程序。')
  } finally {
    clearTimeout(timeout)
  }
}
export const fold = (value) => value.normalize('NFKC').trim().toLowerCase()
const today = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const calendar = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
export function time(stamp) {
  if (!Number.isFinite(stamp) || !stamp) return ''
  const date = new Date(stamp)
  if (!Number.isFinite(date.getTime())) return ''
  return (date.toDateString() === new Date().toDateString() ? today : calendar).format(date)
}
export async function copy(text) {
  if (native) return bridge('copy', { text })
  return navigator.clipboard.writeText(text)
}
export async function forget() {
  localStorage.removeItem('cm.key')
  if (native) await bridge('forget')
}
