import api from 'src/lib/axios'
import { requiresHomeScreenForPush } from 'src/lib/appInstallation'
import { BACKEND_URL } from 'src/config/env'
import type { PaginatedResponse } from 'src/types/pagination'

type VapidPublicKeyResponse = {
  publicKey: string
}

export type PushSubscriptionDevice = {
  id: number
  endpoint: string
  enabled: boolean
  deviceName: string
  browserName: string | null
  platformName: string | null
  lastDeliveryStatus: string | null
  lastDeliveryError: string | null
  lastDeliveryAt: string | null
  lastSeenAt: string
  createdAt: string
  updatedAt: string
}

export type PushNotificationDelivery = {
  id: number
  status: 'sent' | 'failed'
  title: string
  body: string
  url: string
  responseCode: string | null
  errorMessage: string | null
  sentAt: string
  termId: number | null
  termPhrase: string | null
  pushSubscriptionId: number | null
  deviceName: string | null
  answer?: 'remember' | 'forgot'
  answeredAt?: string
  lateAnswer?: 'remember' | 'forgot'
  lateAnsweredAt?: string
  dismissedAt?: string
}

type PushSubscriptionDevicesResponse = {
  data: PushSubscriptionDevice[]
}

type BrowserPushSubscriptionResult = {
  browserSubscription: PushSubscription
  device: PushSubscriptionDevice
}

const getVapidPublicKey = (): Promise<string> => {
  return api
    .get<VapidPublicKeyResponse>('/api/v1/push_subscriptions/vapid_public_key')
    .then((res) => res.data.publicKey)
}

const savePushSubscription = (subscription: PushSubscription): Promise<PushSubscriptionDevice> => {
  return api
    .post('/api/v1/push_subscriptions', {
      subscription: subscription.toJSON(),
    })
    .then((res) => res.data)
}

export const getPushSubscriptions = (signal?: AbortSignal): Promise<PushSubscriptionDevice[]> => {
  return api
    .get<PushSubscriptionDevicesResponse>('/api/v1/push_subscriptions', { signal })
    .then((res) => res.data.data)
}

export const updatePushSubscription = (id: number, enabled: boolean): Promise<PushSubscriptionDevice> => {
  return api
    .patch<PushSubscriptionDevice>(`/api/v1/push_subscriptions/${id}`, {
      pushSubscription: { enabled },
    })
    .then((res) => res.data)
}

export const renamePushSubscription = (id: number, deviceName: string): Promise<PushSubscriptionDevice> => {
  return api
    .patch<PushSubscriptionDevice>(`/api/v1/push_subscriptions/${id}`, {
      pushSubscription: { deviceName },
    })
    .then((res) => res.data)
}

export const getPushNotificationDeliveries = (page = 1, signal?: AbortSignal): Promise<PaginatedResponse<PushNotificationDelivery>> => {
  return api
    .get<PaginatedResponse<PushNotificationDelivery>>('/api/v1/push_notification_deliveries', { params: { page }, signal })
    .then((res) => res.data)
}

export const sendTestPushNotification = (id?: number): Promise<{ ok: boolean }> => {
  return api.post('/api/v1/push_subscriptions/test', { pushSubscription: { id } }).then((res) => res.data)
}

export const deletePushSubscription = (subscription: PushSubscription): Promise<void> => {
  return api
    .delete('/api/v1/push_subscriptions', {
      data: { subscription: { endpoint: subscription.endpoint } },
    })
    .then(() => undefined)
}

export const deletePushSubscriptionDevice = (id: number): Promise<void> => {
  return api.delete(`/api/v1/push_subscriptions/${id}`).then(() => undefined)
}

const APP_WORKER_SCOPE = '/'

const isServiceWorkerSupported = () => window.isSecureContext && 'serviceWorker' in navigator

export const isPushNotificationSupported = () =>
  isServiceWorkerSupported() &&
  typeof window.PushManager === 'function' &&
  typeof window.Notification?.requestPermission === 'function' &&
  !requiresHomeScreenForPush()

export const getCurrentPushSubscription = async (): Promise<PushSubscription | null> => {
  if (!isPushNotificationSupported()) {
    return null
  }

  const registration = await navigator.serviceWorker.getRegistration(APP_WORKER_SCOPE)
  return registration?.pushManager.getSubscription() ?? null
}

export const reconcilePushBrowserOwner = async (expectedUserId: number, signal: AbortSignal) => {
  const subscription = await getCurrentPushSubscription()
  if (!subscription || signal.aborted) return

  await api.post('/api/v1/push_subscriptions/reconcile_browser_owner', {
    expectedUserId,
    subscription: subscription.toJSON(),
  }, { signal, timeout: 8000 })
}

const pushWorkerUrl = () => {
  const apiBase = new URL(BACKEND_URL || '/', window.location.origin)
  apiBase.pathname = `${apiBase.pathname.replace(/\/$/, '')}/`
  return `/sw.js?${new URLSearchParams({ api_base: apiBase.href })}`
}

const registerPushWorker = () =>
  navigator.serviceWorker.register(pushWorkerUrl(), { scope: APP_WORKER_SCOPE })

export const registerAppServiceWorker = async () => {
  if (isServiceWorkerSupported()) await registerPushWorker()
}

export const subscribeToPushNotifications = async (): Promise<BrowserPushSubscriptionResult> => {
  if (!isPushNotificationSupported()) {
    throw new Error('Push notifications are not supported in this browser')
  }

  const permission = await requestNotificationPermission()
  if (permission !== 'granted') {
    throw new Error('Notifications permission was not granted')
  }

  const registration = await registerPushWorker()
  const readyRegistration = await navigator.serviceWorker.ready
  const activeRegistration = readyRegistration || registration
  const publicKey = await getVapidPublicKey()
  const applicationServerKey = urlBase64ToUint8Array(publicKey)
  const existingSubscription = await activeRegistration.pushManager.getSubscription()

  if (existingSubscription) {
    if (!subscriptionUsesApplicationServerKey(existingSubscription, applicationServerKey)) {
      await deletePushSubscription(existingSubscription)
      await existingSubscription.unsubscribe()
    } else {
      const device = await savePushSubscription(existingSubscription)
      return { browserSubscription: existingSubscription, device }
    }
  }

  const subscription = await activeRegistration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  })

  const device = await savePushSubscription(subscription)
  return { browserSubscription: subscription, device }
}

const subscriptionUsesApplicationServerKey = (
  subscription: PushSubscription,
  applicationServerKey: Uint8Array<ArrayBuffer>
) => {
  const existingKey = subscription.options.applicationServerKey

  if (!existingKey) {
    return false
  }

  const existingBytes = new Uint8Array(existingKey)

  if (existingBytes.byteLength !== applicationServerKey.byteLength) {
    return false
  }

  for (let index = 0; index < existingBytes.byteLength; index += 1) {
    if (existingBytes[index] !== applicationServerKey[index]) {
      return false
    }
  }

  return true
}

const requestNotificationPermission = async (): Promise<NotificationPermission> => {
  if (Notification.permission === 'granted') {
    return 'granted'
  }

  if (Notification.permission === 'denied') {
    return 'denied'
  }

  return Notification.requestPermission()
}

const urlBase64ToUint8Array = (base64String: string): Uint8Array<ArrayBuffer> => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = `${base64String}${padding}`.replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const output = new Uint8Array(rawData.length)

  for (let index = 0; index < rawData.length; index += 1) {
    output[index] = rawData.charCodeAt(index)
  }

  return output
}
