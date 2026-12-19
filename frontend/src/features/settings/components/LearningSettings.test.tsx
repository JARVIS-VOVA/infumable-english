import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import type { AuthUser } from 'src/features/auth/types'
import { LearningSettings } from './LearningSettings'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn() } }))

const user: AuthUser = {
  id: 1, email: 'user@example.com', username: 'learner', notificationsEnabled: true,
  notificationIntervalMinutes: 60, notificationAllowedStartHour: 9, notificationAllowedEndHour: 21,
  timeZone: 'UTC', notificationTranslationEnabled: false, learningThreshold: 6,
}

const renderSettings = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><LearningSettings user={user} /></QueryClientProvider>)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.patch).mockResolvedValue({ data: user })
})

describe('LearningSettings', () => {
  it('rejects thresholds below three', async () => {
    renderSettings()
    const threshold = screen.getByLabelText<HTMLInputElement>('Remembered answers needed to learn a word')
    const save = screen.getByRole('button', { name: 'Save Learning Settings' })

    expect(threshold.min).toBe('3')
    await userEvent.clear(threshold)
    fireEvent.change(threshold, { target: { value: '2' } })

    expect(save.matches(':disabled')).toBe(true)
    expect(api.patch).not.toHaveBeenCalled()
  })

  it.each([3, 4, 5])('accepts threshold %i', async (value) => {
    renderSettings()
    const actions = userEvent.setup()
    const threshold = screen.getByLabelText<HTMLInputElement>('Remembered answers needed to learn a word')
    await actions.clear(threshold)
    await actions.type(threshold, String(value))
    await actions.click(screen.getByRole('button', { name: 'Save Learning Settings' }))

    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/v1/current_user', {
      expectedUserId: user.id, user: { learningThreshold: value },
    }))
  })
})
