import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getCurrentPushSubscription,
  getPushNotificationDeliveries,
  getPushSubscriptions,
  isPushNotificationSupported,
  renamePushSubscription,
  sendTestPushNotification,
  type PushNotificationDelivery,
  type PushSubscriptionDevice,
} from 'src/features/notifications/api/pushNotifications'
import type { PaginatedResponse } from 'src/types/pagination'
import { usePushSettings } from './usePushSettings'

vi.mock('src/features/notifications/api/pushNotifications', () => ({
  getCurrentPushSubscription: vi.fn(),
  getPushNotificationDeliveries: vi.fn(),
  getPushSubscriptions: vi.fn(),
  isPushNotificationSupported: vi.fn(),
  renamePushSubscription: vi.fn(),
  sendTestPushNotification: vi.fn(),
  deletePushSubscriptionDevice: vi.fn(),
  subscribeToPushNotifications: vi.fn(),
  updatePushSubscription: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))

const device: PushSubscriptionDevice = {
  id: 1, endpoint: 'https://fcm.googleapis.com/wp/browser', enabled: true, deviceName: 'Laptop',
  browserName: 'Chrome', platformName: 'macOS', lastDeliveryStatus: null, lastDeliveryError: null,
  lastDeliveryAt: null, lastSuccessfulDeliveryAt: null, lastFailedDeliveryAt: null, failureCount: 0,
  lastSeenAt: '2026-11-06T12:00:00Z', createdAt: '2026-11-06T12:00:00Z', updatedAt: '2026-11-06T12:00:00Z',
}

const history = (page: number): PaginatedResponse<PushNotificationDelivery> => ({
  data: [],
  meta: { currentPage: page, totalPages: 3, totalCount: 30, perPage: 10, prevPage: page - 1 || null, nextPage: page < 3 ? page + 1 : null },
})

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

const renderSettings = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => usePushSettings(1), { wrapper })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getPushSubscriptions).mockResolvedValue([device])
  vi.mocked(getPushNotificationDeliveries).mockImplementation(async (page = 1) => history(page))
  vi.mocked(getCurrentPushSubscription).mockResolvedValue(null)
  vi.mocked(isPushNotificationSupported).mockReturnValue(false)
  vi.mocked(sendTestPushNotification).mockResolvedValue({ ok: true })
})
afterEach(() => vi.unstubAllGlobals())

describe('push settings data loading', () => {
  it('keeps device name edits when changing delivery pages without refetching devices', async () => {
    const { result } = renderSettings()
    await waitFor(() => expect(result.current.pushDevices).toHaveLength(1))

    act(() => result.current.setDeviceNames({ [device.id]: 'Unsaved name' }))
    act(() => result.current.setDeliveryPage(2))
    await waitFor(() => expect(result.current.deliveryMeta?.currentPage).toBe(2))

    expect(result.current.deviceNames[device.id]).toBe('Unsaved name')
    expect(getPushSubscriptions).toHaveBeenCalledTimes(1)
  })

  it('ignores a previous page response arriving after the latest page', async () => {
    const secondPage = deferred<PaginatedResponse<PushNotificationDelivery>>()
    const thirdPage = deferred<PaginatedResponse<PushNotificationDelivery>>()
    vi.mocked(getPushNotificationDeliveries).mockImplementation((page = 1) => {
      if (page === 2) return secondPage.promise
      if (page === 3) return thirdPage.promise
      return Promise.resolve(history(page))
    })
    const { result } = renderSettings()
    await waitFor(() => expect(result.current.deliveryMeta?.currentPage).toBe(1))

    act(() => result.current.setDeliveryPage(2))
    await waitFor(() => expect(getPushNotificationDeliveries).toHaveBeenCalledWith(2, expect.any(AbortSignal)))
    act(() => result.current.setDeliveryPage(3))
    await waitFor(() => expect(getPushNotificationDeliveries).toHaveBeenCalledWith(3, expect.any(AbortSignal)))

    await act(async () => thirdPage.resolve(history(3)))
    await waitFor(() => expect(result.current.deliveryMeta?.currentPage).toBe(3))
    await act(async () => secondPage.resolve(history(2)))

    expect(result.current.deliveryMeta?.currentPage).toBe(3)
  })

  it('preserves local edits when refreshing device health after a test push', async () => {
    const { result } = renderSettings()
    await waitFor(() => expect(result.current.pushDevices).toHaveLength(1))
    act(() => result.current.setDeviceNames({ [device.id]: 'Unsaved name' }))

    await act(async () => result.current.handleSendTestNotification(device))

    expect(getPushSubscriptions).toHaveBeenCalledTimes(2)
    expect(result.current.deviceNames[device.id]).toBe('Unsaved name')
    expect(result.current.testingDeviceId).toBeNull()
  })

  it('does not overwrite edits made while a rename request is pending', async () => {
    const rename = deferred<PushSubscriptionDevice>()
    vi.mocked(renamePushSubscription).mockReturnValue(rename.promise)
    const { result } = renderSettings()
    await waitFor(() => expect(result.current.pushDevices).toHaveLength(1))
    act(() => result.current.setDeviceNames({ [device.id]: 'First name' }))

    let pendingRename!: Promise<void>
    act(() => { pendingRename = result.current.handleRenameDevice(device) })
    await waitFor(() => expect(renamePushSubscription).toHaveBeenCalledWith(device.id, 'First name'))
    act(() => result.current.setDeviceNames({ [device.id]: 'Newer unsaved name' }))
    await act(async () => {
      rename.resolve({ ...device, deviceName: 'First name' })
      await pendingRename
    })

    expect(result.current.deviceNames[device.id]).toBe('Newer unsaved name')
    expect(result.current.pushDevices[0].deviceName).toBe('First name')
  })

  it('checks browser access even when loading devices fails', async () => {
    vi.stubGlobal('Notification', { permission: 'granted' })
    vi.mocked(isPushNotificationSupported).mockReturnValue(true)
    vi.mocked(getCurrentPushSubscription).mockResolvedValue({ endpoint: device.endpoint } as PushSubscription)
    vi.mocked(getPushSubscriptions).mockRejectedValue(new Error('unavailable'))
    const { result } = renderSettings()

    await waitFor(() => expect(result.current.isCheckingNotifications).toBe(false))

    expect(result.current.currentEndpoint).toBe(device.endpoint)
    expect(result.current.notificationPermission).toBe('granted')
  })
})
