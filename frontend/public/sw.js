self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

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

async function handleNotificationClick(event) {
  const target = notificationUrl(event.notification.data)
  const presentationId = target.searchParams.get('push_review')
  if (target.pathname === '/terms' && presentationId && ['remember', 'forgot'].includes(event.action)) {
    const confirmed = await answerReview(presentationId, target.searchParams.get('term_id'), event.action)
    if (confirmed) return
    target.searchParams.set('push_answer', 'unconfirmed')
  }

  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const client = clients.find(({ url }) => url === target.href)
    return await (client ? client.focus() : self.clients.openWindow(target.href))
  } catch (error) {
    if (target.searchParams.get('push_answer') !== 'unconfirmed') throw error

    // NOTE: A slow failure can outlive the permission to open a window from this click.
    return self.registration.showNotification('Review answer unconfirmed', {
      body: 'Open the card to check your connection and choose an answer.',
      icon: '/logo192.png',
      tag: `review-${presentationId}`,
      data: { url: target.href },
    })
  }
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

    const response = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ term_id: termId, answer, subscription: subscription.toJSON() }),
      signal: controller.signal,
    })
    if (!response.ok) return false

    const result = await response.json()
    return result?.card?.id === Number(termId)
  } catch {
    return false
  } finally {
    clearTimeout(timeout)
  }
}
