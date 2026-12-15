import { StrictMode, useEffect, type ReactNode } from 'react'
import { onlineManager, QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { getCurrentPushSubscription } from 'src/features/notifications/api/pushNotifications'
import { AppProviders } from 'src/providers/AppProviders'
import { TermsList } from './TermsList'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() } }))
vi.mock('src/features/notifications/api/pushNotifications', () => ({ getCurrentPushSubscription: vi.fn() }))

const term = { id: 7, phrase: 'hello', meaning: 'привіт', learnt: false, successCount: 0, learningThreshold: 3 }
const presentationId = 'b3d292cd-79fe-422f-9300-46bc5131ec4d'
const reviewPath = `/terms?term_id=7&push_review=${presentationId}`
const subscription = { endpoint: 'https://fcm.example/device', keys: { p256dh: 'public-key', auth: 'secret' } }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.get).mockResolvedValue({ data: term })
  vi.mocked(getCurrentPushSubscription).mockResolvedValue({
    endpoint: subscription.endpoint,
    expirationTime: null,
    options: { userVisibleOnly: true, applicationServerKey: null },
    getKey: vi.fn(),
    unsubscribe: vi.fn(),
    toJSON: () => subscription,
  })
})

function renderTerms(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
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

function ClearQueriesOnUnmount({ onClient }: { onClient?: (client: QueryClient) => void }) {
  const client = useQueryClient()
  useEffect(() => {
    onClient?.(client)
    return () => client.clear()
  }, [client, onClient])
  return null
}

function renderTermsWithAppProviders(path: string, links?: ReactNode, onClient?: (client: QueryClient) => void) {
  return render(
    <AppProviders>
      <ClearQueriesOnUnmount onClient={onClient} />
      <MemoryRouter initialEntries={[path]}>
        {links}
        <TermsList />
      </MemoryRouter>
    </AppProviders>,
  )
}

it.each(['/terms?mark_learnt_term_id=7', '/terms?term_id=7'])('opens and reloads %s without recording a review', async (path) => {
  const page = renderTerms(path)

  await screen.findByRole('heading', { name: 'hello' })
  page.unmount()
  renderTerms(path)
  await screen.findByRole('heading', { name: 'hello' })
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms/7', expect.anything())
  expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
  expect(api.patch).not.toHaveBeenCalled()
  expect(api.post).not.toHaveBeenCalled()
})

it('opens an existing definition in the editor', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: {
    data: [
      { ...term},
      { id: 8, phrase: 'manual', meaning: 'ручний'},
      { id: 9, phrase: 'blank', meaning: null},
    ],
    meta: { totalCount: 3 },
  } })
  const user = userEvent.setup()
  renderTerms('/terms')

  const [edit] = await screen.findAllByRole('button', { name: 'Edit term' })
  await user.click(edit)

  expect(screen.getByLabelText<HTMLInputElement>('Definition').value).toBe(term.meaning)
})

it('loads twenty words on each dictionary page', async () => {
  const words = Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    phrase: `word ${index + 1}`,
    meaning: `definition ${index + 1}`,
    learnt: false,
    successCount: 0,
    learningThreshold: 3,
  }))
  vi.mocked(api.get).mockResolvedValue({ data: {
    data: words,
    meta: { currentPage: 1, totalPages: 2, totalCount: 21, perPage: 20 },
  } })
  renderTerms('/terms')

  expect(await screen.findByRole('heading', { name: 'word 20' })).toBeTruthy()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms', expect.objectContaining({
    params: { page: 1, perPage: 20, sourceId: undefined, learnt: false },
  }))
})

it('shows unlearnt words by default and switches to the learnt tab', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: {
    data: [
      { id: 1, phrase: 'pending word', meaning: 'очікує', learnt: false, successCount: 0, learningThreshold: 3 },
      { id: 2, phrase: 'known word', meaning: 'вивчено', learnt: true, successCount: 3, learningThreshold: 3 },
    ],
    meta: { currentPage: 1, totalPages: 1, totalCount: 2 },
  } })
  const user = userEvent.setup()
  renderTerms('/terms')

  const unlearntTab = await screen.findByRole('button', { name: 'Unlearnt' })
  const learntTab = screen.getByRole('button', { name: 'Learnt' })
  expect(unlearntTab.getAttribute('aria-pressed')).toBe('true')
  expect(learntTab.getAttribute('aria-pressed')).toBe('false')
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms', expect.objectContaining({
    params: { page: 1, perPage: 20, sourceId: undefined, learnt: false },
  }))

  await user.click(learntTab)

  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/api/v1/terms', expect.objectContaining({
    params: { page: 1, perPage: 20, sourceId: undefined, learnt: true },
  })))
  expect(screen.getByRole('button', { name: 'Learnt' }).getAttribute('aria-pressed')).toBe('true')
})

it('explains how to fill an empty upcoming queue', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: {
    data: [],
    meta: { currentPage: 1, totalPages: 1, totalCount: 0 },
  } })
  renderTerms('/terms?scope=upcoming')

  expect(await screen.findByRole('heading', { name: 'No words to learn right now' })).toBeTruthy()
  expect(screen.getByText('Add words from your sources to fill your learning queue.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Go to my sources' })).toBeTruthy()
  expect(screen.queryByText('Your dictionary is ready for its first words')).toBeNull()
  expect(api.get).toHaveBeenCalledWith('/api/v1/terms', expect.objectContaining({
    params: expect.objectContaining({ scope: 'upcoming' }),
  }))
})

it('opens the selected push card and reveals its definition before an explicit answer', async () => {
  const selectedTerm = { ...term, successCount: 1 }
  vi.mocked(api.get).mockResolvedValue({ data: selectedTerm })
  vi.mocked(api.post).mockImplementation(async () => {
    vi.mocked(api.get).mockResolvedValue({ data: term })
    return { data: { card: term } }
  })
  const user = userEvent.setup()
  renderTerms(reviewPath)

  expect(await screen.findByRole('heading', { name: selectedTerm.phrase })).toBeTruthy()
  expect(api.get).toHaveBeenCalledWith(`/api/v1/terms/${selectedTerm.id}`, expect.anything())
  expect(api.get).not.toHaveBeenCalledWith('/api/v1/terms', expect.anything())
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remember' }).disabled).toBe(false)
  const forgot = screen.getByRole<HTMLButtonElement>('button', { name: 'Forgot' })
  expect(forgot.disabled).toBe(false)
  expect(screen.queryByText(selectedTerm.meaning)).toBeNull()
  expect(api.post).not.toHaveBeenCalled()
  expect(api.patch).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: 'Show definition' }))

  expect(screen.getByText(selectedTerm.meaning)).toBeTruthy()
  expect(screen.getByText('Score 1 / 3')).toBeTruthy()
  expect(getCurrentPushSubscription).not.toHaveBeenCalled()
  expect(api.post).not.toHaveBeenCalled()
  expect(api.patch).not.toHaveBeenCalled()

  await user.click(forgot)

  expect((await screen.findByRole('status')).textContent).toBe('Answer saved.')
  expect(await screen.findByText('Score 0 / 3')).toBeTruthy()
  expect(api.post).toHaveBeenCalledExactlyOnceWith(
    `/api/v1/push_reviews/${presentationId}/answer`, { termId: selectedTerm.id, subscription, answer: 'forgot' },
    expect.objectContaining({ timeout: 8000 }),
  )
  expect(api.patch).not.toHaveBeenCalled()
})

it('explains self-assessment, waits for an explicit choice and disables both answers while saving', async () => {
  let confirmAnswer: () => void = () => undefined
  vi.mocked(api.post).mockImplementation(() => new Promise((resolve) => {
    confirmAnswer = () => resolve({ data: { card: { ...term, successCount: 1 } } })
  }))
  renderTerms(reviewPath)
  const description = 'One correct meaning is enough to choose Remember.'
  const remember = await screen.findByRole<HTMLButtonElement>('button', { name: 'Remember', description })
  const forgot = screen.getByRole<HTMLButtonElement>('button', { name: 'Forgot', description })
  expect(screen.getByText(description)).toBeTruthy()
  expect(screen.queryByText('привіт')).toBeNull()
  expect(api.post).not.toHaveBeenCalled()

  await userEvent.click(remember)

  expect(remember.disabled).toBe(true)
  expect(forgot.disabled).toBe(true)
  await userEvent.click(forgot)
  expect(api.post).toHaveBeenCalledTimes(1)
  expect(api.post).toHaveBeenCalledWith(
    `/api/v1/push_reviews/${presentationId}/answer`, { termId: 7, subscription, answer: 'remember' },
    expect.objectContaining({ timeout: 8000 }),
  )
  act(confirmAnswer)
  expect((await screen.findByRole('status')).textContent).toBe('Answer saved.')
  expect(screen.queryByText(description)).toBeNull()
  expect(screen.getByText('привіт')).toBeTruthy()
})

it('shows the review prompt from a legacy definition-only card', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: { ...term, phrase: '' } })
  renderTerms(reviewPath)

  expect(await screen.findByRole('heading', { name: 'привіт' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Remember' })).toBeTruthy()
  expect(api.post).not.toHaveBeenCalled()
})

it.each(['connection lost', 'unexpected response'])('keeps the answer unconfirmed after %s', async (failure) => {
  if (failure === 'connection lost') {
    vi.mocked(api.post).mockRejectedValueOnce(new Error(failure))
  } else {
    vi.mocked(api.post).mockResolvedValueOnce({ data: '<html>App</html>' })
  }
  renderTerms(`${reviewPath}&push_answer=unconfirmed`)
  const forgot = await screen.findByRole('button', { name: 'Forgot' })
  expect(screen.getByRole('alert').textContent).toContain('Could not confirm')
  expect(api.post).not.toHaveBeenCalled()

  await userEvent.click(forgot)
  expect((await screen.findByRole('alert')).textContent).toContain('Could not confirm')
  expect(api.post).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Answer saved.')).toBeNull()
})

it.each([
  { outcome: 'was saved', currentScore: 2, choice: 'Remember', answer: 'remember', savedScore: 2 },
  { outcome: 'was lost', currentScore: 1, choice: 'Forgot', answer: 'forgot', savedScore: 0 },
])('reads the current card after reconnect when the answer $outcome', async ({ currentScore, choice, answer, savedScore }) => {
  const selectedTerm = { ...term, successCount: 1 }
  const currentTerm = { ...selectedTerm, successCount: currentScore }
  const savedTerm = { ...currentTerm, successCount: savedScore }
  let loseResponse = () => {}
  vi.mocked(api.get).mockResolvedValueOnce({ data: selectedTerm }).mockResolvedValue({ data: currentTerm })
  vi.mocked(api.post).mockImplementationOnce(() => new Promise((_, reject) => {
    loseResponse = () => reject(new Error('The connection dropped before the response'))
  }))
  const user = userEvent.setup()
  const view = renderTermsWithAppProviders(reviewPath)

  try {
    await user.click(await screen.findByRole('button', { name: 'Show definition' }))
    await user.click(screen.getByRole('button', { name: 'Remember' }))
    expect(api.post).toHaveBeenCalledExactlyOnceWith(
      `/api/v1/push_reviews/${presentationId}/answer`, { termId: term.id, subscription, answer: 'remember' },
      expect.objectContaining({ timeout: 8000 }),
    )
    expect(screen.getByText('Score 1 / 3')).toBeTruthy()
    expect(screen.queryByText('Answer saved.')).toBeNull()

    fireEvent(window, new Event('offline'))
    await act(async () => loseResponse())

    expect(screen.getByRole('alert').textContent).toContain('Could not confirm your answer')
    expect(screen.getByText('Score 1 / 3')).toBeTruthy()
    expect(screen.queryByText('Answer saved.')).toBeNull()
    expect(api.get).toHaveBeenCalledExactlyOnceWith(`/api/v1/terms/${term.id}`, expect.anything())

    fireEvent(window, new Event('online'))

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
    expect(api.get).toHaveBeenLastCalledWith(`/api/v1/terms/${term.id}`, expect.anything())
    expect(await screen.findByText(`Score ${currentScore} / 3`)).toBeTruthy()
    expect(screen.queryByText('Answer saved.')).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(1)

    vi.mocked(api.get).mockResolvedValue({ data: savedTerm })
    vi.mocked(api.post).mockResolvedValueOnce({ data: { card: savedTerm } })
    await user.click(screen.getByRole('button', { name: choice }))

    expect(await screen.findByText('Answer saved.')).toBeTruthy()
    expect(await screen.findByText(`Score ${savedScore} / 3`)).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(2)
    expect(api.post).toHaveBeenLastCalledWith(
      `/api/v1/push_reviews/${presentationId}/answer`, { termId: term.id, subscription, answer },
      expect.objectContaining({ timeout: 8000 }),
    )
    expect(api.patch).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    onlineManager.setOnline(true)
  }
})

it('shows the unconfirmed push answer before loading the card and checks access again on reconnect', async () => {
  onlineManager.setOnline(false)
  vi.mocked(api.get).mockResolvedValueOnce({ data: { ...term, successCount: 1 } })
  const view = renderTermsWithAppProviders(`${reviewPath}&push_answer=unconfirmed`)

  try {
    expect(screen.getByRole('alert').textContent).toContain('Could not confirm your answer')
    expect(screen.getByText('Reconnect to load the current card.')).toBeTruthy()
    expect(api.get).not.toHaveBeenCalled()

    fireEvent(window, new Event('online'))

    await userEvent.click(await screen.findByRole('button', { name: 'Show definition' }))
    expect(screen.getByRole('alert').textContent).toContain('Could not confirm your answer')
    expect(screen.getByText('Score 1 / 3')).toBeTruthy()
    expect(api.get).toHaveBeenCalledExactlyOnceWith(`/api/v1/terms/${term.id}`, expect.anything())
    expect(api.post).not.toHaveBeenCalled()

    fireEvent(window, new Event('offline'))
    vi.mocked(api.get).mockRejectedValueOnce({ response: { status: 403 } })
    fireEvent(window, new Event('online'))

    expect(await screen.findByRole('heading', { name: 'Could not load your words' })).toBeTruthy()
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(api.get).toHaveBeenLastCalledWith(`/api/v1/terms/${term.id}`, expect.anything())
    expect(screen.queryByRole('heading', { name: term.phrase })).toBeNull()
    expect(screen.queryByText('Score 1 / 3')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expect(screen.queryByText('Answer saved.')).toBeNull()
    expect(api.post).not.toHaveBeenCalled()
    expect(api.patch).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    onlineManager.setOnline(true)
  }
})

it.each(['online', 'offline'])('authorizes a fresh card when opening an unconfirmed push link from the same cached word while %s', async (connection) => {
  const cachedTerm = { ...term, phrase: 'cached word', meaning: 'cached definition', successCount: 1 }
  let loadCurrentTerm: () => void = () => undefined
  vi.mocked(api.get).mockResolvedValueOnce({ data: cachedTerm }).mockImplementationOnce(() => new Promise((resolve) => {
    loadCurrentTerm = () => resolve({ data: { ...term, successCount: 2 } })
  }))
  const user = userEvent.setup()
  const view = renderTermsWithAppProviders(
    '/terms?term_id=7',
    <Link to={`${reviewPath}&push_answer=unconfirmed`}>Open push review</Link>,
  )

  try {
    await screen.findByText(cachedTerm.meaning)
    if (connection === 'offline') fireEvent(window, new Event('offline'))
    await user.click(screen.getByRole('link', { name: 'Open push review' }))

    expect(screen.getByRole('alert').textContent).toContain('Could not confirm your answer')
    expect(screen.queryByRole('heading', { name: cachedTerm.phrase })).toBeNull()
    expect(screen.queryByText(cachedTerm.meaning)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Forgot' })).toBeNull()
    if (connection === 'offline') {
      expect(screen.getByText('Reconnect to load the current card.')).toBeTruthy()
      expect(api.get).toHaveBeenCalledTimes(1)
      fireEvent(window, new Event('online'))
    }

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
    expect(api.get).toHaveBeenLastCalledWith(`/api/v1/terms/${term.id}`, expect.anything())
    await act(async () => loadCurrentTerm())

    expect(await screen.findByRole('heading', { name: term.phrase })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remember' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Forgot' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Show definition' }))
    expect(screen.getByText('Score 2 / 3')).toBeTruthy()
    expect(api.post).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    onlineManager.setOnline(true)
  }
})

it('keeps an ambiguous answer through a failed card refresh before the browser reports a disconnect', async () => {
  const networkError = new Error('The connection dropped before the response')
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data: { ...term, successCount: 1 } })
    .mockRejectedValueOnce(networkError)
    .mockResolvedValue({ data: { ...term, successCount: 2 } })
  vi.mocked(api.post).mockRejectedValueOnce(networkError)
  const user = userEvent.setup()
  const view = renderTermsWithAppProviders(
    reviewPath,
    <Link to={reviewPath.replace(presentationId, '8a49a707-1e15-4655-974d-5d614e2f5d1e')}>Open another review</Link>,
  )

  try {
    await user.click(await screen.findByRole('button', { name: 'Remember' }))

    await screen.findByRole('button', { name: 'Try again' })
    expect(onlineManager.isOnline()).toBe(true)
    expect(screen.getByRole('alert').textContent).toContain('Could not confirm your answer')
    expect(screen.queryByRole('heading', { name: term.phrase })).toBeNull()
    expect(screen.queryByText('Answer saved.')).toBeNull()
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(api.post).toHaveBeenCalledTimes(1)

    fireEvent(window, new Event('offline'))
    fireEvent(window, new Event('online'))

    await user.click(await screen.findByRole('button', { name: 'Show definition' }))
    expect(screen.getByRole('alert').textContent).toContain('Could not confirm your answer')
    expect(screen.getByText('Score 2 / 3')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remember' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Forgot' })).toBeTruthy()
    expect(api.get).toHaveBeenCalledTimes(3)
    expect(api.post).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('link', { name: 'Open another review' }))

    await screen.findByRole('button', { name: 'Remember' })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(api.get).toHaveBeenCalledTimes(4)
    expect(api.post).toHaveBeenCalledTimes(1)
  } finally {
    view.unmount()
    onlineManager.setOnline(true)
  }
})

it('restarts an in-flight card read on reconnect and ignores its late network error', async () => {
  const networkError = new Error('The connection dropped before the response')
  let failOldRead: () => void = () => undefined
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data: { ...term, successCount: 1 } })
    .mockImplementationOnce(() => new Promise((_, reject) => {
      failOldRead = () => reject(networkError)
    }))
    .mockResolvedValueOnce({ data: { ...term, successCount: 2 } })
  vi.mocked(api.post).mockRejectedValueOnce(networkError)
  const user = userEvent.setup()
  const view = renderTermsWithAppProviders(reviewPath)

  try {
    await user.click(await screen.findByRole('button', { name: 'Show definition' }))
    await user.click(screen.getByRole('button', { name: 'Remember' }))
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
    const oldSignal = vi.mocked(api.get).mock.calls[1][1]?.signal

    fireEvent(window, new Event('offline'))
    fireEvent(window, new Event('online'))

    expect(await screen.findByText('Score 2 / 3')).toBeTruthy()
    expect(oldSignal?.aborted).toBe(true)
    expect(api.get).toHaveBeenCalledTimes(3)
    expect(api.get).toHaveBeenLastCalledWith(`/api/v1/terms/${term.id}`, expect.anything())

    await act(async () => failOldRead())

    expect(screen.getByText('Score 2 / 3')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('Could not confirm your answer')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.queryByText('Answer saved.')).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(1)
  } finally {
    view.unmount()
    onlineManager.setOnline(true)
  }
})

function BrowserBack() {
  const navigate = useNavigate()
  return <button onClick={() => navigate(-1)}>Browser back</button>
}

it.each(['succeeds', 'fails'])('waits for the current account to authorize a revisited push card when an old answer $0', async (outcome) => {
  const otherTerm = { ...term, id: 8, phrase: 'another word' }
  const savedCard = { ...term, phrase: 'previous account word', successCount: 1 }
  let finishOldAnswer: () => void = () => undefined
  let denyAccess: () => void = () => undefined
  const currentRead = new Promise<never>((_, reject) => {
    denyAccess = () => reject({ response: { status: 403 } })
  })
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data: term })
    .mockResolvedValueOnce({ data: otherTerm })
    .mockImplementation(() => currentRead)
  vi.mocked(api.post).mockImplementationOnce(() => new Promise((resolve, reject) => {
    finishOldAnswer = outcome === 'succeeds'
      ? () => resolve({ data: { card: savedCard } })
      : () => reject(new Error('The response was lost'))
  }))
  const user = userEvent.setup()
  let queryClient!: QueryClient
  renderTermsWithAppProviders(reviewPath, <>
    <Link to="/terms?term_id=8">Open another word</Link>
    <BrowserBack />
  </>, (client) => { queryClient = client })

  await user.click(await screen.findByRole('button', { name: 'Remember' }))
  expect(api.post).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('link', { name: 'Open another word' }))
  await screen.findByRole('heading', { name: otherTerm.phrase })
  await user.click(screen.getByRole('button', { name: 'Browser back' }))
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3))
  const revisitSignal = vi.mocked(api.get).mock.calls[2][1]?.signal

  await act(async () => finishOldAnswer())

  if (outcome === 'fails') {
    expect(revisitSignal?.aborted).toBe(false)
    expect(api.get).toHaveBeenCalledTimes(3)
  }
  expect(queryClient.getQueryData(['term', term.id])).toBeUndefined()
  expect(queryClient.getQueriesData({ queryKey: ['term', term.id] }).map(([, data]) => data)).not.toContainEqual(savedCard)
  expect(screen.getByText('Loading the current card…')).toBeTruthy()
  expect(screen.queryByRole('heading', { name: term.phrase })).toBeNull()
  expect(screen.queryByRole('heading', { name: savedCard.phrase })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Forgot' })).toBeNull()
  expect(screen.queryByText('Answer saved.')).toBeNull()

  await act(async () => denyAccess())

  expect(await screen.findByRole('heading', { name: 'Could not load your words' })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: savedCard.phrase })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
  expect(api.post).toHaveBeenCalledTimes(1)
})

it('reloads an invalidated ordinary word after answering from a push card and leaving the dictionary', async () => {
  const currentTerm = { ...term, successCount: 2 }
  vi.mocked(api.get).mockResolvedValue({ data: { ...term, successCount: 1 } })
  vi.mocked(api.post).mockImplementationOnce(async () => {
    vi.mocked(api.get).mockResolvedValue({ data: currentTerm })
    return { data: { card: currentTerm } }
  })
  const user = userEvent.setup()
  render(
    <AppProviders>
      <ClearQueriesOnUnmount />
      <MemoryRouter initialEntries={['/terms?term_id=7']}>
        <Link to="/terms?term_id=7">Open word</Link>
        <Link to={reviewPath}>Open push review</Link>
        <Link to="/sources">Leave dictionary</Link>
        <Routes>
          <Route path="/terms" element={<TermsList />} />
          <Route path="/sources" element={<h2>Sources</h2>} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  )

  await screen.findByText('Score 1 / 3')
  await user.click(screen.getByRole('link', { name: 'Open push review' }))
  await user.click(await screen.findByRole('button', { name: 'Remember' }))
  await screen.findByText('Answer saved.')
  await screen.findByText('Score 2 / 3')
  await user.click(screen.getByRole('link', { name: 'Leave dictionary' }))
  await screen.findByRole('heading', { name: 'Sources' })

  await user.click(screen.getByRole('link', { name: 'Open word' }))

  expect(await screen.findByText('Score 2 / 3')).toBeTruthy()
  expect(api.get).toHaveBeenCalledTimes(4)
  expect(api.get).toHaveBeenLastCalledWith(`/api/v1/terms/${term.id}`, expect.anything())
  expect(api.post).toHaveBeenCalledTimes(1)
})
