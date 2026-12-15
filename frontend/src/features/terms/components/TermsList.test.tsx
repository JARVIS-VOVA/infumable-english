import { StrictMode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { TermsList } from './TermsList'

vi.mock('src/lib/axios', () => ({
  default: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() },
}))

const term = {
  id: 7,
  phrase: 'hello',
  meaning: 'привіт',
  learnt: false,
  successCount: 0,
  learningThreshold: 3,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.get).mockResolvedValue({ data: term })
})

function renderTerms(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <TermsList />
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  )
}

it('opens a specific term as an ordinary dictionary card', async () => {
  renderTerms('/terms?term_id=7')

  expect(await screen.findByRole('heading', { name: 'hello' })).toBeTruthy()
  expect(screen.getByText('привіт')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Remember once' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Already know' })).toBeTruthy()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms/7', expect.anything())
})

it('loads twenty words on each dictionary page', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: {
    data: Array.from({ length: 20 }, (_, index) => ({
      ...term,
      id: index + 1,
      phrase: `word ${index + 1}`,
    })),
    meta: { currentPage: 1, totalPages: 2, totalCount: 21 },
  } })
  renderTerms('/terms')

  expect(await screen.findByRole('heading', { name: 'word 20' })).toBeTruthy()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms', expect.objectContaining({
    params: expect.objectContaining({ page: 1, perPage: 20, scope: undefined }),
  }))
})

it('shows the upcoming queue from the notification scope', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: {
    data: [term],
    meta: { currentPage: 1, totalPages: 1, totalCount: 1 },
  } })
  renderTerms('/terms?scope=upcoming')

  expect(await screen.findByRole('heading', { name: 'Your next 10 words' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'hello' })).toBeTruthy()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms', expect.objectContaining({
    params: expect.objectContaining({ scope: 'upcoming' }),
  }))
})

it('explains how to fill an empty upcoming queue', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: {
    data: [],
    meta: { currentPage: 1, totalPages: 1, totalCount: 0 },
  } })
  renderTerms('/terms?scope=upcoming')

  expect(await screen.findByRole('heading', { name: 'No words to learn right now' })).toBeTruthy()
  expect(screen.getByText('Add words from your sources to fill your learning queue.')).toBeTruthy()
})
