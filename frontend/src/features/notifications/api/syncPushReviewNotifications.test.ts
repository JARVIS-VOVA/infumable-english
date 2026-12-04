import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { syncPushReviewNotifications } from './syncPushReviewNotifications'

vi.mock('src/lib/axios', () => ({ default: { post: vi.fn() } }))

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  localStorage.clear()
})

it('closes and acknowledges only review tags confirmed by the server for the current account', async () => {
  const answered = 'b084224e-e5b6-461d-8e14-5ca513766e66'
  const unanswered = '39df0bfe-cb80-40b6-ab82-536ef6e6b59d'
  const close = vi.fn()
  const keep = vi.fn()
  const other = vi.fn()
  const subscription = { endpoint: 'https://example.com/device' }
  vi.stubGlobal('Notification', { permission: 'granted' })
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: vi.fn().mockResolvedValue({
        getNotifications: vi.fn().mockResolvedValue([
          { tag: `review-${answered}`, close },
          { tag: `review-${unanswered}`, close: keep },
          { tag: 'feedback-7', close: other },
        ]),
        pushManager: { getSubscription: async () => ({ ...subscription, toJSON: () => subscription }) },
      }),
    },
  })
  vi.mocked(api.post)
    .mockResolvedValueOnce({ data: { presentationIds: [answered, 'not-on-this-device'] } })
    .mockResolvedValueOnce({})

  const { signal } = new AbortController()
  await syncPushReviewNotifications(7, signal)

  expect(api.post).toHaveBeenNthCalledWith(
    1, '/api/v1/push_reviews/answered', { expectedUserId: 7, presentationIds: [answered, unanswered], subscription },
    expect.objectContaining({ signal }),
  )
  expect(close).toHaveBeenCalledOnce()
  expect(keep).not.toHaveBeenCalled()
  expect(other).not.toHaveBeenCalled()
  expect(api.post).toHaveBeenNthCalledWith(
    2, '/api/v1/push_reviews/dismissed', { expectedUserId: 7, presentationIds: [answered], subscription },
    expect.objectContaining({ signal }),
  )
})

it('retries a failed acknowledgment only for the same account and browser after closing the notification', async () => {
  const presentationId = 'b084224e-e5b6-461d-8e14-5ca513766e66'
  const close = vi.fn()
  const getNotifications = vi.fn()
    .mockResolvedValueOnce([{ tag: `review-${presentationId}`, close }])
    .mockResolvedValue([])
  let endpoint = 'https://example.com/device'
  vi.stubGlobal('Notification', { permission: 'granted' })
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: vi.fn().mockResolvedValue({
        getNotifications,
        pushManager: { getSubscription: async () => ({ endpoint, toJSON: () => ({ endpoint }) }) },
      }),
    },
  })
  const { signal } = new AbortController()
  vi.mocked(api.post)
    .mockResolvedValueOnce({ data: { presentationIds: [presentationId] } })
    .mockRejectedValueOnce(new Error('connection lost'))
    .mockResolvedValueOnce({})

  await expect(syncPushReviewNotifications(7, signal)).rejects.toThrow('connection lost')
  expect(close).toHaveBeenCalledOnce()
  await syncPushReviewNotifications(8, signal)
  endpoint = 'https://example.com/different-device'
  await syncPushReviewNotifications(7, signal)
  expect(api.post).toHaveBeenCalledTimes(2)
  endpoint = 'https://example.com/device'
  await syncPushReviewNotifications(7, signal)
  expect(api.post).toHaveBeenNthCalledWith(3, '/api/v1/push_reviews/dismissed', {
    expectedUserId: 7, presentationIds: [presentationId], subscription: { endpoint },
  }, expect.objectContaining({ signal }))
  await syncPushReviewNotifications(7, signal)
  expect(api.post).toHaveBeenCalledTimes(3)
})

it('closes newly answered notifications even when acknowledging earlier closures keeps failing', async () => {
  const first = 'b084224e-e5b6-461d-8e14-5ca513766e66'
  const second = '39df0bfe-cb80-40b6-ab82-536ef6e6b59d'
  const firstClose = vi.fn()
  const secondClose = vi.fn()
  const endpoint = 'https://example.com/device'
  vi.stubGlobal('Notification', { permission: 'granted' })
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: vi.fn().mockResolvedValue({
        getNotifications: vi.fn()
          .mockResolvedValueOnce([{ tag: `review-${first}`, close: firstClose }])
          .mockResolvedValueOnce([{ tag: `review-${second}`, close: secondClose }]),
        pushManager: { getSubscription: async () => ({ endpoint, toJSON: () => ({ endpoint }) }) },
      }),
    },
  })
  const { signal } = new AbortController()
  vi.mocked(api.post)
    .mockResolvedValueOnce({ data: { presentationIds: [first] } })
    .mockRejectedValueOnce(new Error('acknowledgment unavailable'))
    .mockResolvedValueOnce({ data: { presentationIds: [second] } })
    .mockRejectedValueOnce(new Error('acknowledgment unavailable'))

  await expect(syncPushReviewNotifications(7, signal)).rejects.toThrow('acknowledgment unavailable')
  await expect(syncPushReviewNotifications(7, signal)).rejects.toThrow('acknowledgment unavailable')

  expect(firstClose).toHaveBeenCalledOnce()
  expect(secondClose).toHaveBeenCalledOnce()
  expect(api.post).toHaveBeenNthCalledWith(4, '/api/v1/push_reviews/dismissed', {
    expectedUserId: 7, presentationIds: [first, second], subscription: { endpoint },
  }, expect.objectContaining({ signal }))
})

it('leaves a notification visible when the tab hides during the lookup', async () => {
  const id = 'b084224e-e5b6-461d-8e14-5ca513766e66'
  const close = vi.fn()
  const endpoint = 'https://example.com/device'
  vi.stubGlobal('Notification', { permission: 'granted' })
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: vi.fn().mockResolvedValue({
        getNotifications: vi.fn().mockResolvedValue([{ tag: `review-${id}`, close }]),
        pushManager: { getSubscription: async () => ({ endpoint, toJSON: () => ({ endpoint }) }) },
      }),
    },
  })
  vi.mocked(api.post).mockImplementationOnce(async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    return { data: { presentationIds: [id] } }
  })

  await syncPushReviewNotifications(7, new AbortController().signal)

  expect(close).not.toHaveBeenCalled()
  expect(api.post).toHaveBeenCalledOnce()
})
