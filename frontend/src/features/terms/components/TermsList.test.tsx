import { StrictMode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { getCurrentPushSubscription } from 'src/features/notifications/api/pushNotifications'
import { TermsList } from './TermsList'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() } }))
vi.mock('src/features/notifications/api/pushNotifications', () => ({ getCurrentPushSubscription: vi.fn() }))

const term = { id: 7, phrase: 'hello', meaning: 'привіт', learnt: false, learningScore: 0, learningThreshold: 3 }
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

it('opens the selected push card and reveals its definition before an explicit answer', async () => {
  const selectedTerm = { ...term, learningScore: 1 }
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
  expect(screen.getByText('Score 0 / 3')).toBeTruthy()
  expect(api.post).toHaveBeenCalledExactlyOnceWith(
    `/api/v1/push_reviews/${presentationId}/answer`, { termId: selectedTerm.id, subscription, answer: 'forgot' },
    expect.objectContaining({ timeout: 8000 }),
  )
  expect(api.patch).not.toHaveBeenCalled()
})

it('waits for an explicit choice and disables both answers while saving', async () => {
  let confirmAnswer: () => void = () => undefined
  vi.mocked(api.post).mockImplementation(() => new Promise((resolve) => {
    confirmAnswer = () => resolve({ data: { card: { ...term, learningScore: 1 } } })
  }))
  renderTerms(reviewPath)
  const remember = await screen.findByRole<HTMLButtonElement>('button', { name: 'Remember' })
  const forgot = screen.getByRole<HTMLButtonElement>('button', { name: 'Forgot' })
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
