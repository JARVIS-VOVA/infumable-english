import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Term, UpdateTermDTO } from 'src/features/terms/types'
import api from 'src/lib/axios'
import App from './App'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn(), post: vi.fn() } }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

it.each(['desktop', 'iPhone browser tab'])('opens the intended word after authentication in %s', async (browser) => {
  if (browser === 'iPhone browser tab') {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)')
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(['user'], { id: 1, username: 'Reader', email: 'reader@example.com' })
  vi.mocked(api.get).mockResolvedValue({ data: { id: 7, phrase: 'intended word', meaning: 'definition' } })

  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/terms?term_id=7' } }]}><App /></MemoryRouter></QueryClientProvider>)

  await screen.findByRole('heading', { name: 'Word details' })
  expect(screen.getByRole('heading', { name: 'intended word' })).toBeTruthy()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms/7', expect.any(Object))
})

it('opens an editable copy from Public Sources and leaves the original readable', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const reader = { id: 2, username: 'Reader' }
  const original = {
    id: 10, title: 'Published dictionary', userId: 1, authorUsername: 'Author',
    termsCount: 2,
  }
  const originalCards = [
    { id: 11, sourceId: original.id, phrase: 'harbor', meaning: 'гавань', observedFrequency: 6 },
    { id: 12, sourceId: original.id, phrase: 'shore', meaning: 'берег', observedFrequency: 2 },
  ]
  const copy = { ...original, id: 20, userId: reader.id, authorUsername: reader.username}
  let unlearned: Term = {
    ...originalCards[0], id: 21, sourceId: copy.id, learnt: false, successCount: 0,
    learningThreshold: 3,
  }
  const learnt = { ...unlearned, ...originalCards[1], id: 22, sourceId: copy.id, learnt: true, successCount: 3 }
  const originalPath = `/api/v1/sources/${original.id}`
  const copyPath = `/api/v1/sources/${copy.id}`
  const page = <T,>(data: T[]) => ({ data, meta: { currentPage: 1, totalPages: 1, totalCount: data.length, perPage: 10 } })

  vi.mocked(api.get).mockImplementation(async (url, config) => {
    switch (url) {
      case '/api/v1/current_user': return { data: reader }
      case '/api/v1/sources/public': return { data: page([original]) }
      case originalPath: return { data: original }
      case `${originalPath}/terms`: return { data: page(originalCards) }
      case copyPath: return { data: { ...copy, learntCount: 1, unlearntCount: 1 } }
      case `${copyPath}/terms`: {
        const params = config?.params as { learnt?: boolean } | undefined
        return { data: page([params?.learnt ? learnt : unlearned]) }
      }
      default: throw new Error(`Unexpected request to ${url}`)
    }
  })
  vi.mocked(api.post).mockResolvedValueOnce({ data: { ...copy, terms: [unlearned, learnt] } })
  vi.mocked(api.patch).mockImplementationOnce(async (_, data) => {
    unlearned = { ...unlearned, ...(data as UpdateTermDTO).term}
    return { data: unlearned }
  })

  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/sources/public']}><App /></MemoryRouter></QueryClientProvider>)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Copy to My Sources' }))

  expect(api.post).toHaveBeenCalledExactlyOnceWith(`${originalPath}/clone`)
  await screen.findByRole('heading', { level: 2, name: copy.title })
  expect(api.get).toHaveBeenCalledWith(copyPath, expect.any(Object))
  expect(screen.getByText('1 / 2 learnt')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Edit source' }))
  expect(screen.queryByRole('textbox', { name: 'Target language' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))

  await user.click(screen.getByRole('button', { name: 'Learnt (1)' }))
  await screen.findByText('shore')
  expect(screen.getByText('берег')).toBeTruthy()
  expect(screen.getByText('Priority: 2')).toBeTruthy()
  expect(screen.getByText('Score 3 / 3')).toBeTruthy()

  await user.click(screen.getByRole('button', { name: 'Unlearned (1)' }))
  await screen.findByText('harbor')
  expect(screen.getByText('гавань')).toBeTruthy()
  expect(screen.getByText('Priority: 6')).toBeTruthy()
  expect(screen.getByText('Score 0 / 3')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const definition = screen.getByRole('textbox', { name: 'Definition' })
  await user.clear(definition)
  await user.type(definition, 'пристань')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))

  expect(api.patch).toHaveBeenCalledExactlyOnceWith(`/api/v1/terms/${unlearned.id}`, {
    term: { phrase: 'harbor', meaning: 'пристань' },
  })
  await screen.findByText('пристань')
  await user.click(screen.getByRole('link', { name: 'Public sources' }))
  await user.click(await screen.findByRole('link', { name: original.title }))

  await screen.findByText('гавань')
  expect(screen.getByText('берег')).toBeTruthy()
  expect(screen.getByText('Priority: 6')).toBeTruthy()
  expect(screen.queryByText('пристань')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
})

it.each(['/terms', '/terms?term_id=7'])('keeps the draft on %s through background refreshes', async (path) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(['user'], { id: 1, username: 'Reader' })
  let term = { id: 7, phrase: 'loaded word', meaning: 'definition'}
  vi.mocked(api.get).mockImplementation(async (url) => ({ data: url === '/api/v1/terms' ? { data: [term] } : term }))

  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><App /></MemoryRouter></QueryClientProvider>)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Edit term' }))
  const input = screen.getByLabelText<HTMLInputElement>('Definition')
  await user.clear(input)
  await user.type(input, 'my draft')

  term = { ...term, meaning: 'another definition'}
  const queryKey = [path.includes('?') ? 'term' : 'terms']
  await act(() => client.invalidateQueries({ queryKey }))
  vi.mocked(api.get).mockRejectedValueOnce({ response: { status: 503 } })
  await act(() => client.invalidateQueries({ queryKey }))
  const errorHeading = await screen.findByRole('heading', { name: 'Could not load your words' })
  expect(screen.getByLabelText('Definition')).toBe(input)
  expect(input.value).toBe('my draft')

  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(errorHeading.isConnected).toBe(false))
  expect(screen.getByLabelText('Definition')).toBe(input)
  expect(input.value).toBe('my draft')

  vi.mocked(api.get).mockRejectedValueOnce({ response: { status: 404 } })
  await act(() => client.invalidateQueries({ queryKey }))
  await screen.findByRole('heading', { name: 'Word not found' })
  expect(screen.queryByLabelText('Definition')).toBeNull()
  expect(screen.queryByRole('heading', { name: 'loaded word' })).toBeNull()
})

const renderAuthenticationForm = (path: string, status: number, card?: { id: number; phrase: string; meaning: string }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const account = { id: 1, email: 'reader@example.com', username: 'Reader' }
  let authenticated = false
  client.setQueryData(['user'], null)
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === '/api/v1/current_user') return { data: authenticated ? account : null }
    if (card && url === `/api/v1/terms/${card.id}`) return { data: card }
    return { data: { data: [] } }
  })
  vi.mocked(api.post).mockImplementationOnce(async () => {
    authenticated = true
    return { status }
  })

  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><App /></MemoryRouter></QueryClientProvider>)
  return userEvent.setup()
}

it('signs in with an email address and password', async () => {
  const user = renderAuthenticationForm('/login', 200)

  await user.click(await screen.findByRole('link', { name: 'Skip to content' }))
  expect(document.activeElement).toBe(screen.getByRole('main'))
  await user.type(screen.getByLabelText('Email'), 'reader@example.com')
  await user.type(screen.getByLabelText('Password'), 'reader-password')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))

  await screen.findByRole('heading', { name: 'My Dictionary' })
  expect(api.post).toHaveBeenCalledWith('/api/v1/sessions', {
    session: { email: 'reader@example.com', password: 'reader-password' },
  })
})

it('signs in from an expired push review and returns to the card without replaying the answer', async () => {
  const review = 'b3d292cd-79fe-422f-9300-46bc5131ec4d'
  const card = { id: 7, phrase: 'harbor', meaning: 'гавань' }
  const user = renderAuthenticationForm(`/login?term_id=7&push_review=${review}`, 200, card)

  await screen.findByText('Sign in to answer this review.')
  await user.type(screen.getByLabelText('Email'), 'reader@example.com')
  await user.type(screen.getByLabelText('Password'), 'reader-password')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))

  await screen.findByRole('heading', { name: card.phrase })
  expect(screen.getByRole('button', { name: 'Remember' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Forgot' })).toBeTruthy()
  expect(vi.mocked(api.post).mock.calls.map(([path]) => path)).toEqual(['/api/v1/sessions'])
})

it('checks the server before opening a review from a notification body after session expiry', async () => {
  const client = new QueryClient()
  const path = '/login?term_id=7&push_review=b3d292cd-79fe-422f-9300-46bc5131ec4d'
  vi.mocked(api.get).mockRejectedValueOnce({ isAxiosError: true, response: { status: 401 } })

  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><App /></MemoryRouter></QueryClientProvider>)

  await screen.findByText('Sign in to answer this review.')
  expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/v1/current_user', expect.any(Object))
  expect(api.post).not.toHaveBeenCalled()
})

it('opens the dictionary immediately after creating an account', async () => {
  const user = renderAuthenticationForm('/signup', 201)

  await user.type(await screen.findByLabelText('Email'), 'reader@example.com')
  await user.type(screen.getByLabelText('Username'), 'Reader')
  await user.type(screen.getByLabelText('Password', { exact: true }), 'reader-password')
  await user.type(screen.getByLabelText('Confirm password'), 'reader-password')
  await user.click(screen.getByRole('button', { name: 'Create account' }))

  await screen.findByRole('heading', { name: 'My Dictionary' })
  expect(api.post).toHaveBeenCalledWith('/api/v1/users', {
    user: {
      email: 'reader@example.com',
      username: 'Reader',
      password: 'reader-password',
      passwordConfirmation: 'reader-password',
      timeZone: expect.any(String),
    },
  })
})
