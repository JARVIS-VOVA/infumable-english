import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import type { AuthUser } from 'src/features/auth/types'
import { ProfileSettings } from './ProfileSettings'
import { NotificationScheduleSettings } from './NotificationScheduleSettings'

vi.mock('src/lib/axios', () => ({ default: { patch: vi.fn() } }))

const user: AuthUser = {
  id: 1, email: 'user@example.com', username: 'original', notificationsEnabled: true,
  notificationAllowedStartHour: 9, notificationAllowedEndHour: 21, notificationTimeZone: 'UTC',
}

const forms = (value = user) => <>
  <ProfileSettings user={value} />
  <NotificationScheduleSettings user={value} />
</>

const renderForms = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}>{forms()}</QueryClientProvider>)
}

beforeEach(() => vi.clearAllMocks())

describe('settings drafts', () => {
  it('keeps the edited username through rerenders and submits it', async () => {
    vi.mocked(api.patch).mockResolvedValue({ data: { ...user, username: 'new-name' } })
    renderForms()
    const actions = userEvent.setup()
    const username = screen.getByLabelText('Username') as HTMLInputElement

    await actions.clear(username)
    await actions.type(username, 'new-name')
    await actions.selectOptions(screen.getByLabelText('From'), '10')

    expect(username.value).toBe('new-name')
    await actions.click(screen.getByRole('button', { name: 'Save Username' }))
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/v1/current_user', { user: { username: 'new-name' } }))
  })

  it('keeps all edited schedule fields and sends the selected values', async () => {
    vi.mocked(api.patch).mockResolvedValue({ data: user })
    renderForms()
    const actions = userEvent.setup()

    await actions.click(screen.getByLabelText('Notifications enabled'))
    await actions.selectOptions(screen.getByLabelText('From'), '22')
    await actions.selectOptions(screen.getByLabelText('To'), '6')
    await actions.clear(screen.getByLabelText('Timezone'))
    await actions.type(screen.getByLabelText('Timezone'), 'Europe/Kyiv')
    await actions.click(screen.getByRole('button', { name: 'Save Notifications' }))

    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/v1/current_user', {
      user: {
        notificationsEnabled: false, notificationAllowedStartHour: 22,
        notificationAllowedEndHour: 6, notificationTimeZone: 'Europe/Kyiv',
      },
    }))
  })

  it('does not silently replace a saved UTC preference', () => {
    renderForms()

    expect((screen.getByLabelText('Timezone') as HTMLInputElement).value).toBe('UTC')
    expect(api.patch).not.toHaveBeenCalled()
  })
})
