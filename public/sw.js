// Network-first; cache hanya sebagai cadangan untuk shell aplikasi
self.addEventListener('fetch', (e) => {
  const { pathname } = new URL(e.request.url)
  if (e.request.method !== 'GET' || pathname.startsWith('/tracks/')) return
  e.respondWith(caches.open('shell-v1').then(async (c) => {
    try { const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r }
    catch { return (await c.match(e.request)) ?? Response.error() }
  }))
})
