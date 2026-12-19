// Never cache API responses, sessions, or cross-origin requests.
const version = 'codexmaster-shell-5'
const shell = new Set([
  '/',
  '/index.html',
  '/main.js',
  '/theme.js',
  '/chunk.js',
  '/syntax.js',
  '/markdown.js',
  '/katex.js',
  '/main.css',
  '/math.css',
  '/icon.png',
  '/icon192.png',
  '/app.webmanifest',
])
self.addEventListener('install', (e) => e.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names
          .filter((n) => n.startsWith('codexmaster-shell-') && n !== version)
          .map((n) => caches.delete(n)),
      )
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (e) => {
  const { origin, pathname } = new URL(e.request.url)
  if (e.request.method !== 'GET' || origin !== self.location.origin || !shell.has(pathname)) return
  e.respondWith(
    (async () => {
      try {
        const response = await fetch(e.request)
        if (response.ok) {
          const copy = response.clone()
          e.waitUntil(
            caches
              .open(version)
              .then((cache) => cache.put(pathname, copy))
              .catch(() => {}),
          )
        }
        return response
      } catch {
        return (await caches.match(pathname, { cacheName: version })) || Response.error()
      }
    })(),
  )
})
