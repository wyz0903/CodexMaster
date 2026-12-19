// Only the application shell is cached. Conversations and credentials never enter Cache Storage.
const version = 'codexmaster-shell-4'
self.addEventListener('install', (e) => e.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (e) =>
  e.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.delete('codexmaster-shell-1'),
      caches.delete('codexmaster-shell-2'),
      caches.delete('codexmaster-shell-3'),
    ]),
  ),
)
self.addEventListener('fetch', (e) => {
  if (
    e.request.method !== 'GET' ||
    ![
      '/',
      '/main.js',
      '/theme.js',
      '/main.css',
      '/math.css',
      '/icon.png',
      '/icon192.png',
      '/app.webmanifest',
    ].includes(new URL(e.request.url).pathname)
  )
    return
  e.respondWith(
    (async () => {
      const cache = await caches.open(version)
      try {
        const r = await fetch(e.request)
        if (r.ok) await cache.put(new URL(e.request.url).pathname, r.clone())
        return r
      } catch {
        return (await cache.match(new URL(e.request.url).pathname)) || Response.error()
      }
    })(),
  )
})
