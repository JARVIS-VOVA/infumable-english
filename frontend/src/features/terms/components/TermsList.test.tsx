import { StrictMode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { TermsList } from './TermsList'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))

const term = { id: 7, phrase: 'hello', meaning: 'привіт', priority: 1, learnt: false }
const LocationProbe = () => <output data-testid="location">{useLocation().search}</output>

const renderTerms = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/terms?mark_learnt_term_id=7']}>
          <TermsList />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: url === '/api/v1/terms/7' ? term : { data: [term], meta: { totalPages: 1, totalCount: 1, currentPage: 1 } },
  }))
})

describe('notification Know it action', () => {
  it('stops after a failed request and retries only when asked', async () => {
    vi.mocked(api.patch).mockRejectedValue(new Error('offline'))
    renderTerms()

    const retry = await screen.findByRole('button', { name: 'Retry marking as learnt' })
    expect(api.patch).toHaveBeenCalledTimes(1)
    await userEvent.setup().click(retry)
    await screen.findByRole('button', { name: 'Retry marking as learnt' })
    expect(api.patch).toHaveBeenCalledTimes(2)
  })

  it('marks the term once and removes the action parameter after success', async () => {
    vi.mocked(api.patch).mockResolvedValue({ data: { ...term, learnt: true } })
    renderTerms()

    await screen.findByText('hello')
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/v1/terms/7', { term: { learnt: true } }))
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('?term_id=7'))
    expect(api.patch).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Retry marking as learnt' })).toBeNull()
  })
})
