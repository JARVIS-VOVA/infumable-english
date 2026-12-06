import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { getCurrentPushSubscription } from 'src/features/notifications/api/pushNotifications'
import { logout } from './logout'

vi.mock('src/lib/axios', () => ({ default: { delete: vi.fn() } }))
vi.mock('src/features/notifications/api/pushNotifications', () => ({ getCurrentPushSubscription: vi.fn() }))

beforeEach(() => vi.clearAllMocks())

describe('logout push binding', () => {
  it('passes the account and exact browser proof for sign-out from a stale tab', async () => {
    const subscription = { endpoint: 'https://fcm.googleapis.com/wp/browser', keys: { p256dh: 'public-key', auth: 'secret' } }
    vi.mocked(getCurrentPushSubscription).mockResolvedValue({
      endpoint: subscription.endpoint,
      expirationTime: null,
      options: { applicationServerKey: null, userVisibleOnly: true },
      getKey: () => null,
      toJSON: () => subscription,
      unsubscribe: async () => true,
    })

    await logout(7)

    expect(api.delete).toHaveBeenCalledWith('/api/v1/sessions', {
      data: { expectedUserId: 7, subscription },
    })
  })

  it('still signs out when browser push APIs fail', async () => {
    vi.mocked(getCurrentPushSubscription).mockRejectedValue(new Error('browser API unavailable'))

    await logout(7)

    expect(api.delete).toHaveBeenCalledWith('/api/v1/sessions', { data: { expectedUserId: 7, subscription: undefined } })
  })
})
