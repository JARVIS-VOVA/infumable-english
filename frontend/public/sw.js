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
    actions: payload.actions || [],
    data: {
      url: payload.url || '/terms',
    },
  }

  event.waitUntil(self.registration.showNotification(payload.title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(handleNotificationClick(event))
})

const SESSION_REQUEST_LOCK = 'infumable-account-session'
const SESSION_REFRESH_LOCK = 'infumable-account-refresh'
const REVIEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function withSessionLock(name, mode, signal, callback) {
  if (signal.aborted) return Promise.reject(signal.reason)
  return self.navigator.locks?.request(name, { mode, signal }, callback) ?? callback()
}

async function handleNotificationClick(event) {
  const target = notificationUrl(event.notification.data)
  const presentationId = target.searchParams.get('push_review')
  const termId = target.searchParams.get('term_id')
  const validReview = REVIEW_ID.test(presentationId || '') && /^[1-9]\d*$/.test(termId || '') && Number.isSafeInteger(Number(termId))
  if (validReview && ['remember', 'forgot'].includes(event.action)) {
    const outcome = await answerReview(presentationId, termId, event.action)
    if (outcome === 'saved') return
    target.searchParams.set('push_answer', outcome || 'unconfirmed')
  }

  const outcome = target.searchParams.get('push_answer')
  const signIn = validReview && outcome === 'sign_in'
  const openReview = validReview && !event.action
  const checkAccount = signIn || openReview
  const destination = checkAccount ? signInForReview(target) : target
  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (checkAccount) return await openReviewWithSessionCheck(clients, target, destination)

    const client = clients.find(({ url }) => url === destination.href)
    return await (client ? client.focus() : self.clients.openWindow(destination.href))
  } catch (error) {
    if (signIn) {
      return showReviewLink('Sign in to answer', 'Open the app to sign in and return to the card.', target, presentationId)
    }
    if (outcome === 'answered') return
    if (outcome === 'unconfirmed') {
      // NOTE: A slow failure can outlive the permission to open a window from this click.
      return showReviewLink('Review answer unconfirmed', 'Open the card to check your connection and choose an answer.', target, presentationId)
    }
    if (openReview) return showReviewLink('Open your review', 'Open the app to check your session and return to the card.', target, presentationId)
    throw error
  }
}

async function openReviewWithSessionCheck(clients, target, destination) {
  const review = new URL(target)
  review.searchParams.delete('push_answer')
  const eligible = clients.filter(isAppWindow)
  const exact = eligible.find(({ url }) => url === destination.href || url === target.href || url === review.href)
  // NOTE: matchAll supplies the remaining app windows in most-recently-focused order.
  const ordered = exact ? [exact, ...eligible.filter((client) => client !== exact)] : eligible

  for (const client of ordered) {
    const opened = await client.navigate(destination.href).catch(() => null)
    if (opened) return await opened.focus?.()
  }

  const opened = await self.clients.openWindow(destination.href)
  if (opened === null) throw new Error('Sign-in window could not open')
  return await opened?.focus?.()
}

function isAppWindow(client) {
  if (typeof client.navigate !== 'function' || (client.frameType && !['top-level', 'auxiliary'].includes(client.frameType))) return false
  try {
    const url = new URL(client.url)
    return url.origin === self.location.origin && (url.pathname === '/' || url.pathname === '/index.html' ||
      /^\/(?:terms|sources|settings|login|signup|policy)(?:\/|$)/.test(url.pathname))
  } catch {
    return false
  }
}

function showReviewLink(title, body, target, presentationId) {
  return self.registration.showNotification(title, {
    body, icon: '/logo192.png', tag: `review-${presentationId}`, data: { url: target.href },
  })
}

function signInForReview(target) {
  const signIn = new URL('/login', self.location.origin)
  signIn.searchParams.set('term_id', target.searchParams.get('term_id') || '')
  signIn.searchParams.set('push_review', target.searchParams.get('push_review') || '')
  const answer = target.searchParams.get('push_answer')
  if (answer === 'unconfirmed' || answer === 'answered') signIn.searchParams.set('push_answer', answer)
  return signIn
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

async function answerReview(presentationId, termId, answer) {
  const apiBase = new URL(self.location.href).searchParams.get('api_base')
  if (!apiBase) return false

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const base = new URL(apiBase)
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) return false
    const url = new URL(`api/v1/push_reviews/${encodeURIComponent(presentationId)}/answer`, base)
    const subscription = await self.registration.pushManager.getSubscription()
    if (!subscription) return false

    const signal = controller.signal
    const sendAnswer = () => fetch(url, {
      method: 'POST',
      credentials: 'include',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ term_id: termId, answer, subscription: subscription.toJSON() }),
      signal,
    })
    const response = await withSessionLock(SESSION_REQUEST_LOCK, 'shared', signal, async () => {
      const initial = await sendAnswer()
      if (initial.status !== 401) return initial
      const authenticated = await restoreReviewSession(base, signal)
      return authenticated ? sendAnswer() : initial
    })
    if (response.status === 401) return 'sign_in'
    if (response.status === 409) {
      const conflict = await response.json()
      return conflict?.code === 'push_review_answered' ? 'answered' : false
    }
    if (!response.ok) return false

    const result = await response.json()
    return result?.card?.id === Number(termId) ? 'saved' : false
  } catch {
    return false
  } finally {
    clearTimeout(timeout)
  }
}

function restoreReviewSession(base, signal) {
  return withSessionLock(SESSION_REFRESH_LOCK, 'exclusive', signal, async () => {
    const options = { credentials: 'include', redirect: 'error', cache: 'no-store', signal }
    const status = await fetch(new URL('api/v1/sessions', base), options)
    if (status.status === 200) {
      const session = await status.json()
      if (typeof session?.authenticated === 'boolean') return session.authenticated
      throw new Error('Invalid session response')
    }
    if (status.status !== 401) throw new Error('Could not check the session')

    const refresh = await fetch(new URL('api/v1/sessions/refresh', base), {
      ...options, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    })
    if (refresh.status === 204) return true
    if (refresh.status === 401) return false
    throw new Error('Could not refresh the session')
  })
}
