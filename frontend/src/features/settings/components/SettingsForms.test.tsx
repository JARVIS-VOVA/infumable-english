import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Fragment } from 'react'
import toast from 'react-hot-toast'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { useUser } from 'src/features/auth/api/getUser'
import type { AuthUser } from 'src/features/auth/types'
import { ProfileSettings } from './ProfileSettings'
import { NotificationScheduleSettings } from './NotificationScheduleSettings'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn() } }))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))

const user: AuthUser = {
  id: 1, email: 'user@example.com', username: 'original', notificationsEnabled: true,
  notificationsPaused: false, notificationIntervalHours: 1,
  notificationAllowedStartHour: 9, notificationAllowedEndHour: 21, notificationTimeZone: 'UTC',
}

const otherUser: AuthUser = {
  ...user, id: 2, email: 'other@example.com', username: 'other', notificationIntervalHours: 4,
}

const Forms = () => {
  const { data: user } = useUser()
  return user && <Fragment key={user.id}>
    <ProfileSettings user={user} />
    <NotificationScheduleSettings user={user} />
  </Fragment>
}

const renderForms = (value = user) => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  client.setQueryData(['user'], value)
  vi.mocked(api.get).mockResolvedValue({ data: value })
  render(<QueryClientProvider client={client}><Forms /></QueryClientProvider>)
  return client
}

const holdUserResponse = (method: 'get' | 'patch') => {
  let finish!: (response: { data: AuthUser }) => void
  const pending = new Promise<{ data: AuthUser }>((resolve) => { finish = resolve })
  vi.mocked(api[method]).mockReturnValueOnce(pending)
  return (user: AuthUser) => finish({ data: user })
}

const saveUsername = async (actions: ReturnType<typeof userEvent.setup>, value: string) => {
  const username = screen.getByLabelText('Username')
  await actions.clear(username)
  await actions.type(username, value)
  await actions.click(screen.getByRole('button', { name: 'Save Username' }))
}

beforeEach(() => vi.resetAllMocks())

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

    expect((screen.getByLabelText('Reminder interval') as HTMLSelectElement).value).toBe('1')
    await actions.click(screen.getByLabelText('Scheduled reminders enabled'))
    await actions.click(screen.getByLabelText('Pause scheduled reminders'))
    await actions.selectOptions(screen.getByLabelText('Reminder interval'), '8')
    await actions.selectOptions(screen.getByLabelText('From'), '22')
    await actions.selectOptions(screen.getByLabelText('To'), '6')
    await actions.clear(screen.getByLabelText('Timezone'))
    await actions.type(screen.getByLabelText('Timezone'), 'Europe/Kyiv')
    await actions.click(screen.getByRole('button', { name: 'Save Notifications' }))

    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/v1/current_user', {
      expectedUserId: user.id,
      user: {
        notificationsEnabled: false, notificationsPaused: true, notificationIntervalHours: 8,
        notificationAllowedStartHour: 22,
        notificationAllowedEndHour: 6, notificationTimeZone: 'Europe/Kyiv',
      },
    }))
  })

  it('loads a paused schedule and resumes without changing its other settings', async () => {
    const pausedUser = {
      ...user, notificationsPaused: true, notificationIntervalHours: 4,
      notificationAllowedStartHour: 22, notificationAllowedEndHour: 6, notificationTimeZone: 'Europe/Kyiv',
    }
    vi.mocked(api.patch).mockResolvedValue({ data: { ...pausedUser, notificationsPaused: false } })
    renderForms(pausedUser)
    const actions = userEvent.setup()
    const pause = screen.getByLabelText('Pause scheduled reminders') as HTMLInputElement

    expect(pause.checked).toBe(true)
    expect((screen.getByLabelText('Reminder interval') as HTMLSelectElement).value).toBe('4')
    await actions.click(pause)
    await actions.click(screen.getByRole('button', { name: 'Save Notifications' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Notification settings updated'))
    expect(pause.checked).toBe(false)
    expect(api.patch).toHaveBeenCalledWith('/api/v1/current_user', {
      expectedUserId: pausedUser.id, user: { notificationsPaused: false },
    })
  })

  it('locks schedule fields while saving and shows the saved interval when the request finishes', async () => {
    const savedUser = { ...user, notificationIntervalHours: 2 }
    const finishSave = holdUserResponse('patch')
    renderForms()
    const actions = userEvent.setup()
    const interval = screen.getByLabelText('Reminder interval') as HTMLSelectElement
    const pause = screen.getByLabelText('Pause scheduled reminders') as HTMLInputElement

    await actions.selectOptions(interval, '2')
    await actions.click(screen.getByRole('button', { name: 'Save Notifications' }))
    expect((await screen.findByRole('button', { name: 'Saving...' })).matches(':disabled')).toBe(true)
    for (const label of ['Reminder interval', 'Pause scheduled reminders', 'Scheduled reminders enabled', 'From', 'To', 'Timezone']) {
      expect(screen.getByLabelText(label).matches(':disabled')).toBe(true)
    }
    expect(screen.getByRole('button', { name: 'Use browser timezone' }).matches(':disabled')).toBe(true)
    await actions.selectOptions(interval, '8')
    await actions.click(pause)
    expect(interval.value).toBe('2')
    expect(pause.checked).toBe(false)

    finishSave(savedUser)
    await waitFor(() => expect(interval.matches(':disabled')).toBe(false))
    expect(interval.value).toBe('2')
  })

  it('reports an account mismatch and loads the current schedule without replaying the patch', async () => {
    const message = 'The signed-in account changed. Review the current notification settings.'
    vi.mocked(api.patch).mockRejectedValueOnce({ response: { status: 409, data: { errors: [message] } } })
    renderForms()
    vi.mocked(api.get).mockResolvedValue({ data: otherUser })
    const actions = userEvent.setup()

    await actions.click(screen.getByLabelText('Pause scheduled reminders'))
    await actions.click(screen.getByRole('button', { name: 'Save Notifications' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
    await waitFor(() => expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe(otherUser.username))
    expect((screen.getByLabelText('Reminder interval') as HTMLSelectElement).value).toBe('4')
    expect((screen.getByLabelText('Pause scheduled reminders') as HTMLInputElement).checked).toBe(false)
    expect(api.get).toHaveBeenCalledWith('/api/v1/current_user', { signal: expect.any(AbortSignal) })
    expect(api.patch).toHaveBeenCalledExactlyOnceWith('/api/v1/current_user', {
      expectedUserId: user.id, user: { notificationsPaused: true },
    })
  })

  it('keeps the new account in cache when an earlier account save succeeds late', async () => {
    const finishSave = holdUserResponse('patch')
    const client = renderForms()
    const actions = userEvent.setup()

    await actions.click(screen.getByLabelText('Pause scheduled reminders'))
    await actions.click(screen.getByRole('button', { name: 'Save Notifications' }))
    await screen.findByRole('button', { name: 'Saving...' })

    act(() => { client.setQueryData(['user'], otherUser) })
    await waitFor(() => expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe(otherUser.username))
    finishSave({ ...user, notificationsPaused: true })
    await waitFor(() => expect(client.getMutationCache().getAll()[0]?.state.status).toBe('success'))

    expect(client.getQueryData(['user'])).toEqual(otherUser)
    expect(api.get).not.toHaveBeenCalled()
  })

  it('does not silently replace a saved UTC preference', () => {
    renderForms()

    expect((screen.getByLabelText('Timezone') as HTMLInputElement).value).toBe('UTC')
    expect(api.patch).not.toHaveBeenCalled()
  })

  it('keeps the saved profile and other schedule fields when an earlier schedule response arrives last', async () => {
    const finishSchedule = holdUserResponse('patch')
    const client = renderForms()
    const actions = userEvent.setup()
    const updated = { ...user, username: 'new-name', notificationIntervalHours: 2, notificationTimeZone: 'Europe/Kyiv' }

    await actions.selectOptions(screen.getByLabelText('Reminder interval'), '2')
    await actions.click(screen.getByRole('button', { name: 'Save Notifications' }))
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1))

    vi.mocked(api.patch).mockResolvedValueOnce({ data: updated })
    vi.mocked(api.get).mockResolvedValueOnce({ data: updated })
    await saveUsername(actions, updated.username)
    await waitFor(() => expect(client.getQueryData(['user'])).toEqual(updated))

    finishSchedule({ ...user, notificationIntervalHours: 2 })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Notification settings updated'))

    expect(client.getQueryData(['user'])).toEqual(updated)
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe(updated.username)
    expect((screen.getByLabelText('Timezone') as HTMLInputElement).value).toBe(updated.notificationTimeZone)
  })

  it('cancels an older profile-triggered read before confirming the schedule', async () => {
    const client = renderForms()
    const finishOlderRead = holdUserResponse('get')
    const finishFreshRead = holdUserResponse('get')
    const actions = userEvent.setup()
    const beforeSchedule = { ...user, username: 'new-name' }
    const afterSchedule = { ...beforeSchedule, notificationIntervalHours: 2 }
    vi.mocked(api.patch).mockResolvedValueOnce({ data: beforeSchedule })
    await saveUsername(actions, beforeSchedule.username)
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1))
    const olderSignal = vi.mocked(api.get).mock.calls[0][1]?.signal

    vi.mocked(api.patch).mockResolvedValueOnce({ data: afterSchedule })
    await actions.selectOptions(screen.getByLabelText('Reminder interval'), '2')
    await actions.click(screen.getByRole('button', { name: 'Save Notifications' }))
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
    expect(olderSignal?.aborted).toBe(true)

    await act(async () => { finishOlderRead(beforeSchedule) })
    expect(client.getQueryData(['user'])).toEqual(afterSchedule)
    await act(async () => { finishFreshRead(afterSchedule) })
    await waitFor(() => expect(client.getQueryState(['user'])?.fetchStatus).toBe('idle'))
    expect((screen.getByLabelText('Reminder interval') as HTMLSelectElement).value).toBe('2')
  })

  it('keeps the confirmed interval when an earlier profile response arrives last', async () => {
    const finishProfile = holdUserResponse('patch')
    const client = renderForms()
    const actions = userEvent.setup()
    const afterSchedule = { ...user, notificationIntervalHours: 2 }
    const afterBoth = { ...afterSchedule, username: 'new-name' }

    await saveUsername(actions, afterBoth.username)
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1))
    vi.mocked(api.patch).mockResolvedValueOnce({ data: afterSchedule })
    await actions.selectOptions(screen.getByLabelText('Reminder interval'), '2')
    await actions.click(screen.getByRole('button', { name: 'Save Notifications' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Notification settings updated'))

    const finishFreshRead = holdUserResponse('get')
    finishProfile({ ...user, username: afterBoth.username })
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1))
    expect(client.getQueryData(['user'])).toEqual(afterBoth)
    await act(async () => { finishFreshRead(afterBoth) })
    await waitFor(() => expect(client.getQueryState(['user'])?.fetchStatus).toBe('idle'))
    expect((screen.getByLabelText('Reminder interval') as HTMLSelectElement).value).toBe('2')
  })
})
