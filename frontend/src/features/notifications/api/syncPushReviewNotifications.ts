import api from 'src/lib/axios'

const REVIEW_TAG = /^review-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/
const PRESENTATION_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/
const MAX_PRESENTATIONS = 30
const MAX_PENDING_ACKNOWLEDGMENTS = 100
const pendingInMemory = new Map<string, string[]>()
type BrowserProof = { expectedUserId: number; subscription: PushSubscriptionJSON }

async function acknowledgmentKey(userId: number, endpoint: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  const browser = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `push-review-closed:${userId}:${browser}`
}

function pendingAcknowledgments(key: string) {
  const fallback = pendingInMemory.get(key)
  if (fallback) return fallback

  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === 'string' && PRESENTATION_ID.test(id)).slice(-MAX_PENDING_ACKNOWLEDGMENTS)
      : []
  } catch {
    return []
  }
}

function updatePendingAcknowledgments(key: string, ids: string[]) {
  const bounded = ids.slice(-MAX_PENDING_ACKNOWLEDGMENTS)
  try {
    if (bounded.length) localStorage.setItem(key, JSON.stringify(bounded))
    else localStorage.removeItem(key)
    pendingInMemory.delete(key)
  } catch {
    pendingInMemory.set(key, bounded)
  }
}

async function acknowledgeClosed(key: string, proof: BrowserProof, signal: AbortSignal) {
  const ids = pendingAcknowledgments(key)
  for (let index = 0; index < ids.length && !signal.aborted && document.visibilityState === 'visible'; index += MAX_PRESENTATIONS) {
    const presentationIds = ids.slice(index, index + MAX_PRESENTATIONS)
    await api.post('/api/v1/push_reviews/dismissed', { ...proof, presentationIds }, { signal, timeout: 8000 })
    updatePendingAcknowledgments(key, pendingAcknowledgments(key).filter((id) => !presentationIds.includes(id)))
  }
}

export async function syncPushReviewNotifications(expectedUserId: number, signal: AbortSignal) {
  if (!('serviceWorker' in navigator) || window.Notification?.permission !== 'granted') return
  const registration = await navigator.serviceWorker.getRegistration('/')
  if (!registration || typeof registration.getNotifications !== 'function') return

  const notifications = new Map<string, Notification>()
  for (const notification of await registration.getNotifications()) {
    const id = REVIEW_TAG.exec(notification.tag)?.[1]
    if (id) notifications.set(id, notification)
  }
  const subscription = await registration.pushManager?.getSubscription()
  if (!subscription || signal.aborted) return
  const proof = { expectedUserId, subscription: subscription.toJSON() }
  const key = await acknowledgmentKey(expectedUserId, subscription.endpoint)
  const ids = [...notifications.keys()]
  try {
    for (let index = 0; index < ids.length && !signal.aborted; index += MAX_PRESENTATIONS) {
      const presentationIds = ids.slice(index, index + MAX_PRESENTATIONS)
      const { data } = await api.post<{ presentationIds: string[] }>(
        '/api/v1/push_reviews/answered', { ...proof, presentationIds }, { signal, timeout: 8000 },
      )
      if (signal.aborted || document.visibilityState !== 'visible' || !Array.isArray(data?.presentationIds)) return

      for (const id of presentationIds) {
        if (!data.presentationIds.includes(id)) continue
        const notification = notifications.get(id)
        if (!notification) continue
        notification.close()
        updatePendingAcknowledgments(key, [...new Set([...pendingAcknowledgments(key), id])])
      }
    }
  } finally {
    await acknowledgeClosed(key, proof, signal)
  }
}
