import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { getCurrentPushSubscription } from 'src/features/notifications/api/pushNotifications'
import { logout } from './logout'

vi.mock('src/lib/axios', () => ({ default: { delete: vi.fn() } }))
vi.mock('src/features/notifications/api/pushNotifications', () => ({ getCurrentPushSubscription: vi.fn() }))

beforeEach(() => vi.clearAllMocks())

describe('logout push binding', () => {
  it('passes the current browser endpoint to disable only that subscription', async () => {
    vi.mocked(getCurrentPushSubscription).mockResolvedValue({ endpoint: 'https://fcm.googleapis.com/wp/browser' } as PushSubscription)

    await logout()

    expect(api.delete).toHaveBeenCalledWith('/api/v1/sessions', {
      data: { pushEndpoint: 'https://fcm.googleapis.com/wp/browser' },
    })
  })

  it('still signs out when browser push APIs fail', async () => {
    vi.mocked(getCurrentPushSubscription).mockRejectedValue(new Error('browser API unavailable'))

    await logout()

    expect(api.delete).toHaveBeenCalledWith('/api/v1/sessions', { data: { pushEndpoint: undefined } })
  })
})
