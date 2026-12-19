import { mkdtempSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRelay } from '../server/relay.mjs'
export const id = '00000000-0000-4000-a000-010000000000'
export const newId = (i) => id.slice(0, -3) + String(i).padStart(3, '0')
export function fake() {
  const now = Date.now(),
    pending = [],
    rows = [
      { role: 'user', text: '检查登录模块的改动，跑一遍相关测试。', id: 'first', time: now - 500000 },
      {
        role: 'agent',
        text: '已找到登录组件，正在检查重定向和缓存处理。接下来会模拟登录过期的情况，确认用户重新登录后能回到原来的页面。',
        id: 'second',
        time: now - 400000,
        phase: 'commentary',
      },
      {
        role: 'agent',
        text: '### 验证完成\n\n已验证以下场景，测试全部通过。\n\n| 场景 | 结果 |\n|---|---|\n| 首次登录 | 通过 |\n| 会话过期 | 通过 |\n\n```ts\nconst name = "CodexMaster"\n```\n\n恢复率为 $\\frac{2}{2}=100\\%$。\n\n\\[\\sum_{i=1}^{n} i=\\frac{n(n+1)}{2}\\]',
        id: 'last',
        time: now - 80000,
        phase: 'final_answer',
      },
    ]
  const data = [
    '检查登录流程与会话恢复',
    '整理本周的项目进展',
    '优化移动端页面布局',
    '更新测试数据与脚本',
    '检查本地开发环境',
    '设计工作区筛选组件',
    '整理开发文档',
  ].map((title, i) => ({
    id: newId(i),
    title,
    project: ['Workspace', 'Notes', 'Design', 'Workspace', 'Workspace', 'Design', 'Notes'][i],
    updated: now - i * 4900000,
  }))
  return {
    rows,
    pending,
    models: async () => [
      { model: 'demo', label: '测试模型', efforts: ['low', 'high'], defaultEffort: 'low' },
    ],
    preferences: async () => ({ model: 'demo', effort: 'low', editable: false }),
    createMobile: async (base, text) => ({ ...data[6], title: text }),
    stop() {},
    list: async (query) => ({ threads: data.filter((t) => t.title.includes(query)) }),
    info: async (id) => data.find((t) => t.id === id),
    page: async (t) => ({
      messages:
        t === id
          ? [...rows]
          : [
              {
                ...rows[1],
                text: '项目内容已更新，请查看详细记录。',
                time: data.find((a) => a.id === t)?.updated,
              },
            ],
    }),
    history: async (t, cursor) =>
      cursor
        ? { messages: [{ role: 'user', id: 'older', time: now - 600000, text: '这是前一轮的历史。' }] }
        : { messages: [...rows], cursor: 'older', queue: [...pending] },
    enqueue: async (t, clientId, text) => {
      pending.push({ text, clientId, id: 'queue' + clientId })
      return 'queue' + clientId
    },
  }
}
export async function fixture(codex = fake(), dir, overrides = {}) {
  mkdirSync('.work', { recursive: true })
  const home = dir || mkdtempSync(resolve('.work/check-'))
  const relay = createRelay({
    codex,
    home,
    web: resolve(process.env.CM_OUT || 'dist', 'web'),
    port: 0,
    lanPort: 0,
    networks: () => [{ name: 'WLAN', ip: '127.0.0.1', mask: '255.255.255.255' }],
    name: '工作电脑',
    ...overrides,
  })
  const url = await relay.start()
  const admin = async (path, data = {}) => {
    const r = await fetch(url + '/manage/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CM': '1' },
      body: JSON.stringify(data),
    })
    const obj = await r.json()
    if (!r.ok) throw Error(obj.error)
    return obj
  }
  return { home, url, relay, admin, codex }
}
