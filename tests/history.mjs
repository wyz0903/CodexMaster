// Exercise multi-page scrolling against a delayed Android bridge.
import assert from 'node:assert/strict'
export async function testHistory(browser, url) {
  const app = await browser.newPage({
    viewport: { width: 360, height: 750 },
    hasTouch: true,
    isMobile: true,
  })
  const errors = []
  app.on('pageerror', (e) => errors.push(e))
  app.setDefaultTimeout(5000)
  try {
    await app.addInitScript(() => {
      const range = (start, n) =>
        Array.from({ length: n }, (_, i) => ({
          id: String(start + i),
          role: 'user',
          text: '第 ' + (start + i) + ' 条消息，核对滚动位置。',
          time: Date.now(),
        }))
      window.counts = {}
      window.NativeCM = {
        post(raw) {
          const { action, id, body } = JSON.parse(raw)
          const responses = {
            bootstrap: { paired: true, name: '测试电脑' },
            list: {
              name: '测试电脑',
              write: true,
              threads: [{ id: 'test', title: '长会话', project: '检查项目' }],
            },
            models: { model: 'example', effort: 'medium', editable: false, models: [] },
          }
          let output = responses[action],
            delay = 1
          if (action === 'history') {
            const cursor = body.cursor || 'latest'
            window.counts[cursor] = (window.counts[cursor] || 0) + 1
            delay = body.cursor ? 160 : 5
            if (cursor === 'latest')
              output = { messages: range(35, 16), cursor: 'page2', write: true, queue: [] }
            if (cursor === 'page2')
              output = { messages: [...range(19, 16), ...range(34, 2)], cursor: 'empty' }
            if (cursor === 'empty') output = { messages: [], cursor: 'page3' }
            if (cursor === 'page3')
              output =
                window.counts.page3 === 1
                  ? { error: '临时断开', code: 'network' }
                  : { messages: range(3, 16), cursor: 'page4' }
            if (cursor === 'page4') output = { messages: range(1, 2), cursor: 'page4' }
          }
          setTimeout(() => window.cmReply(id, output), delay)
        },
      }
    })
    await app.goto(url)
    await app.getByText('长会话', { exact: true }).click()
    const list = app.locator('.timeline')
    const rows = app.locator('article')
    const waitRows = (n) =>
      app.waitForFunction((n) => document.querySelectorAll('article').length === n, n)
    const up = () =>
      list.evaluate((el) => {
        el.scrollTop = 20
        for (let i = 0; i < 10; i++) el.dispatchEvent(new Event('scroll'))
      })
    await waitRows(16)
    assert.ok(await list.evaluate((el) => el.scrollTop > 400))
    assert.equal(await app.getByText('查看更早消息').count(), 0)
    await up()
    const y = await app
      .locator('.out .text')
      .first()
      .evaluate((el) => el.getBoundingClientRect().top)
    await waitRows(24)
    const y2 = await app
      .locator('.out .text')
      .nth(8)
      .evaluate((el) => el.getBoundingClientRect().top)
    assert.ok(Math.abs(y2 - y) < 2, 'message moved after prepend: ' + y + ' -> ' + y2)
    await up()
    await waitRows(32)
    await up()
    await app.getByText('未能读取更早消息，点按重试').click()
    await waitRows(40)
    await up()
    await waitRows(48)
    await up()
    await waitRows(50)
    await up()
    await app.waitForTimeout(400)
    const counts = await app.evaluate(() => window.counts)
    assert.equal(counts.page2, 1)
    assert.equal(counts.empty, 1)
    assert.equal(counts.page3, 2)
    assert.equal(counts.page4, 1)
    const texts = await app.locator('article .text').allTextContents()
    assert.deepEqual(
      texts.map((t) => Number(t.split(' ')[1])),
      Array.from({ length: 50 }, (_, i) => i + 1),
    )
    await app.getByLabel('回到底部').click()
    await app.waitForFunction(() => {
      const el = document.querySelector('.timeline')
      return el.scrollHeight - el.scrollTop - el.clientHeight < 2
    })
    assert.equal(await rows.count(), 50)
    assert.deepEqual(errors, [])
    console.log(
      'History: 50 ordered messages, position held, prefetch, retry, repeated cursor and deduplication passed.',
    )
  } finally {
    await app.close()
  }
}
