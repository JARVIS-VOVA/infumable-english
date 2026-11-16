import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { getUser } from './getUser'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn() } }))
beforeEach(() => vi.clearAllMocks())

it('treats an expired session as signed out', async () => {
  vi.mocked(api.get).mockRejectedValue({ isAxiosError: true, response: { status: 401 } })

  await expect(getUser()).resolves.toBeNull()
})

it('preserves a server or connection error instead of treating it as logout', async () => {
  const error = { isAxiosError: true, response: { status: 503 } }
  vi.mocked(api.get).mockRejectedValue(error)

  await expect(getUser()).rejects.toBe(error)
})
