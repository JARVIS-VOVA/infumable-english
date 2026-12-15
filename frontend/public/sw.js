self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.mode !== 'navigate' || request.destination !== 'document') return

  const { origin, pathname } = new URL(request.url)
  if (origin !== self.location.origin || pathname === '/api' || pathname.startsWith('/api/')) return

  const startedOffline = !self.navigator.onLine
  event.respondWith(fetch(request, { cache: 'no-store' }).catch((error) => {
    if (request.signal.aborted) throw error
    return offlineNavigation(startedOffline || !self.navigator.onLine)
  }))
})

function offlineNavigation(wasOffline) {
  const title = wasOffline ? 'No internet connection' : 'Could not reach Infumable English'
  return new Response(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Infumable English</title>
<style>
  :root { color-scheme: light dark; font: 100%/1.5 system-ui, sans-serif; }
  body { margin: 0; padding: 1.5rem; min-height: 100vh; box-sizing: border-box; display: grid; place-items: center; background: #f8fafc; color: #0f172a; }
  main { width: 100%; max-width: 28rem; padding: 1.5rem; box-sizing: border-box; border: 1px solid #e2e8f0; border-radius: 1rem; background: #fff; }
  h1 { margin: 0; font-size: 1.25rem; }
  p { margin: .5rem 0 1.25rem; }
  a { display: inline-flex; align-items: center; min-height: 3rem; padding: 0 1rem; border: 1px solid; border-radius: .75rem; color: inherit; font-weight: 600; }
  a:focus-visible { outline: 2px solid; outline-offset: 3px; }
  @media (prefers-color-scheme: dark) {
    body { background: #0a0a0c; color: #f8fafc; }
    main { background: #15151a; border-color: #334155; }
  }
</style>
<main>
  <h1>${title}</h1>
  <p>Check your internet connection and try again.</p>
  <a href="">Try again</a>
</main>
<script>
  let waitingForConnection = ${wasOffline} || !navigator.onLine
  let reloadRequested = false
  const reconnect = () => {
    if (!waitingForConnection || !navigator.onLine || reloadRequested) return
    reloadRequested = true
    window.location.reload()
  }
  window.addEventListener('offline', () => { waitingForConnection = true })
  window.addEventListener('online', reconnect)
  reconnect()
</script>
</html>`, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}
self.addEventListener('push', (event) => {
  const fallback = {
    title: 'Infumable English',
    body: 'Time to review a term',
    url: '/terms',
    tag: 'infumable-english',
  }

  let payload = fallback

  if (event.data) {
    try {
      payload = { ...fallback, ...event.data.json() }
    } catch (_error) {
      payload = { ...fallback, body: event.data.text() }
    }
  }

  const options = {
    body: payload.body,
    icon: payload.icon || '/logo192.png',
    badge: payload.badge || '/logo192.png',
    tag: payload.tag,
    data: {
      url: payload.url || '/terms',
      termId: payload.term_id,
    },
  }

  event.waitUntil(self.registration.showNotification(payload.title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(openNotification(event.notification.data))
})

async function openNotification(data) {
  const target = notificationUrl(data)
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const client = clients.find(({ url }) => url === target.href)
  return await (client ? client.focus() : self.clients.openWindow(target.href))
}

function notificationUrl(data) {
  const words = new URL('/terms', self.location.origin)
  try {
    const target = new URL(data?.url || words, self.location.origin)
    if (target.origin === words.origin && target.pathname === words.pathname) {
      if (!data?.url && Number.isSafeInteger(data?.termId) && data.termId > 0) {
        target.searchParams.set('term_id', data.termId)
      }
      return target
    }
  } catch {
    return words
  }
  return words
}
