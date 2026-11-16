import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import App from './App'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn() } }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

it('preserves the intended word when authentication changes on the login route', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(['user'], { id: 1, username: 'Reader', email: 'reader@example.com' })
  vi.mocked(api.get).mockResolvedValue({ data: { id: 7, phrase: 'intended word', meaning: 'definition' } })

  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/terms?term_id=7' } }]}><App /></MemoryRouter></QueryClientProvider>)

  await screen.findByRole('heading', { name: 'Word details' })
  expect(screen.getByRole('heading', { name: 'intended word' })).toBeTruthy()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms/7', expect.any(Object))
})
