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
      termId: payload.term_id,
    },
  }

  event.waitUntil(self.registration.showNotification(payload.title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()

  const notificationData = event.notification.data || {}
  const targetPath = event.action === 'mark-learnt' && notificationData.termId
    ? `/terms?mark_learnt_term_id=${notificationData.termId}`
    : notificationData.url || '/terms'
  const targetUrl = new URL(targetPath, self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const matchingClient = clients.find((client) => client.url === targetUrl)

      if (matchingClient) {
        return matchingClient.focus()
      }

      return self.clients.openWindow(targetUrl)
    })
  )
})
