import { testHistory } from './history.mjs'
import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'
import { fixture } from './fixture.mjs'
import assert from 'node:assert/strict'
const f = await fixture()
const browser = await chromium.launch({
  headless: true,
  executablePath: [
    process.env.CM_CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find((v) => v && existsSync(v)),
})
const errors = []
const pc = await browser.newPage({ viewport: { width: 1350, height: 900 } })
for (const page of [pc])
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e)
  })
pc.setDefaultTimeout(7000)
const shot = async (p, n) => p.screenshot({ animations: 'disabled', path: '.work/' + n + '.png' })
const click = (p, text) => p.getByText(text, { exact: true }).first().click()
let mobile
try {
  await testHistory(browser, f.url)
  f.codex.usage = async () => ({
    checked: Date.now(),
    windows: [
      { minutes: 300, remaining: 78, reset: Date.now() + 3600000 },
      { minutes: 10080, remaining: 45, reset: Date.now() + 345600000 },
    ],
  })
  await pc.goto(f.url)
  await pc.locator('.catalog .usagePanel').getByText('剩余 78%').waitFor()
  await pc.locator('.catalog .usagePanel').getByText('剩余 45%').waitFor()
  await pc.locator('.threadRow').first().waitFor()
  // Only the dashboard shell is needed to manage sharing.
  assert.deepEqual(
    await pc.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((e) => /\/(math\.css|katex\.js|markdown\.js|syntax\.js)$/.test(e.name))
        .map((e) => e.name),
    ),
    [],
  )
  await click(pc, '全部折叠')
  assert.equal(await pc.locator('.threadRow').count(), 0)
  await click(pc, '全部展开')
  await pc.locator('.threadRow').nth(6).waitFor()
  await pc.emulateMedia({ colorScheme: 'dark' })
  await pc.locator('html[data-theme=dark]').waitFor()
  await pc.getByLabel('设置', { exact: true }).click()
  await pc.locator('.preferences .usagePanel').getByText('剩余 78%').waitFor()
  await click(pc, '浅色')
  await pc.reload()
  await pc.locator('html[data-theme=light]').waitFor()
  await pc.locator('.threadRow').first().waitFor()
  await pc.keyboard.press('Control+k')
  await pc.locator('input[type=search]:focus').waitFor()
  await pc.setViewportSize({ width: 360, height: 760 })
  await click(pc, '连接与设备')
  await pc.locator('#net').waitFor()

  await pc.locator('.pairing').waitFor()
  await pc.locator('.narrowBar').getByText('会话', { exact: true }).click()
  await pc.setViewportSize({ width: 1350, height: 900 })
  const notes = pc.locator('.projectBlock').filter({ has: pc.getByText('Notes', { exact: true }) })
  assert.equal(await notes.locator('.threadRow').count(), 2)
  await notes.locator('.projectHead').click()
  assert.equal(await notes.locator('.threadRow').count(), 0)
  await pc.locator('input[type=search]').fill('Notes')
  await notes.locator('.threadRow').nth(1).waitFor()
  assert.equal(await pc.locator('.projectBlock').count(), 1)
  await pc.getByLabel('清空搜索').click()
  await pc.locator('.projectBlock').nth(1).waitFor()
  assert.equal(await notes.locator('.threadRow').count(), 0)
  await pc.reload()
  await notes.locator('.projectHead[aria-expanded=false]').waitFor()
  await notes.locator('.projectHead').click()
  for (const name of ['检查登录流程与会话恢复', '整理本周的项目进展', '优化移动端页面布局'])
    await click(pc, name)
  await pc.locator('.threadRow.shared').nth(2).waitFor()
  await pc.getByRole('button', { name: '开启转发' }).click()
  await pc.getByText('生成配对码').waitFor()
  assert.equal(await pc.locator('.progressSteps .done').count(), 1)
  await shot(pc, 'desktop')
  await pc.getByLabel('设置', { exact: true }).click()
  await click(pc, '深色')
  await pc.getByLabel('关闭设置').click()
  await shot(pc, 'desktop-dark')
  await pc.getByLabel('设置', { exact: true }).click()
  await click(pc, '浅色')
  await pc.getByLabel('关闭设置').click()
  await click(pc, '生成配对码')
  await pc.locator('img.qr').waitFor()
  await shot(pc, 'pairing')
  const grant = (await f.admin('state')).invite
  const ctx = await browser.newContext({
    viewport: { width: 393, height: 830 },
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
  })
  mobile = await ctx.newPage()
  mobile.on('pageerror', (e) => {
    console.log(e)
    errors.push(e)
  })
  mobile.setDefaultTimeout(9000)
  await mobile.goto(grant.url)
  await click(mobile, '请求配对')
  await mobile.locator('.verification').waitFor()
  await pc.locator('.verification').waitFor()
  assert.equal(
    await mobile.locator('.verification').textContent(),
    await pc.locator('.verification').textContent(),
  )
  assert.equal(await pc.locator('.progressSteps .done').count(), 2)
  await pc.getByLabel('自选与新建会话').check()
  await click(pc, '允许配对')
  await pc.locator('.progressSteps .done').nth(2).waitFor()
  await mobile.locator('.threadRow').first().waitFor()
  assert.equal(await mobile.locator('.threadRow').count(), 3)
  await shot(mobile, 'phone')
  await mobile.getByLabel('置顶 优化移动端页面布局', { exact: true }).click()
  await mobile.reload()
  await mobile.locator('.threadRow').first().waitFor()
  assert.equal(
    await mobile.locator('.threadRow .title').first().textContent(),
    '优化移动端页面布局',
  )
  await mobile.getByLabel('取消置顶 优化移动端页面布局', { exact: true }).click()
  await mobile.locator('.threadRow').first().getByText('检查登录流程与会话恢复').waitFor()
  await mobile.setViewportSize({ width: 320, height: 680 })
  await mobile.getByRole('button', { name: /^未读/ }).click()
  const el = mobile.locator('.mobileTools')
  assert(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'mobile tools overflow')
  await mobile.getByRole('button', { name: /^全部会话/ }).click()
  await mobile.setViewportSize({ width: 393, height: 830 })
  await pc.locator('.device').getByText('在线', { exact: true }).waitFor()
  await shot(pc, 'paired-pc')
  await mobile.getByLabel('添加会话').click()
  await click(mobile, '选择已有会话')
  await mobile.locator('.choices .pick').nth(3).click()
  await mobile.locator('.choices .pick[aria-pressed=true]').nth(3).waitFor()
  await mobile.locator('.choices .pick').nth(3).click()
  await mobile.locator('.choices .pick[aria-pressed=true]').nth(3).waitFor({ state: 'detached' })
  await mobile.getByLabel('关闭', { exact: true }).click()
  await mobile.getByLabel('搜索', { exact: true }).click()
  await mobile.locator('input[type=search]').fill('Design')
  assert.equal(await mobile.locator('.threadRow').count(), 1)
  await mobile.getByLabel('清空搜索').click()
  await mobile.getByLabel('设置', { exact: true }).click()
  await mobile.getByText(/在电脑的设备列表中/).waitFor()
  // Preact keeps the old value until the relay confirms a permission change.
  // Wait for the new state on the phone instead of the local click's default action.
  const usagePermission = pc.getByRole('checkbox', { name: '查看额度' })
  assert.equal(await usagePermission.isChecked(), false)
  await usagePermission.click()
  await mobile.getByText('剩余 78%').waitFor()
  await shot(mobile, 'usage-settings')
  await mobile.getByLabel('会话', { exact: true }).click()
  await mobile.locator('.usagePanel').getByText('剩余 45%').waitFor()
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot(mobile, 'usage-list')
  await mobile.getByText('剩余 78%').waitFor()
  assert.equal(await usagePermission.isChecked(), true)
  await usagePermission.click()
  await mobile.getByText('剩余 78%').waitFor({ state: 'detached' })
  await mobile.getByLabel('设置', { exact: true }).click()
  await click(mobile, '深色')
  await mobile.getByLabel('会话', { exact: true }).click()
  await mobile.reload()
  await mobile.locator('.threadRow').first().waitFor()
  await mobile.locator('html[data-theme=dark]').waitFor()
  await mobile.locator('.threadRow').first().click()
  await mobile.locator('table').waitFor()
  await shot(mobile, 'chat-dark')
  await mobile.getByLabel('返回会话').click()
  await mobile.locator('.home').waitFor()
  await mobile.getByRole('button', { name: /^未读/ }).click()
  assert.equal(await mobile.locator('.threadRow').count(), 2)
  await mobile.getByRole('button', { name: /^全部会话/ }).click()
  await mobile.getByLabel('设置', { exact: true }).click()
  await click(mobile, '浅色')
  await mobile.getByLabel('会话', { exact: true }).click()
  await mobile.locator('.threadRow').first().click()
  await mobile.locator('table').waitFor()
  await mobile.locator('.katex-display').waitFor()
  assert.equal(await mobile.locator('.katex').count(), 2)
  await mobile.locator('.hljs-keyword').first().waitFor()
  await mobile.evaluate(() => document.fonts.ready)
  await shot(mobile, 'chat')
  await mobile.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text
        },
      },
    }),
  )
  await mobile.getByLabel('复制代码').click()
  assert.equal(
    await mobile.evaluate(() => window.copied),
    await mobile.locator('pre code').first().textContent(),
  )
  await mobile.getByLabel('查找消息', { exact: true }).click()
  const search = mobile.locator('.findPanel input')
  await search.fill('登录')
  await mobile.locator('article[data-result]').waitFor()
  const found = await mobile.locator('article[data-result]').getAttribute('id')
  await mobile.getByLabel('上一条匹配').click()
  assert.notEqual(await mobile.locator('article[data-result]').getAttribute('id'), found)
  await mobile.getByLabel('下一条匹配').click()
  await shot(mobile, 'find')
  await search.fill('不存在的字符串')
  await mobile.getByText('没有找到匹配的消息').waitFor()
  await search.press('Escape')
  await mobile.locator('.findPanel').waitFor({ state: 'detached' })
  await mobile.locator('.modelSummary').getByText('demo · 思考强度 低').waitFor()
  assert.equal(await mobile.getByLabel('模型与思考强度').count(), 0)
  assert.equal(
    await mobile
      .locator('.markdown p')
      .first()
      .evaluate((e) => getComputedStyle(e).textAlign),
    'justify',
  )
  assert.equal(
    await mobile
      .locator('.markdown pre')
      .first()
      .evaluate((e) => getComputedStyle(e).textAlign),
    'start',
  )
  await mobile.getByLabel('显示原文').last().click()
  await mobile.getByText(/### 验证完成/).waitFor()
  await mobile.getByLabel('显示排版').click()
  assert.equal(await mobile.getByText('查看更早消息').count(), 0)
  await mobile.locator('.timeline').evaluate((el) => (el.scrollTop = 0))
  await mobile.getByText('这是前一轮的历史。').waitFor()
  const raw = '  原文 👨‍💻\n  测试 "文本" <script>throw 1</script> \n\n'
  await mobile.locator('textarea').fill(raw)
  await mobile.getByLabel('排队发送').click()
  await mobile.locator('.queued').waitFor()
  assert.equal(f.codex.pending[0].text, raw)
  await shot(mobile, 'queued')
  const q = f.codex.pending.shift()
  f.codex.rows.push({ role: 'user', id: 'new', clientId: q.clientId, text: raw, time: Date.now() })
  await mobile.locator('.queued').waitFor({ state: 'detached' })
  assert.equal(await mobile.locator('.out .text').last().textContent(), raw)
  await ctx.setOffline(true)
  await mobile.getByRole('alert').waitFor()
  f.codex.rows.push({
    role: 'agent',
    id: 'xss',
    text: '<script>alert(1)</script> ![](https://untrusted.invalid/test)',
    time: Date.now(),
  })
  await ctx.setOffline(false)
  await mobile
    .locator('.markdown')
    .getByText(/alert\(1\)/)
    .waitFor()
  assert.equal(await mobile.locator('article script,article .markdown img').count(), 0)
  await mobile.getByLabel('返回会话').click()
  await mobile.getByLabel('添加会话').click()
  await click(mobile, '新建会话')
  await mobile.locator('.sheet .picker select').first().selectOption('demo')
  await mobile.locator('.sheet .picker select').nth(1).selectOption('high')
  await shot(mobile, 'new-thread')
  await mobile.locator('.sheet textarea').fill('来自手机的独立任务')
  f.codex.preferences = async () => ({ model: 'demo', effort: 'high', editable: true })
  f.codex.configure = async (thread, model, effort) => {
    f.codex.preferences = async () => ({ model, effort, editable: true })
    return f.codex.preferences()
  }
  await click(mobile, '新建并发送')
  await mobile.locator('.chathead').getByText('来自手机的独立任务').waitFor()
  await mobile.locator('.modelSummary').getByText('demo · 思考强度 高').waitFor()
  await mobile.getByLabel('模型与思考强度').click()
  await mobile.locator('.sheet .picker select').nth(1).selectOption('low')
  await click(mobile, '应用设置')
  await mobile.locator('.modelSummary').getByText('demo · 思考强度 低').waitFor()
  await pc.getByRole('checkbox', { name: '允许排队发送' }).click()
  await mobile.locator('.readonly').waitFor()
  await click(pc, '解绑')
  await click(pc, '取消')
  await click(pc, '解绑')
  await click(pc, '确认解绑')
  await mobile.getByText('连接你的电脑').waitFor()
  // Run the bundled page in its WebView mode with a simulated Android JS bridge.
  const app = await browser.newPage({ viewport: { width: 360, height: 760 } })
  app.setDefaultTimeout(6000)
  app.on('pageerror', (e) => errors.push(e))
  await app.addInitScript(() => {
    window.NativeCM = {
      post(s) {
        const { id, action, body } = JSON.parse(s)
        const sample = {
          bootstrap: { paired: false },
          scan: { url: 'pair-link' },
          connect: { id: 'pair', name: '工作电脑', code: '123456' },
          check: { waiting: false },
          list: {
            write: true,
            name: '工作电脑',
            threads: [{ id: 'one', project: 'Sample', title: '会话一' }],
          },
          models: { model: 'demo', effort: 'high', editable: false, models: [] },
          history: { messages: [], queue: [], write: true },
          send: { state: 'unknown' },
          watch: { watch: body.on },
        }
        if (action === 'send') (window.sentIds ??= []).push(body.id)
        setTimeout(() => window.cmReply(id, sample[action]), action === 'check' ? 180 : 5)
      },
    }
  })
  await app.goto(f.url)
  await app.getByText('连接你的电脑').waitFor()
  await shot(app, 'welcome')
  await click(app, '扫码配对')
  await app.getByText('会话一').waitFor()
  await click(app, '会话一')
  await app.locator('textarea').waitFor()
  await app.locator('textarea').fill('草稿测试')
  await app.locator('textarea').press('Control+Enter')
  await app.getByText(/未能确认是否入队/).waitFor()
  await app.evaluate(() => window.cmBack())
  await app.getByText(/草稿 ·/).waitFor()
  await click(app, '会话一')
  assert.equal(await app.locator('textarea').inputValue(), '草稿测试')
  await app.getByLabel('排队发送').click()
  await app.getByText(/未能确认是否入队/).waitFor()
  const ids = await app.evaluate(() => window.sentIds)
  assert.equal(ids.length, 2)
  assert.equal(ids[0], ids[1])
  await app.evaluate(() => window.cmBack())
  await app.getByLabel('设置', { exact: true }).click()
  await click(app, '重新扫码配对')
  await app.getByText('重新连接电脑').waitFor()
  await app.getByLabel('取消重新配对').click()
  await click(app, '后台消息提醒')
  await app.locator('.toggle.yes').waitFor()
  await click(app, '深色')
  await shot(app, 'settings')
  await click(app, '解除配对')
  await click(app, '取消')
  await app.locator('dialog').waitFor({ state: 'detached' })
  assert.equal(errors.length, 0)
  console.log(
    'Desktop + mobile flow, TLS pairing, history, queue, disconnect, XSS, readonly and revocation: passed',
  )
} catch (e) {
  await shot(pc, 'fail-desktop')
  if (mobile) await shot(mobile, 'fail-phone')
  throw e
} finally {
  await browser.close()
  f.relay.close()
}
