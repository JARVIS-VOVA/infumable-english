import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { TermForm } from './TermForm'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }))

const renderForm = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TermForm sourceId={1} /></QueryClientProvider>)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.get).mockResolvedValue({ data: { data: [] } })
  vi.mocked(api.post).mockResolvedValue({ data: [] })
})

it('accepts a definition-only word and trims its value', async () => {
  renderForm()
  const actions = userEvent.setup()
  await actions.type(screen.getByLabelText('Definition'), '  meaning only  ')
  await actions.click(screen.getByRole('button', { name: 'Add term' }))

  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/v1/terms', { term: { phrase: '', meaning: 'meaning only', sourceId: 1 } }))
})

it('shows save errors and preserves the entered phrase', async () => {
  vi.mocked(api.post).mockRejectedValue({ response: { data: { errors: ['Source is unavailable'] } } })
  renderForm()
  const actions = userEvent.setup()
  await actions.type(screen.getByLabelText('Phrase'), 'keep this word')
  await actions.click(screen.getByRole('button', { name: 'Add term' }))

  await screen.findByRole('alert')
  expect(screen.getByText('Source is unavailable')).toBeTruthy()
  expect((screen.getByLabelText('Phrase') as HTMLInputElement).value).toBe('keep this word')
})
