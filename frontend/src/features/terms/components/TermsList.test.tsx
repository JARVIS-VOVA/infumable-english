import { StrictMode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { TermsList } from './TermsList'
import type { Term } from '../types'

vi.mock('src/lib/axios', () => ({
  default: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() },
}))

const owner = { id: 1, email: 'owner@example.com', username: 'owner', translationLanguage: 'uk' }
const providerKey = {
  id: 2, provider: 'groq', name: 'Personal', defaultModel: 'openai/gpt-oss-20b', connected: true,
}
const term = {
  id: 7,
  phrase: 'hello',
  meaning: 'привіт',
  learnt: false,
  successCount: 0,
  learningThreshold: 3,
  sourceId: 3,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === '/api/v1/current_user') return { data: owner }
    if (url === '/api/v1/ai_provider_keys') return { data: [providerKey] }
    if (url === '/api/v1/terms/7') return { data: term }
    throw new Error(`Unexpected request to ${url}`)
  })
})

const LocationDisplay = () => {
  const location = useLocation()
  return <output data-testid="location">{location.pathname + location.search}</output>
}

function renderTerms(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <TermsList />
          <LocationDisplay />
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
  expect(screen.queryByText('Selected word')).toBeNull()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms/7', expect.anything())
})

it('keeps the score unshrunk and opens a dictionary card from its card link or Open button', async () => {
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url === '/api/v1/terms') {
      return { data: { data: [term], meta: { currentPage: 1, totalPages: 1, totalCount: 1 } } }
    }
    return otherReads(url, config)
  })
  renderTerms('/terms')
  const user = userEvent.setup()

  expect(await screen.findByRole('heading', { name: 'hello' })).toBeTruthy()
  const score = screen.getByText('Score 0 / 3')
  expect(score.className).toContain('shrink-0')
  expect(score.className).toContain('whitespace-nowrap')
  const openLink = screen.getByRole('link', { name: 'Open hello' })
  expect(openLink.getAttribute('href')).toBe('/terms?term_id=7')
  expect(screen.getByRole('button', { name: 'Open hello' }).getAttribute('title')).toBe('Open hello')
  expect(screen.getByRole('button', { name: 'Pronounce hello' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Remember once' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Already know' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Translate hello' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Edit term' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Delete term' })).toBeTruthy()

  await user.click(openLink)
  expect(await screen.findByTestId('location')).toHaveProperty('textContent', '/terms?term_id=7')
  await screen.findByRole('heading', { name: 'Word details' })
  expect(screen.queryByRole('button', { name: 'Open hello' })).toBeNull()

  await user.click(screen.getByRole('button', { name: 'Back to all words' }))
  await screen.findByRole('heading', { name: 'All words' })
  await user.click(screen.getByRole('button', { name: 'Open hello' }))
  expect(await screen.findByTestId('location')).toHaveProperty('textContent', '/terms?term_id=7')
})

it('loads twenty words on each dictionary page', async () => {
  const terms = Array.from({ length: 20 }, (_, index) => ({
    ...term,
    id: index + 1,
    phrase: `word ${index + 1}`,
  }))
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url === '/api/v1/terms') {
      return { data: { data: terms, meta: { currentPage: 1, totalPages: 2, totalCount: 21 } } }
    }
    return otherReads(url, config)
  })
  renderTerms('/terms')

  expect(await screen.findByRole('heading', { name: 'word 20' })).toBeTruthy()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms', expect.objectContaining({
    params: expect.objectContaining({ page: 1, perPage: 20, scope: undefined }),
  }))
})

it('shows the upcoming queue from the notification scope', async () => {
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url === '/api/v1/terms') {
      return { data: { data: [term], meta: { currentPage: 1, totalPages: 1, totalCount: 1 } } }
    }
    return otherReads(url, config)
  })
  renderTerms('/terms?scope=upcoming')

  expect(await screen.findByRole('heading', { name: 'Your next 10 words' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'hello' })).toBeTruthy()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms', expect.objectContaining({
    params: expect.objectContaining({ scope: 'upcoming' }),
  }))
})

it('explains how to fill an empty upcoming queue', async () => {
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url === '/api/v1/terms') {
      return { data: { data: [], meta: { currentPage: 1, totalPages: 1, totalCount: 0 } } }
    }
    return otherReads(url, config)
  })
  renderTerms('/terms?scope=upcoming')

  expect(await screen.findByRole('heading', { name: 'No words to learn right now' })).toBeTruthy()
  expect(screen.getByText('Add words from your sources to fill your learning queue.')).toBeTruthy()
})

it('translates a dictionary word with the default connected provider and shows the updated meaning', async () => {
  const original: Term = { ...term, meaning: null }
  const translated: Term = { ...original, meaning: 'переклад' }
  let current: Term = original
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url === '/api/v1/terms/7') return { data: current }
    return otherReads(url, config)
  })
  vi.mocked(api.post).mockImplementation(async () => {
    current = translated
    return { data: { results: [{ id: term.id, outcome: 'applied', card: translated }] } }
  })
  renderTerms('/terms?term_id=7')
  const user = userEvent.setup()

  const translate = await screen.findByRole<HTMLButtonElement>('button', { name: 'Translate hello' })
  expect(translate.textContent).toBe('')
  await waitFor(() => expect(translate.disabled).toBe(false))
  await user.click(translate)

  expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/v1/sources/3/translate', {
    expectedUserId: owner.id,
    providerKeyId: providerKey.id,
    model: providerKey.defaultModel,
    cards: [{ id: term.id, phrase: term.phrase }],
  })
  expect(await screen.findByText('переклад')).toBeTruthy()
})
