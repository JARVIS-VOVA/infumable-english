import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { UserSessionsSettings } from './UserSessionsSettings'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), delete: vi.fn() } }))

const current = { id: 5, browserName: 'Chrome', platformName: 'macOS', current: true,
  signedInAt: '2026-12-01T10:15:00Z', lastActiveAt: '2026-12-04T14:40:00Z' }
const remote = { ...current, id: 6, browserName: 'Safari', platformName: 'iPhone', current: false }
const sessionPath = '/api/v1/user_sessions'

const showSettings = () => {
  const client = new QueryClient()
  render(<QueryClientProvider client={client}><UserSessionsSettings userId={17} /></QueryClientProvider>)
  return { user: userEvent.setup(), client }
}

beforeEach(() => vi.resetAllMocks())

it('lists device details and only exposes per-device sign-out for other sessions', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: { data: [current, remote] } })
  const { client } = showSettings()

  await screen.findByRole('heading', { name: 'Safari on iPhone' })
  expect(screen.getByRole('heading', { name: 'Chrome on macOS' })).toBeTruthy()
  expect(screen.getByText('This device')).toBeTruthy()
  expect(screen.getAllByText(/Signed in/)[0].querySelector('time')?.dateTime).toBe(current.signedInAt)
  expect(screen.getAllByText(/Last active/)[0].querySelector('time')?.dateTime).toBe(current.lastActiveAt)
  expect(screen.queryByRole('button', { name: 'Sign out Chrome on macOS' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Sign out Safari on iPhone' })).toBeTruthy()
  expect(client.getQueryData(['userSessions', 17])).toEqual([current, remote])
})

it('signs out a single other session and keeps the current device', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: { data: [current, remote] } })
    .mockResolvedValue({ data: { data: [current] } })
  vi.mocked(api.delete).mockResolvedValue({ status: 204 })
  const { user } = showSettings()

  await user.click(await screen.findByRole('button', { name: 'Sign out Safari on iPhone' }))

  expect(api.delete).toHaveBeenCalledExactlyOnceWith(`${sessionPath}/${remote.id}`)
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Safari on iPhone' })).toBeNull())
  expect(screen.getByText('This device')).toBeTruthy()
})

it('allows signing out other sessions even when they no longer appear active', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: { data: [current] } })
  vi.mocked(api.delete).mockResolvedValue({ status: 204 })
  const { user } = showSettings()

  await user.click(await screen.findByRole('button', { name: 'Sign out all other sessions' }))

  expect(api.delete).toHaveBeenCalledExactlyOnceWith(`${sessionPath}/others`, { data: { expectedUserId: 17 } })
  expect(screen.getByText('This device')).toBeTruthy()
})

it('offers independent retries after the list and the revoke fail', async () => {
  vi.mocked(api.get).mockRejectedValueOnce(new Error('list failed'))
    .mockResolvedValueOnce({ data: { data: [current, remote] } })
    .mockResolvedValue({ data: { data: [current] } })
  vi.mocked(api.delete).mockRejectedValueOnce(new Error('revoke failed')).mockResolvedValue({ status: 204 })
  const { user } = showSettings()

  await screen.findByRole('heading', { name: 'Could not load your sessions' })
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await user.click(await screen.findByRole('button', { name: 'Sign out all other sessions' }))
  await screen.findByRole('heading', { name: 'Could not sign out' })
  await user.click(screen.getByRole('button', { name: 'Try again' }))

  expect(api.delete).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Safari on iPhone' })).toBeNull())
})
