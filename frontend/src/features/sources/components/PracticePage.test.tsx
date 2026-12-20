import type { ReactNode } from 'react'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import App from 'src/App'
import type { Term } from 'src/features/terms/types'
import PracticePage from './PracticePage'
import { publishTranslationUpdate } from './translationUpdates'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }))
vi.mock('src/features/shared/components/BaseLayout', () => ({ BaseLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }))

const startPath = '/api/v1/sources/1/practice'
const answerPath = '/api/v1/sources/1/terms/1/recall'
const firstCard = { id: 1, phrase: 'word one', meaning: 'first definition', successCount: 0, learningThreshold: 3 }
const secondCard = { ...firstCard, id: 2, phrase: 'word two', meaning: null }
const progress = { termsCount: 2, learntCount: 0, unlearntCount: 2, learningCount: 1, newCount: 1, reviewTodayCount: 1 }
const present = (card: Term | null, snapshot: string | null, learningEpoch = 0, answeredSnapshotCurrent = false) =>
  ({ data: { card, snapshot, learningEpoch, answeredSnapshotCurrent, answeredCardLearnt: false, progress } })

const expectPresentationRequest = (context: { previousSnapshot?: string; answeredSnapshot?: string }) => {
  expect(api.post).toHaveBeenLastCalledWith(startPath, expect.objectContaining(context), { signal: expect.any(AbortSignal) })
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((deliver, fail) => {
    resolve = deliver
    reject = fail
  })
  return { promise, resolve, reject }
}

const renderAtPractice = (content: ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/sources/1/practice']}>
        {content}
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const renderPractice = () => renderAtPractice(
  <Routes>
    <Route path="/sources/:id/practice" element={<PracticePage />} />
    <Route path="/sources/:id" element={<Link to="/sources/1/practice">Practice this source</Link>} />
  </Routes>,
)

let cards: Term[]
let presented: number

beforeEach(() => {
  vi.resetAllMocks()
  window.sessionStorage.clear()
  cards = [firstCard, secondCard]
  presented = 0
  Object.defineProperty(window, 'speechSynthesis', {
    value: { cancel: vi.fn(), speak: vi.fn() },
    configurable: true,
  })
  globalThis.SpeechSynthesisUtterance = class {
    text: string
    lang = ''
    constructor(text: string) {
      this.text = text
    }
  } as unknown as typeof SpeechSynthesisUtterance
  vi.mocked(api.get).mockResolvedValue({ data: { id: 17 } })
  vi.mocked(api.post).mockImplementation(async (url, request) => {
    if (url === startPath) {
      const card = cards[presented] ?? cards.at(-1)
      presented += 1
      const answeredSnapshotCurrent = Boolean((request as { answeredSnapshot?: string }).answeredSnapshot)
      return present(card ?? null, `snapshot-${presented}`, 0, answeredSnapshotCurrent)
    }
    return { data: { card: { ...cards[0], successCount: 1 }, newlyLearnt: false } }
  })
})

afterEach(() => vi.restoreAllMocks())

describe('practice learning stages', () => {
  it('pronounces the displayed word from the practice card', async () => {
    cards = [{ ...firstCard, phrase: 'harbor', meaning: 'гавань' }, secondCard]
    renderPractice()

    await userEvent.click(await screen.findByRole('button', { name: 'Pronounce harbor' }))

    expect(window.speechSynthesis.cancel).toHaveBeenCalledTimes(1)
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(1)
  })

  it.each([
    [1, 3, 2],
    [2, 4, 3],
    [1, 5, 2],
  ])('renders the stage derived from score %i of threshold %i', async (score, threshold, stage) => {
    cards = [{ ...firstCard, successCount: score, learningThreshold: threshold }, secondCard]
    renderPractice()

    expect(await screen.findByText(`Learning stage ${stage} of 3`)).toBeTruthy()
  })

  it('shows the translation and hides the word in the reverse stage', async () => {
    cards = [{ ...firstCard, successCount: 3, learningThreshold: 9 }, secondCard]
    renderPractice()

    expect(await screen.findByRole('heading', { name: 'first definition' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'word one' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Reveal word' })).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Reveal word' }))
    expect(screen.getByRole('button', { name: 'Hide word' }).textContent).toBe('word one')
  })

  it('toggles a hidden word with Space in reverse stage', async () => {
    cards = [{ ...firstCard, successCount: 1, learningThreshold: 5 }, secondCard]
    renderPractice()

    await screen.findByRole('heading', { name: 'first definition' })
    fireEvent.keyDown(window, { code: 'Space' })
    expect(await screen.findByRole('button', { name: 'Hide word' })).toBeTruthy()
  })

  it('shows the typing mode and allows Remember or Forgot before submission', async () => {
    cards = [{ ...firstCard, successCount: 6, learningThreshold: 9 }, secondCard]
    renderPractice()

    expect(await screen.findByRole('heading', { name: 'first definition' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Word' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reveal word' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remember' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Forgot' })).toBeTruthy()
  })

  it('keeps the input, marks a correct answer green, and reveals the word after checking', async () => {
    cards = [{ ...firstCard, successCount: 3, learningThreshold: 5 }, secondCard]
    const actions = userEvent.setup()
    renderPractice()

    const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Word' })
    await actions.type(input, 'word one')
    await actions.click(screen.getByRole('button', { name: 'Check word' }))

    expect(input.value).toBe('word one')
    expect(input.style.borderColor).toBe('rgb(16, 185, 129)')
    expect(input.className).toContain('border-emerald-500')
    expect(screen.getByText('word one')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Hide word' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remember' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Forgot' })).toBeTruthy()
  })

  it('marks an incorrect answer red and keeps the wrong text in the input', async () => {
    cards = [{ ...firstCard, successCount: 3, learningThreshold: 5 }, secondCard]
    const actions = userEvent.setup()
    renderPractice()

    const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Word' })
    await actions.type(input, 'wrong word')
    await actions.click(screen.getByRole('button', { name: 'Check word' }))

    expect(input.value).toBe('wrong word')
    expect(input.style.borderColor).toBe('rgb(239, 68, 68)')
    expect(input.className).toContain('border-red-500')
    expect(screen.getByRole('button', { name: 'Hide word' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remember' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Forgot' })).toBeTruthy()
  })
})

describe('translation updates during practice', () => {
  const blank = { ...secondCard, successCount: 2 }
  const translated = { ...blank, meaning: 'translated definition', successCount: 0}
  const update = { viewerId: 17, sourceId: 1, cardIds: [translated.id] }

  it('uses the open snapshot when another tab confirms translation', async () => {
    cards = [blank, translated]
    renderPractice()
    await screen.findByText('No definition yet.')

    act(() => {
      publishTranslationUpdate({ ...update, viewerId: 18 })
      publishTranslationUpdate({ ...update, sourceId: 2 })
      publishTranslationUpdate({ ...update, cardIds: [999] })
    })
    expect(api.post).toHaveBeenCalledTimes(1)

    const otherTab = new BroadcastChannel('source-translation-applied')
    try {
      otherTab.postMessage(update)
      await userEvent.click(await screen.findByRole('button', { name: 'Reveal definition' }))
      expect(screen.getByText(translated.meaning)).toBeTruthy()
      expect(screen.getByText('Score 0 / 3')).toBeTruthy()
      expect(api.post).toHaveBeenCalledTimes(2)
      expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    } finally {
      otherTab.close()
    }
  })

  it('does not display a stale initial practice response that crossed confirmation', async () => {
    const stale = deferred<ReturnType<typeof present>>()
    vi.mocked(api.post).mockReturnValueOnce(stale.promise).mockResolvedValueOnce(present(translated, 'current'))
    renderPractice()
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))

    await act(async () => {
      publishTranslationUpdate(update)
      stale.resolve(present(blank, 'superseded'))
    })

    expect(await screen.findByRole('button', { name: 'Reveal definition' })).toBeTruthy()
    expect(screen.queryByText('No definition yet.')).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(2)
    expectPresentationRequest({ previousSnapshot: 'superseded' })
  })

  it.each([true, false])('keeps an in-flight answer uncounted across confirmation (confirmed before conflict: %s)', async (early) => {
    const answer = deferred<never>()
    cards = [blank, translated]
    renderPractice()
    await screen.findByText('No definition yet.')
    vi.mocked(api.post).mockReturnValueOnce(answer.promise)
    await userEvent.click(screen.getByRole('button', { name: 'Remember' }))
    if (early) act(() => publishTranslationUpdate(update))
    expect(api.post).toHaveBeenCalledTimes(2)

    await act(async () => { answer.reject({ response: { status: 409 } }) })
    if (!early) act(() => publishTranslationUpdate(update))

    expect(await screen.findByRole('button', { name: 'Reveal definition' })).toBeTruthy()
    expect(screen.getByText('0 answered')).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(3)
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
  })

  it.each(['retrying', 'reloading'])('resumes the translated blank card when %s before confirmation arrives', async (recovery) => {
    const learntBlank = { ...blank, learnt: true, successCount: 3 }
    const recallPath = `/api/v1/sources/1/terms/${blank.id}/recall`
    cards = [learntBlank, firstCard]
    const page = renderPractice()
    await screen.findByText('No definition yet.')
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409 } })

    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    const retry = await screen.findByRole('button', { name: 'Load current card' })
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(2)

    vi.mocked(api.post).mockImplementationOnce(async (_path, body) => (
      (body as { previousSnapshot?: string }).previousSnapshot === 'snapshot-1'
        ? present({ ...translated}, null)
        : present(firstCard, 'other-eligible-card')
    ))
    if (recovery === 'retrying') {
      await actions.click(retry)
    } else {
      page.unmount()
      renderPractice()
    }

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3))
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    expect(await screen.findByText(translated.meaning)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Continue practice' })).toBeTruthy()
    expect(screen.getByText('0 answered')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual([startPath, recallPath, startPath])
  })

  it('shows a translation preview without answers and continues on an eligible card', async () => {
    cards = [{ ...blank, learnt: true, successCount: 3 }, firstCard]
    renderPractice()
    await screen.findByText('No definition yet.')
    vi.mocked(api.post).mockResolvedValueOnce(present(translated, null))

    act(() => publishTranslationUpdate(update))

    expect(await screen.findByText(translated.meaning)).toBeTruthy()
    expect(screen.getByRole('heading', { name: blank.phrase })).toBe(document.activeElement)
    expect(screen.getByText('Score 0 / 3')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Forgot' })).toBeNull()
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    expect(window.sessionStorage.getItem('practice:17:1:snapshot')).toBe(JSON.stringify('snapshot-1'))

    await userEvent.click(screen.getByRole('button', { name: 'Continue practice' }))
    await screen.findByRole('heading', { name: firstCard.phrase })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remember' }).disabled).toBe(false)
    expect(api.post).toHaveBeenLastCalledWith(startPath, {}, { signal: expect.any(AbortSignal) })
    expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual([startPath, startPath, startPath])
  })

  it('retries an interrupted translation refresh and resumes the preview after another disconnect', async () => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    const interrupted = deferred<ReturnType<typeof present>>()
    const preview = present(translated, null)
    cards = [{ ...blank, learnt: true, successCount: 3 }]
    renderPractice()
    await screen.findByText('No definition yet.')
    vi.mocked(api.post).mockReturnValueOnce(interrupted.promise)

    act(() => publishTranslationUpdate(update))
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    const signal = vi.mocked(api.post).mock.calls.at(-1)?.[2]?.signal
    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    expect(signal?.aborted).toBe(true)
    await act(async () => { interrupted.resolve(present(firstCard, 'dismissed')) })

    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 503 } })
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    const retry = await screen.findByRole('button', { name: 'Load current card' })
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    vi.mocked(api.post).mockResolvedValueOnce(preview)
    await userEvent.click(retry)
    expect(await screen.findByText(translated.meaning)).toBeTruthy()
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    expect(screen.queryByText(translated.meaning)).toBeNull()
    vi.mocked(api.post).mockResolvedValueOnce(preview)
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    expect(await screen.findByText(translated.meaning)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual(Array(5).fill(startPath))
  })

  it.each(['offline', 'during the recheck'])('rechecks the original blank card after a reconnect conflict with confirmation %s', async (confirmation) => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    const answer = deferred<never>()
    const reconnect = deferred<ReturnType<typeof present>>()
    const recheck = deferred<ReturnType<typeof present>>()
    const learntBlank = { ...blank, learnt: true, successCount: 3 }
    const recallPath = `/api/v1/sources/1/terms/${blank.id}/recall`
    cards = [learntBlank]
    renderPractice()
    await screen.findByText('No definition yet.')
    vi.mocked(api.post).mockReturnValueOnce(answer.promise).mockReturnValueOnce(reconnect.promise).mockReturnValueOnce(recheck.promise)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Remember' }))

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    if (confirmation === 'offline') act(() => publishTranslationUpdate(update))
    expect(api.post).toHaveBeenCalledTimes(2)
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    const reconnectSignal = vi.mocked(api.post).mock.calls.at(-1)?.[2]?.signal

    await act(async () => { answer.reject({ response: { status: 409 } }) })
    expect(reconnectSignal?.aborted).toBe(true)
    expect(api.post).toHaveBeenCalledTimes(4)
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    await act(async () => { reconnect.resolve(present(learntBlank, 'obsolete-reconnect-snapshot')) })
    expect(screen.queryByText('No definition yet.')).toBeNull()
    if (confirmation === 'during the recheck') act(() => publishTranslationUpdate(update))

    await act(async () => { recheck.reject({ response: { status: 503 } }) })
    expect(window.sessionStorage.getItem('practice:17:1:snapshot')).toBe(JSON.stringify('snapshot-1'))
    expect(api.post).toHaveBeenCalledTimes(4)
    vi.mocked(api.post).mockResolvedValueOnce(present(translated, null))
    await actions.click(await screen.findByRole('button', { name: 'Load current card' }))

    expect(await screen.findByText(translated.meaning)).toBeTruthy()
    expect(screen.getByText('0 answered')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual([startPath, recallPath, startPath, startPath, startPath])
  })

  it('resumes the translated card after the app reloads with an old answer still pending', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const connection = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    const answer = deferred<never>()
    const resumed = deferred<ReturnType<typeof present>>()
    const retryConnection = vi.fn()
    const app = <App retryConnection={retryConnection} />
    const recallPath = `/api/v1/sources/1/terms/${blank.id}/recall`
    cards = [{ ...blank, learnt: true, successCount: 3 }]
    const oldPage = renderAtPractice(app)
    const actions = userEvent.setup()

    try {
      await screen.findByText('No definition yet.')
      vi.mocked(api.post).mockReturnValueOnce(answer.promise)
      await actions.click(screen.getByRole('button', { name: 'Remember' }))

      connection.mockReturnValue(false)
      act(() => onlineManager.setOnline(false))
      await screen.findByRole('heading', { name: 'No internet connection' })
      act(() => publishTranslationUpdate(update))

      connection.mockReturnValue(true)
      await actions.click(screen.getByRole('button', { name: 'Try again' }))
      expect(retryConnection).toHaveBeenCalledOnce()
      expect(api.post).toHaveBeenCalledTimes(2)
      expect(window.sessionStorage.getItem('practice:17:1:snapshot')).toBe(JSON.stringify('snapshot-1'))

      oldPage.unmount()
      onlineManager.setOnline(true)
      vi.mocked(api.post).mockReturnValueOnce(resumed.promise)
      renderAtPractice(app)
      await waitFor(() => expectPresentationRequest({ previousSnapshot: 'snapshot-1' }))
      await act(async () => { answer.reject({ response: { status: 409 } }) })
      await act(async () => { resumed.resolve(present({ ...translated}, null)) })

      expect(await screen.findByText(translated.meaning)).toBeTruthy()
      expect(screen.getByText('0 answered')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
      expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual([startPath, recallPath, startPath])
    } finally {
      onlineManager.setOnline(true)
    }
  })
})

describe('scheduled practice', () => {
  it('reveals each bank definition without scoring and answers the displayed card', async () => {
    const financial = { ...firstCard, phrase: 'bank', meaning: 'банк', successCount: 2 }
    const riverside = { ...secondCard, phrase: 'bank', meaning: 'берег', successCount: 1 }
    const forgotten = { ...financial, successCount: 1 }
    const remembered = { ...riverside, successCount: 2 }
    cards = [financial, riverside, forgotten]
    renderPractice()
    await screen.findByRole('heading', { name: 'банк' })
    const actions = userEvent.setup()
    expect(screen.getByText('Score 2 / 3')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Word' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reveal word' }).textContent).toBe('*'.repeat('bank'.length))
    expect(screen.queryByText('берег')).toBeNull()
    await actions.click(screen.getByRole('button', { name: 'Reveal word' }))
    expect(screen.getByText('bank')).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(1)

    vi.mocked(api.post).mockResolvedValueOnce({ data: { card: forgotten, newlyLearnt: false, returnedToLearning: false } })
    await actions.click(screen.getByRole('button', { name: 'Forgot' }))
    expect(api.post).toHaveBeenCalledWith(answerPath, { snapshot: 'snapshot-1', answer: 'forgot' })
    const revealSecond = await screen.findByRole('button', { name: 'Reveal word' })
    expect(screen.getByRole('heading', { name: 'берег' })).toBeTruthy()
    expect(screen.getByText('Score 1 / 3')).toBeTruthy()
    expect(screen.queryByText('bank')).toBeNull()
    expect(screen.getByText('bank — банк. Score after this answer: 1 / 3.')).toBeTruthy()
    expect(screen.queryByText(/Returned to learning/)).toBeNull()
    await actions.click(revealSecond)
    expect(screen.getByText('bank')).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(3)

    vi.mocked(api.post).mockResolvedValueOnce({ data: { card: remembered, newlyLearnt: false } })
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    expect(api.post).toHaveBeenCalledWith('/api/v1/sources/1/terms/2/recall', { snapshot: 'snapshot-2', answer: 'remember' })
    expect(await screen.findByText('bank. Score after this answer: 2 / 3.')).toBeTruthy()
    expect(screen.getByText('2 answered')).toBeTruthy()
  })

  it.each([
    { context: 'confirmed transition', returnedToLearning: true, answeredCardLearnt: false,
      feedback: 'word one — first definition. Returned to learning after this answer. Reach the threshold to mark it learnt again. Score after this answer: 2 / 3.' },
    { context: 'receipt without the transition flag', returnedToLearning: undefined, answeredCardLearnt: false,
      feedback: 'word one — first definition. Score after this answer: 2 / 3.' },
    { context: 'card learnt again before the refresh', returnedToLearning: true, answeredCardLearnt: true,
      feedback: 'Answer saved.' },
  ])('shows the right Forgot feedback for a $context', async ({ returnedToLearning, answeredCardLearnt, feedback }) => {
    const learntCard = { ...firstCard, learnt: true, successCount: 3, lastReviewedAt: '2026-11-22T10:00:00Z' }
    cards = [learntCard]
    renderPractice()
    await screen.findByText('Score 3 / 3')

    const forgotten = { ...firstCard, learnt: false, successCount: 2 }
    const receipt = { card: forgotten, ...(returnedToLearning === undefined ? {} : { returnedToLearning }) }
    const next = present(answeredCardLearnt ? learntCard : forgotten, 'snapshot-2', 0, true)
    next.data.answeredCardLearnt = answeredCardLearnt
    vi.mocked(api.post).mockResolvedValueOnce({ data: receipt }).mockResolvedValueOnce(next)

    await userEvent.click(screen.getByRole('button', { name: 'Forgot' }))
    expect(await screen.findByText(feedback)).toBeTruthy()
    expect(screen.queryByText(/Returned to learning/) !== null).toBe(Boolean(returnedToLearning && !answeredCardLearnt))
  })

  it.each([
    { context: 'the first successful transition', answeredCardLearnt: false,
      feedback: 'Returned to learning after this answer. Reach the threshold to mark it learnt again.' },
    { context: 'a transition followed by relearning', answeredCardLearnt: true, feedback: 'Answer saved.' },
  ])('shows the current feedback when a retry confirms $context', async ({ answeredCardLearnt, feedback }) => {
    cards = [{ ...firstCard, learnt: true, successCount: 3 }]
    renderPractice()
    await screen.findByText('Score 3 / 3')
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 503 } })
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Forgot' }))
    await screen.findByRole('alert')

    const forgotten = { ...firstCard, learnt: false, successCount: 2 }
    const next = present(secondCard, 'after-retry', 0, true)
    next.data.answeredCardLearnt = answeredCardLearnt
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { card: forgotten, returnedToLearning: true } })
      .mockResolvedValueOnce(next)
    await actions.click(screen.getByRole('button', { name: 'Forgot' }))
    expect(await screen.findByText(feedback)).toBeTruthy()
    expect(screen.queryByText(/first definition|Score after this answer/)).toBeNull()
    expect(screen.queryByText(/Returned to learning/) !== null).toBe(!answeredCardLearnt)
  })

  it('toggles the definition without scoring until Remember is selected', async () => {
    const almostLearnt = { ...firstCard, successCount: 2 }
    cards = [almostLearnt, secondCard]
    renderPractice()
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'first definition' })
    const reveal = await screen.findByRole('button', { name: 'Reveal word' })
    const remember = screen.getByRole('button', { name: 'Remember' })
    expect(screen.getByRole('button', { name: 'Forgot' })).toBeTruthy()
    expect(reveal.getAttribute('aria-expanded')).toBe('false')
    expect(reveal.textContent).toBe('*'.repeat('word one'.length))
    expect(screen.queryByText('word one')).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Word' })).toBeTruthy()
    reveal.focus()

    for (const [key, expanded] of [['{Enter}', true], [' ', false], ['{Enter}', true]] as const) {
      await actions.keyboard(key)
      expect(screen.getByRole('button', { name: expanded ? 'Hide word' : 'Reveal word' })).toBe(reveal)
      expect(reveal.getAttribute('aria-expanded')).toBe(String(expanded))
      if (expanded) expect(screen.getByText('word one')).toBeTruthy()
      else expect(screen.queryByText('word one')).toBeNull()
      expect(screen.getByRole('heading', { name: 'first definition' })).toBeTruthy()
      expect(screen.getByText('Score 2 / 3')).toBeTruthy()
      expect(screen.getByText('0 answered')).toBeTruthy()
      expect(screen.getByText('0 learnt this session')).toBeTruthy()
      expect(api.post).toHaveBeenCalledTimes(1)
    }

    const next = present(secondCard, 'snapshot-2', 0, true)
    next.data.answeredCardLearnt = true
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { card: { ...almostLearnt, successCount: 3, learnt: true }, newlyLearnt: true } })
      .mockResolvedValueOnce(next)

    await actions.click(remember)
    expect(api.post).toHaveBeenNthCalledWith(2, answerPath, { snapshot: 'snapshot-1', answer: 'remember' })
    expect(await screen.findByText('1 learnt this session')).toBeTruthy()
    expect(screen.getByText('1 answered')).toBeTruthy()
  })

  it('toggles the definition with the stars or Spacebar without scoring', async () => {
    cards = [firstCard, secondCard]
    renderPractice()
    const actions = userEvent.setup()
    const stars = await screen.findByRole('button', { name: 'Reveal definition' })
    await actions.click(stars)
    expect(screen.getByRole('button', { name: 'Hide definition' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('first definition')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Hide definition' }))
    expect(screen.queryByText('first definition')).toBeNull()

    screen.getByRole('heading', { name: 'word one' }).focus()
    await actions.keyboard(' ')
    expect(screen.getByRole('button', { name: 'Hide definition' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('first definition')).toBeTruthy()
    await actions.keyboard(' ')
    expect(screen.getByRole('button', { name: 'Reveal definition' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('first definition')).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(screen.getAllByRole('button', { name: /definition/ })).toHaveLength(1)
  })

  it('disables both answer buttons immediately and synchronously protects against repeated clicks', async () => {
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    let resolveAnswer!: (value: { data: { card: Term } }) => void
    vi.mocked(api.post).mockImplementationOnce(() => new Promise((resolve) => { resolveAnswer = resolve }))
    const remember = screen.getByRole<HTMLButtonElement>('button', { name: 'Remember' })
    const forgot = screen.getByRole<HTMLButtonElement>('button', { name: 'Forgot' })

    act(() => {
      fireEvent.click(remember)
      fireEvent.click(forgot)
      fireEvent.click(remember)
    })
    expect(remember.disabled).toBe(true)
    expect(forgot.disabled).toBe(true)
    expect(api.post).toHaveBeenCalledTimes(2)
    await act(async () => { resolveAnswer({ data: { card: firstCard } }) })
    await screen.findByRole('heading', { name: 'word two' })
    expect(api.post).toHaveBeenCalledTimes(3)
  })

  it('uses either card action after a temporary error with the same presentation', async () => {
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    const actions = userEvent.setup()
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 503 } })
    await actions.click(screen.getByRole('button', { name: 'Remember' }))

    expect((await screen.findByRole('alert')).textContent).toBe('Could not confirm your answer was saved.')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remember' }).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: 'Retry answer' })).toBeNull()
    await actions.click(screen.getByRole('button', { name: 'Forgot' }))
    await screen.findByRole('heading', { name: 'word two' })
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === answerPath)).toEqual([
      [answerPath, { snapshot: 'snapshot-1', answer: 'remember' }],
      [answerPath, { snapshot: 'snapshot-1', answer: 'forgot' }],
    ])
    expect(screen.getByText('1 answered')).toBeTruthy()
  })

  it('loads current progress after refreshing without repeating the last answer', async () => {
    const firstVisit = renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    expect(screen.getByText('2 left in source')).toBeTruthy()
    vi.mocked(api.post).mockRejectedValueOnce(new Error('The response was lost'))
    const actions = userEvent.setup()

    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('heading', { name: 'word one' })).toBeTruthy()
    firstVisit.unmount()

    const fresh = deferred<ReturnType<typeof present>>()
    vi.mocked(api.post).mockReturnValueOnce(fresh.promise)
    renderPractice()
    await screen.findByRole('heading', { name: 'Loading practice…' })
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expect(screen.queryByText('2 left in source')).toBeNull()
    expectPresentationRequest({ previousSnapshot: 'snapshot-1', answeredSnapshot: undefined })

    const refreshed = present({ ...secondCard, successCount: 1 }, 'reloaded-snapshot')
    refreshed.data.progress = { ...progress, learntCount: 1, newCount: 0, unlearntCount: 1 }
    await act(async () => { fresh.resolve(refreshed) })
    expect(screen.getByText('1 left in source')).toBeTruthy()
    expect(screen.getByText('Score 1 / 3')).toBeTruthy()
    expect(screen.getByText('0 answered')).toBeTruthy()
    expect(window.sessionStorage.getItem('practice:17:1:snapshot')).toBe(JSON.stringify('reloaded-snapshot'))
    expect(api.post).toHaveBeenCalledTimes(3)

    await actions.click(screen.getByRole('button', { name: 'Forgot' }))
    expect(await screen.findByText('1 answered')).toBeTruthy()
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === answerPath)).toEqual([
      [answerPath, { snapshot: 'snapshot-1', answer: 'remember' }],
    ])
    expect(api.post).toHaveBeenCalledWith('/api/v1/sources/1/terms/2/recall', { snapshot: 'reloaded-snapshot', answer: 'forgot' })
  })

  it.each([
    { change: 'card edit', learningEpoch: 0 },
    { change: 'source reset', learningEpoch: 1 },
  ])('confirms a historical receipt after a $change and displays only current progress', async ({ learningEpoch }) => {
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    vi.mocked(api.post).mockRejectedValueOnce(new Error('The response was lost'))
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Forgot' }))

    await screen.findByRole('alert')
    const historicalCard = { ...firstCard, meaning: 'obsolete translation', successCount: 2 }
    vi.mocked(api.post).mockResolvedValueOnce({ data: { card: historicalCard, returnedToLearning: true } })
    vi.mocked(api.post).mockResolvedValueOnce({
      data: { card: secondCard, snapshot: 'current-snapshot', learningEpoch, answeredSnapshotCurrent: false, progress },
    })
    await actions.click(screen.getByRole('button', { name: 'Forgot' }))

    await screen.findByRole('heading', { name: 'word two' })
    expectPresentationRequest({ answeredSnapshot: 'snapshot-1' })
    expect(screen.getByText('Previous answer confirmed. Showing current progress.')).toBeTruthy()
    expect(screen.getByText('0 answered')).toBeTruthy()
    expect(screen.getByText('0 learnt this session')).toBeTruthy()
    expect(screen.queryByText(/obsolete translation|Score after this answer|Returned to learning/)).toBeNull()
  })

  it('keeps a historical learnt receipt out of the current progress after cancelling a definition edit', async () => {
    const currentCard = { ...firstCard, meaning: null, successCount: 2 }
    cards = [currentCard]
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    const actions = userEvent.setup()
    vi.mocked(api.post).mockRejectedValueOnce(new Error('The response was lost'))
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    await screen.findByRole('alert')
    await actions.click(screen.getByRole('button', { name: 'Add definition' }))
    await actions.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alert')).toBeNull()

    const receipt = { card: { ...currentCard, successCount: 3, learnt: true }, newlyLearnt: true }
    vi.mocked(api.post).mockResolvedValueOnce({ data: receipt })
    vi.mocked(api.post).mockResolvedValueOnce(present(currentCard, 'after-push', 0, true))
    await actions.click(screen.getByRole('button', { name: 'Remember' }))

    expect(await screen.findByText('Answer saved.')).toBeTruthy()
    expect(screen.getByText('Score 2 / 3')).toBeTruthy()
    expect(screen.getByText('1 answered')).toBeTruthy()
    expect(screen.getByText('0 learnt this session')).toBeTruthy()
    expect(screen.queryByText(/Reached the learnt threshold|Score after this answer: 3 \/ 3/)).toBeNull()
    expectPresentationRequest({ answeredSnapshot: 'snapshot-1' })
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === answerPath)).toEqual([
      [answerPath, { snapshot: 'snapshot-1', answer: 'remember' }],
      [answerPath, { snapshot: 'snapshot-1', answer: 'remember' }],
    ])
  })

  it('asks for current content after returning from the source', async () => {
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('link', { name: 'Back to source' }))
    cards = [secondCard]
    await actions.click(screen.getByRole('link', { name: 'Practice this source' }))

    await screen.findByRole('heading', { name: 'word two' })
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    expect(api.post).toHaveBeenCalledTimes(2)
  })

  it('only retries continuation when the answer was saved but the next presentation failed', async () => {
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    vi.mocked(api.post).mockResolvedValueOnce({ data: { card: firstCard } })
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 503 } })
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    const retry = await screen.findByRole('button', { name: 'Load current card' })
    expect(screen.getByText('Answer saved.')).toBeTruthy()
    await actions.click(retry)

    await screen.findByRole('heading', { name: 'word two' })
    expect(screen.getByText('1 answered')).toBeTruthy()
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === answerPath)).toHaveLength(1)
  })

  it('waits for a fresh presentation before enabling answers after reconnecting', async () => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))

    await screen.findByRole('heading', { name: 'You’re offline' })
    expect(screen.getByText('Reconnect to continue practice.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    const fresh = deferred<ReturnType<typeof present>>()
    vi.mocked(api.post).mockReturnValueOnce(fresh.promise)
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    await screen.findByRole('heading', { name: 'Loading practice…' })
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })

    await act(async () => { fresh.resolve(present(secondCard, 'after-reset', 1)) })
    await screen.findByRole('heading', { name: 'word two' })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remember' }).disabled).toBe(false)
    expect(api.post).toHaveBeenCalledTimes(2)
  })

  it('shows an unconfirmed answer while offline and reads current progress on reconnect', async () => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    const actions = userEvent.setup()
    const answer = deferred<{ data: { card: Term } }>()
    vi.mocked(api.post).mockReturnValueOnce(answer.promise)
    await actions.click(screen.getByRole('button', { name: 'Remember' }))

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    const offlineMessage = 'Could not confirm your answer was saved. Reconnect to continue practice.'
    expect(screen.getByText(offlineMessage)).toBeTruthy()
    await act(async () => { answer.reject(new Error('The response was lost')) })
    expect(screen.getByText(offlineMessage)).toBeTruthy()

    const fresh = deferred<ReturnType<typeof present>>()
    vi.mocked(api.post).mockReturnValueOnce(fresh.promise)
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))

    await screen.findByRole('heading', { name: 'Loading practice…' })
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    await act(async () => { fresh.resolve(present({ ...firstCard, successCount: 1 }, 'current-snapshot')) })
    expect(screen.getByText('Score 1 / 3')).toBeTruthy()
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === answerPath)).toHaveLength(1)

    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    expect(await screen.findByText('1 answered')).toBeTruthy()
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === answerPath)).toEqual([
      [answerPath, { snapshot: 'snapshot-1', answer: 'remember' }],
      [answerPath, { snapshot: 'current-snapshot', answer: 'remember' }],
    ])
  })

  it('shows the ordinary offline message during a definition save', async () => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    cards = [secondCard]
    renderPractice()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Add definition' }))
    await actions.type(screen.getByRole('textbox', { name: 'Definition' }), 'a new definition')
    const save = deferred<{ data: Term }>()
    vi.mocked(api.patch).mockReturnValueOnce(save.promise)
    await actions.click(screen.getByRole('button', { name: 'Save definition' }))
    expect(api.patch).toHaveBeenCalledTimes(1)

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    expect(screen.getByText('Reconnect to continue practice.')).toBeTruthy()
    await act(async () => { save.reject(new Error('The connection was lost')) })

    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    await screen.findByRole('button', { name: 'Save definition' })
  })

  it('ignores a presentation that finishes after its connection was interrupted', async () => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    const old = deferred<ReturnType<typeof present>>()
    const fresh = deferred<ReturnType<typeof present>>()
    vi.mocked(api.post).mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
    renderPractice()
    await screen.findByRole('heading', { name: 'Loading practice…' })
    const firstSignal = vi.mocked(api.post).mock.calls[0][2]?.signal

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    expect(firstSignal?.aborted).toBe(true)
    expect(api.post).toHaveBeenCalledTimes(2)

    await act(async () => { fresh.resolve(present(secondCard, 'current-snapshot')) })
    await screen.findByRole('heading', { name: 'word two' })
    await act(async () => { old.resolve(present(firstCard, 'obsolete-snapshot')) })
    expect(screen.queryByRole('heading', { name: 'word one' })).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remember' }).disabled).toBe(false)
  })

  it('lets follow-up after a late answer acknowledgement win over an in-flight reconnect read', async () => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    const answer = deferred<{ data: { card: Term } }>()
    const refresh = deferred<ReturnType<typeof present>>()
    vi.mocked(api.post).mockReturnValueOnce(answer.promise).mockReturnValueOnce(refresh.promise)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Remember' }))

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    const refreshSignal = vi.mocked(api.post).mock.calls.at(-1)?.[2]?.signal
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()

    await act(async () => { answer.resolve({ data: { card: { ...firstCard, successCount: 1 } } }) })
    await screen.findByRole('heading', { name: 'word two' })
    expect(refreshSignal?.aborted).toBe(true)
    await act(async () => { refresh.resolve(present(firstCard, 'obsolete-reconnect-snapshot')) })
    expect(screen.queryByRole('heading', { name: 'word one' })).toBeNull()
    expect(screen.getByText('1 answered')).toBeTruthy()
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === answerPath)).toHaveLength(1)
  })

  it('keeps a verified same card available when its older answer returns a conflict after reconnect', async () => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    cards = [{ ...firstCard, meaning: null, successCount: 2 }]
    renderPractice()
    await screen.findByText('No definition yet.')
    const answer = deferred<never>()
    const current = { ...firstCard, meaning: 'new definition after reconnect'}
    vi.mocked(api.post).mockReturnValueOnce(answer.promise).mockResolvedValueOnce(present(current, 'reconnected'))
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Remember' }))

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    await screen.findByRole('button', { name: 'Reveal definition' })
    expect(screen.queryByText(current.meaning)).toBeNull()
    expect(window.sessionStorage.getItem('practice:17:1:snapshot')).toBe(JSON.stringify('reconnected'))

    await act(async () => { answer.reject({ response: { status: 409 } }) })

    expect(window.sessionStorage.getItem('practice:17:1:snapshot')).toBe(JSON.stringify('reconnected'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Load current card' })).toBeNull()
    expect(screen.getByText('0 answered')).toBeTruthy()
    expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual([startPath, answerPath, startPath])
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    expect(api.post).toHaveBeenCalledWith(answerPath, { snapshot: 'reconnected', answer: 'remember' })
  })

  it.each([
    { state: 'still in learning', learningEpoch: 0, answeredSnapshotCurrent: true, answeredCardLearnt: false,
      feedback: 'Returned to learning after this answer. Reach the threshold to mark it learnt again.' },
    { state: 'learnt again', learningEpoch: 0, answeredSnapshotCurrent: true, answeredCardLearnt: true,
      feedback: 'Answer saved.' },
    { state: 'edited', learningEpoch: 0, answeredSnapshotCurrent: false, answeredCardLearnt: false,
      feedback: 'Previous answer confirmed. Showing current progress.' },
    { state: 'reset', learningEpoch: 1, answeredSnapshotCurrent: false, answeredCardLearnt: false,
      feedback: 'Previous answer confirmed. Showing current progress.' },
  ])('handles a late Forgot acknowledgement after reconnect with the original card $state', async ({
    learningEpoch, answeredSnapshotCurrent, answeredCardLearnt, feedback,
  }) => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    cards = [{ ...firstCard, learnt: true, successCount: 3 }]
    renderPractice()
    await screen.findByText('Score 3 / 3')
    const answer = deferred<{ data: { card: Term; returnedToLearning: boolean } }>()
    const refresh = deferred<ReturnType<typeof present>>()
    vi.mocked(api.post).mockReturnValueOnce(answer.promise).mockReturnValueOnce(refresh.promise)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Forgot' }))
    expect(api.post).toHaveBeenCalledWith(answerPath, { snapshot: 'snapshot-1', answer: 'forgot' })

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    expectPresentationRequest({ previousSnapshot: 'snapshot-1', answeredSnapshot: undefined })
    await act(async () => { refresh.resolve(present(secondCard, 'reconnected', learningEpoch)) })
    await screen.findByRole('heading', { name: 'word two' })
    expect(window.sessionStorage.getItem('practice:17:1:snapshot')).toBe(JSON.stringify('reconnected'))

    const next = present(secondCard, 'after-answer', learningEpoch, answeredSnapshotCurrent)
    next.data.answeredCardLearnt = answeredCardLearnt
    vi.mocked(api.post).mockResolvedValueOnce(next)
    const forgotten = { ...firstCard, learnt: false, successCount: 2 }
    await act(async () => { answer.resolve({ data: { card: forgotten, returnedToLearning: true } }) })
    expect(await screen.findByText(feedback)).toBeTruthy()
    expectPresentationRequest({ answeredSnapshot: 'snapshot-1' })
    expect(screen.queryByText(/first definition|Score after this answer/)).toBeNull()
    expect(screen.queryByText(/Returned to learning/) !== null).toBe(answeredSnapshotCurrent && !answeredCardLearnt)
  })

  it.each([400, 409, 401, 403, 404])('discards an in-flight reconnect read when the answer receives %s', async (status) => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    const actions = userEvent.setup()
    const answer = deferred<{ data: { card: Term } }>()
    const refresh = deferred<ReturnType<typeof present>>()
    vi.mocked(api.post).mockReturnValueOnce(answer.promise).mockReturnValueOnce(refresh.promise)
    await actions.click(screen.getByRole('button', { name: 'Remember' }))

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    const refreshSignal = vi.mocked(api.post).mock.calls.at(-1)?.[2]?.signal

    await act(async () => { answer.reject({ response: { status } }) })
    const retry = await screen.findByRole<HTMLButtonElement>('button', { name: 'Load current card' })
    expect(refreshSignal?.aborted).toBe(true)
    expect(retry.disabled).toBe(false)
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    await act(async () => { refresh.resolve(present(firstCard, 'obsolete-reconnect-snapshot')) })
    expect(screen.queryByRole('heading', { name: 'word one' })).toBeNull()

    await actions.click(retry)
    await screen.findByRole('heading', { name: 'word two' })
    expectPresentationRequest({ previousSnapshot: undefined, answeredSnapshot: undefined })
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === answerPath)).toHaveLength(1)
  })

  it.each([401, 403, 404])('requires a new presentation after a conflict and hides cards after a %s', async (status) => {
    renderPractice()
    await screen.findByRole('heading', { name: 'word one' })
    const actions = userEvent.setup()
    vi.mocked(api.post).mockRejectedValueOnce(new Error('The response was lost'))
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    await screen.findByRole('alert')
    const conflictMessage = 'This presentation already has a different answer.'
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409, data: { errors: [conflictMessage] } } })
    await actions.click(screen.getByRole('button', { name: 'Forgot' }))
    await screen.findByText(conflictMessage)
    expect(api.post).toHaveBeenLastCalledWith(answerPath, { snapshot: 'snapshot-1', answer: 'forgot' })
    expect(screen.queryByRole('button', { name: 'Forgot' })).toBeNull()

    await actions.click(screen.getByRole('button', { name: 'Load current card' }))
    await screen.findByRole('heading', { name: 'word two' })
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status } })
    await actions.click(screen.getByRole('button', { name: 'Forgot' }))
    await screen.findByText('Practice unavailable')
    expect(screen.queryByRole('heading', { name: 'word two' })).toBeNull()
  })

  it('can answer without a definition or edit the definition and receive a fresh snapshot', async () => {
    cards = [secondCard]
    renderPractice()
    await screen.findByRole('heading', { name: 'word two' })
    const actions = userEvent.setup()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remember' }).disabled).toBe(false)
    await actions.click(screen.getByRole('button', { name: 'Add definition' }))
    const input = screen.getByRole('textbox', { name: 'Definition' })
    expect(document.activeElement).toBe(input)

    const translated = { ...secondCard, meaning: 'translation'}
    vi.mocked(api.patch).mockImplementationOnce(async () => {
      cards = [translated]
      return { data: translated }
    })
    await actions.type(input, ' translation ')
    await actions.click(screen.getByRole('button', { name: 'Save definition' }))
    await screen.findByRole('button', { name: 'Reveal definition' })
    expect(api.patch).toHaveBeenCalledWith('/api/v1/terms/2', {
      term: { meaning: 'translation' },
    })
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
  })

  it.each([401, 403, 404])('discards a late reconnect read after a definition save receives %s', async (status) => {
    const connection = vi.spyOn(window.navigator, 'onLine', 'get')
    cards = [secondCard, firstCard]
    renderPractice()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Add definition' }))
    await actions.type(screen.getByRole('textbox', { name: 'Definition' }), 'my draft')
    const save = deferred<{ data: Term }>()
    const refresh = deferred<ReturnType<typeof present>>()
    vi.mocked(api.patch).mockReturnValueOnce(save.promise)
    vi.mocked(api.post).mockReturnValueOnce(refresh.promise)
    await actions.click(screen.getByRole('button', { name: 'Save definition' }))

    connection.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    connection.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    const refreshSignal = vi.mocked(api.post).mock.calls.at(-1)?.[2]?.signal

    await act(async () => { save.reject({ response: { status } }) })
    const retry = await screen.findByRole('button', { name: 'Load current card' })
    expect(refreshSignal?.aborted).toBe(true)
    await act(async () => { refresh.resolve(present(secondCard, 'obsolete-reconnect-snapshot')) })
    expect(screen.queryByRole('heading', { name: 'word two' })).toBeNull()
    expect(window.sessionStorage.getItem('practice:17:1:snapshot')).toBeNull()

    await actions.click(retry)
    await screen.findByRole('heading', { name: 'word one' })
    expectPresentationRequest({ previousSnapshot: undefined })
  })

  it('shows an edit conflict and keeps the draft available for review', async () => {
    cards = [secondCard]
    renderPractice()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Add definition' }))
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Definition' })
    await actions.type(input, 'my draft')
    vi.mocked(api.patch).mockRejectedValueOnce({ response: { status: 409, data: { errors: ['This card changed.'] } } })
    await actions.click(screen.getByRole('button', { name: 'Save definition' }))
    await screen.findByText('This card changed.')
    expect(input.value).toBe('my draft')
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save definition' }).disabled).toBe(true))
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 503 } })
    await actions.click(screen.getByRole('button', { name: 'Load current card' }))
    expect(input.value).toBe('my draft')
    cards = [{ ...secondCard, meaning: 'another tab’s saved definition' }]
    await actions.click(screen.getByRole('button', { name: 'Load current card' }))
    await screen.findByRole('button', { name: 'Reveal definition' })
    expectPresentationRequest({ previousSnapshot: 'snapshot-1' })
    expect(api.patch).toHaveBeenCalledTimes(1)
  })
})
