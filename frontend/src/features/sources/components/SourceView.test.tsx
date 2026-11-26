import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { onlineManager, QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrowserRouter, Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import toast from 'react-hot-toast'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { utils, write } from 'xlsx'
import api from 'src/lib/axios'
import { AppProviders } from 'src/providers/AppProviders'
import type { PublicSource, Source, SourceDetails, SourceTerm } from '../types'
import { sourceKey, sourceSettingsKey } from '../api/getSource'
import { sourceDuplicatesKey, type SourceDuplicateGroup } from '../api/sourceDuplicates'
import { epubCounts, epubFixture, epubFrequencies } from '../testFixtures/epubFixture'
import { prepareTextImport } from '../textImport'
import type { TextImportWorkerRequest, TextImportWorkerResponse } from '../textImport.worker'
import PublicSourcesPage from './PublicSourcesPage'
import MySourcesPage from './MySourcesPage'
import PracticePage from './PracticePage'
import SourceView from './SourceView'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn(), delete: vi.fn(), post: vi.fn() } }))
vi.mock('src/features/shared/components/BaseLayout', () => ({ BaseLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }))

const author = { id: 1, username: 'author' }
const reader = { id: 2, username: 'reader' }
const sourcePath = '/sources/10'
const publicSourcesPath = '/api/v1/sources/public'
const sourceTermsPath = `/api/v1${sourcePath}/terms`
const sourceTranslatePath = `/api/v1${sourcePath}/translate`
const recallPath = (termId: number) => `${sourceTermsPath}/${termId}/recall`
const duplicatesPath = `/api/v1${sourcePath}/duplicates`
const textImportsPath = '/api/v1/text_imports'
const uploadTextLabel = 'Upload TXT, SRT, VTT, or EPUB files'
const otherSourcePath = '/sources/20'
const otherSource: Source = {
  id: 20, title: 'Another source', isPublic: false, userId: author.id, targetLanguage: null, settingsRevision: 0,
}
let source: Source
let terms: SourceTerm[]
let duplicateGroups: SourceDuplicateGroup[]
let currentUser: typeof reader
let importWorkers: TestTextImportWorker[]

const sourceSummary = (): PublicSource => ({
  id: source.id,
  title: source.title,
  isPublic: source.isPublic,
  userId: source.userId,
  targetLanguage: source.targetLanguage,
  authorUsername: source.authorUsername,
  termsCount: terms.length,
})

const saveSourceSettings = (changes: Partial<Source>) => {
  source = { ...source, ...changes, settingsRevision: source.settingsRevision + 1 }
  return { data: source }
}

class TestTextImportWorker {
  url: URL
  options: WorkerOptions
  onmessage?: (event: MessageEvent<TextImportWorkerResponse>) => void
  terminate = vi.fn()

  constructor(url: URL, options: WorkerOptions) {
    this.url = url
    this.options = options
    importWorkers.push(this)
  }

  postMessage = vi.fn(async ({ text, files }: TextImportWorkerRequest) => {
    const report = (data: TextImportWorkerResponse) => this.onmessage?.(new MessageEvent('message', { data }))
    const { frequencies } = await prepareTextImport(text, files, (result) => report({ type: 'input', result }))
    report({ type: 'complete', frequencies })
  })
}

const numberedTerms = (count: number) => Array.from({ length: count }, (_, index) => ({
  id: index + 1,
  phrase: `word ${index + 1}`,
  meaning: `definition ${index + 1}`,
  priority: 6,
  sourceId: source.id,
  learnt: false,
  contentVersion: index + 1,
}))

const deferredRead = () => {
  let release!: () => void
  const promise = new Promise<void>((resolve) => { release = resolve })
  return { promise, release }
}

const failedConfirmation = (rollback: boolean) => rollback
  ? { response: { status: 422, data: { errors: ['Could not confirm the import. Try saving again.'] } } }
  : new Error('Connection lost before receiving confirmation')

const duplicateGroup = (phrase: string, id: number): SourceDuplicateGroup => ({
  phrase,
  phraseKey: phrase.toLowerCase(),
  observedFrequency: 7,
  terms: [
    { id, phrase, meaning: 'first translation', learnt: true, contentVersion: 2 },
    { id: id + 1, phrase: phrase.toUpperCase(), meaning: 'second translation', learnt: false, contentVersion: 4 },
  ],
})

const xlsxFile = (worksheet: ReturnType<typeof utils.aoa_to_sheet>) => {
  const workbook = utils.book_new()
  utils.book_append_sheet(workbook, worksheet)
  const file = new File([], 'cards.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  Object.defineProperty(file, 'arrayBuffer', { value: async () => write(workbook, { bookType: 'xlsx', type: 'array' }) })
  return file
}

const sourceRoutes = (path: string) => (
  <MemoryRouter initialEntries={[path]}>
    <Link to={sourcePath}>Open original source</Link>
    <Link to={otherSourcePath}>Open another source</Link>
    <Link to="/sources/my">Open My Sources</Link>
    <Link to="/sources/public">Open Public Sources</Link>
    <Routes>
      <Route path="/sources/my" element={<MySourcesPage />} />
      <Route path="/sources/public" element={<PublicSourcesPage />} />
      <Route path="/sources/:id/practice" element={<PracticePage />} />
      <Route path="/sources/:id" element={<SourceView />} />
    </Routes>
  </MemoryRouter>
)

const renderSources = (path = sourcePath, user?: typeof currentUser) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (user) client.setQueryData(['user'], user)
  render(<QueryClientProvider client={client}>{sourceRoutes(path)}</QueryClientProvider>)
  return client
}

const renderSourcesWithPendingSettings = (initialUrl = '/sources/my', settingsUrl = '/settings') => {
  const chunk = deferredRead()
  const loadSettings = vi.fn(async () => {
    await chunk.promise
    return { default: () => <h1>Settings</h1> }
  })
  const Settings = lazy(loadSettings)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const previousUrl = window.location.href
  const previousEntry: unknown = window.history.state
  window.history.replaceState(null, '', initialUrl)
  const view = render(
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Link to={settingsUrl}>Open Settings</Link>
        <Suspense fallback={<p>Loading page…</p>}>
          <Routes>
            <Route path="/sources/my" element={<MySourcesPage />} />
            <Route path="/sources/:id" element={<SourceView />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </QueryClientProvider>,
  )

  return {
    loadSettings,
    releaseSettings: chunk.release,
    cleanup: () => {
      view.unmount()
      window.history.replaceState(previousEntry, '', previousUrl)
    },
  }
}

const ProductionQueryCleanup = ({ onClient }: { onClient?: (client: QueryClient) => void }) => {
  const client = useQueryClient()
  useEffect(() => {
    onClient?.(client)
    return () => client.clear()
  }, [client, onClient])
  return null
}

const renderProductionSource = (onClient?: (client: QueryClient) => void, path = sourcePath) => render(
  <AppProviders>
    <ProductionQueryCleanup onClient={onClient} />
    {sourceRoutes(path)}
  </AppProviders>,
)

beforeEach(() => {
  currentUser = reader
  source = {
    id: 10,
    title: 'Published dictionary',
    isPublic: true,
    userId: author.id,
    targetLanguage: null,
    settingsRevision: 0,
    authorUsername: author.username,
  }
  terms = []
  duplicateGroups = []
  importWorkers = []
  vi.resetAllMocks()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('Worker', TestTextImportWorker)
  toast.remove()
  window.sessionStorage.clear()
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    const isOwner = currentUser.id === source.userId
    switch (url) {
      case '/api/v1/current_user': return { data: currentUser }
      case '/api/v1/translation_provider_keys': return {
        data: [{ provider: 'groq', connected: true }, { provider: 'openrouter', connected: true }],
      }
      case '/api/v1/sources': return { data: { data: [{ ...source, termsCount: terms.length }] } }
      case publicSourcesPath: return { data: { data: source.isPublic ? [sourceSummary()] : [] } }
      case `/api/v1${sourcePath}`: {
        if (!isOwner) return { data: sourceSummary() }

        const learntCount = terms.filter((term) => term.learnt).length
        const learningCount = terms.filter((term) => !term.learnt && term.nextReviewAt).length
        const endOfToday = new Date().setHours(23, 59, 59, 999)
        return { data: {
          ...source,
          termsCount: terms.length,
          learntCount,
          unlearntCount: terms.length - learntCount,
          learningCount,
          newCount: terms.length - learntCount - learningCount,
          reviewTodayCount: terms.filter((term) => term.nextReviewAt && Date.parse(term.nextReviewAt) <= endOfToday).length,
          untranslatedCount: terms.filter((term) => !term.meaning?.trim()).length,
          resetProgressSnapshot: 'reset-snapshot',
        } }
      }
      case sourceTermsPath: {
        const { page, learnt } = config?.params ?? {}
        const filtered = isOwner ? terms.filter((term) => !!term.learnt === learnt) : terms
        const totalPages = Math.max(1, Math.ceil(filtered.length / 10))
        const currentPage = Math.min(page, totalPages)
        return {
          data: {
            data: filtered.slice((currentPage - 1) * 10, currentPage * 10).map((term) => isOwner
              ? { ...term, learningSnapshot: `snapshot-${term.id}-${term.contentVersion}` }
              : term),
            meta: { currentPage, totalPages, totalCount: filtered.length, perPage: 10 },
          },
        }
      }
      case duplicatesPath: {
        if (!isOwner) throw new Error('Unexpected duplicates request from a reader')
        const totalPages = Math.max(1, Math.ceil(duplicateGroups.length / 10))
        const currentPage = Math.min(Number(config?.params?.page), totalPages)
        return { data: {
          data: duplicateGroups.slice((currentPage - 1) * 10, currentPage * 10),
          meta: { currentPage, totalPages, totalCount: duplicateGroups.length, perPage: 10 },
        } }
      }
      case `/api/v1${otherSourcePath}`: return { data: { ...otherSource, termsCount: 1, learntCount: 0, unlearntCount: 1 } }
      case `/api/v1${otherSourcePath}/terms`: return {
        data: { data: [{ id: 999, phrase: 'another card', sourceId: otherSource.id }], meta: { currentPage: 1, totalPages: 1 } },
      }
      default: {
        const term = terms.find((item) => url === `/api/v1/terms/${item.id}`)
        if (isOwner && term) return { data: term }
        throw new Error(`Unexpected request to ${url}`)
      }
    }
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('opening a practice card in its source dictionary', () => {
  beforeEach(() => {
    currentUser = author
    source.targetLanguage = 'uk'
  })

  it('accepts both answers for a saved card without a definition and translates the exact card only on request', async () => {
    terms = numberedTerms(12)
    const card = { ...terms[10], phrase: 'Banks', meaning: null, contentVersion: 11, learningThreshold: 3, learningScore: 0 }
    terms[10] = card
    terms[0] = { ...terms[0], phrase: card.phrase }
    const practicePath = `/api/v1${sourcePath}/practice`
    const cardPath = `/api/v1/terms/${card.id}`
    const dictionaryReload = deferredRead()
    const get = vi.mocked(api.get).getMockImplementation()!
    let cardReads = 0
    let shown = 0
    let score = 0
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === cardPath && ++cardReads > 1) await dictionaryReload.promise
      return get(url, config)
    })
    vi.mocked(api.post).mockImplementation(async (url, body) => {
      if (url === practicePath) {
        const { answeredSnapshot } = body as { answeredSnapshot?: string }
        return { data: {
          card: { ...terms[10], learningScore: score }, snapshot: `practice-${++shown}`,
          progress: { unlearntCount: terms.length }, learningEpoch: 0, answeredSnapshotCurrent: !!answeredSnapshot,
        } }
      }
      if (url === recallPath(card.id)) {
        score = (body as { answer: string }).answer === 'remember' ? 1 : 0
        return { data: { card: { ...card, learningScore: score } } }
      }
      if (url === sourceTranslatePath) {
        const translatedCard = { ...card, meaning: 'банки', automaticTranslation: true, contentVersion: card.contentVersion + 1 }
        terms[10] = translatedCard
        return { data: { results: [{ id: card.id, outcome: 'applied', card: translatedCard }] } }
      }
      throw new Error(`Unexpected request to ${url}`)
    })
    const user = userEvent.setup()
    renderSources()

    await user.click(await screen.findByRole('button', { name: 'Add Term Manually' }))
    await user.type(screen.getByRole('textbox', { name: 'Phrase' }), 'Unsaved draft')
    expect(api.post).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Practice' }))
    await screen.findByRole('heading', { name: card.phrase })
    expect(screen.getByText('No definition yet.')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Unsaved draft' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Forgot' }))
    expect(await screen.findByText('1 answered')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Remember' }))
    expect(await screen.findByText('2 answered')).toBeTruthy()
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === recallPath(card.id))).toEqual([
      [recallPath(card.id), { answer: 'forgot', snapshot: 'practice-1' }],
      [recallPath(card.id), { answer: 'remember', snapshot: 'practice-2' }],
    ])

    await user.click(await screen.findByRole('link', { name: 'Open in dictionary' }))
    const selectCard = await screen.findByRole<HTMLInputElement>('checkbox', { name: `Select for translation: ${card.phrase}` })
    expect(api.get).toHaveBeenCalledWith(cardPath, { signal: expect.any(AbortSignal) })
    expect(screen.queryByText('definition 1')).toBeNull()
    expect(selectCard.checked).toBe(false)
    expect(screen.queryByRole('button', { name: 'Translate' })).toBeNull()
    expect(vi.mocked(api.get).mock.calls.some(([url]) => url === '/api/v1/translation_provider_keys')).toBe(false)
    expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual([
      practicePath, recallPath(card.id), practicePath, recallPath(card.id), practicePath,
    ])

    await user.click(selectCard)
    await user.selectOptions(await screen.findByLabelText('Provider'), 'openrouter')
    expect(vi.mocked(api.post).mock.calls.some(([url]) => url === sourceTranslatePath)).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Translate' }))

    expect(await screen.findByText('банки')).toBeTruthy()
    await waitFor(() => expect(cardReads).toBeGreaterThan(1))
    expect(api.post).toHaveBeenLastCalledWith(sourceTranslatePath, {
      expectedUserId: author.id, provider: 'openrouter', cards: [{ id: card.id, phrase: card.phrase }],
    })
    await act(async () => { dictionaryReload.release() })
  })

  it.each([
    { current: 0, scenario: 'refreshes the current card' },
    { current: 1, scenario: 'keeps the draft open on another card' },
  ])('$scenario when translation finishes after returning to practice', async ({ current }) => {
    const untranslated = numberedTerms(2).map((term) => ({ ...term, meaning: null, learningScore: 2, learningThreshold: 3 }))
    terms = untranslated
    const translated = untranslated[0]
    const currentCard = untranslated[current]
    const practicePath = `/api/v1${sourcePath}/practice`
    const resumeSnapshot = 'before-translation'
    const updatedSnapshot = 'after-translation'
    const response = deferredRead()
    vi.mocked(api.post).mockImplementation(async (url, body) => {
      if (url === sourceTranslatePath) {
        await response.promise
        const receipt = { ...translated, meaning: 'API translation', contentVersion: translated.contentVersion + 1 }
        terms[0] = { ...receipt, meaning: 'Current server definition', contentVersion: receipt.contentVersion + 1, learningScore: 0 }
        return { data: { results: [{ id: receipt.id, outcome: 'applied', card: receipt }] } }
      }
      if (url === practicePath) {
        const snapshot = terms[current].contentVersion === currentCard.contentVersion ? resumeSnapshot : updatedSnapshot
        return { data: { card: terms[current], snapshot, learningEpoch: 0, progress: { unlearntCount: 2 } } }
      }
      if (url === recallPath(currentCard.id)) {
        expect(body).toEqual({ snapshot: updatedSnapshot, answer: 'remember' })
        return { data: { card: terms[current] } }
      }
      throw new Error(`Unexpected request to ${url}`)
    })
    const actions = userEvent.setup()
    renderSources(`${sourcePath}?term_id=${translated.id}`)

    await actions.click(await screen.findByRole('checkbox', { name: `Select for translation: ${translated.phrase}` }))
    await screen.findByLabelText('Provider')
    await actions.click(screen.getByRole('button', { name: 'Translate' }))
    await actions.click(screen.getByRole('button', { name: 'Practice' }))
    await screen.findByRole('heading', { name: currentCard.phrase })
    expect(screen.getByText('Score 2 / 3')).toBeTruthy()

    if (current !== 0) {
      await actions.click(screen.getByRole('button', { name: 'Add definition' }))
      await actions.type(screen.getByRole('textbox', { name: 'Definition' }), 'My ongoing draft')
    }
    await act(async () => { response.release() })

    if (current !== 0) {
      expect(api.post).toHaveBeenCalledTimes(2)
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Definition' }).value).toBe('My ongoing draft')
      expect(screen.getByText('Score 2 / 3')).toBeTruthy()
      return
    }

    await actions.click(await screen.findByRole('button', { name: 'Reveal definition' }))
    expect(screen.getByText('Current server definition').closest('[hidden]')).toBeNull()
    expect(screen.queryByText('API translation')).toBeNull()
    expect(screen.getByText('Score 0 / 3')).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(3)
    expect(api.post).toHaveBeenLastCalledWith(practicePath, { previousSnapshot: resumeSnapshot }, { signal: expect.any(AbortSignal) })
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    expect(api.post).toHaveBeenCalledWith(recallPath(currentCard.id), { snapshot: updatedSnapshot, answer: 'remember' })
  })

  it('resumes the translated card as a preview when translation finishes in the dictionary', async () => {
    const [first, next] = numberedTerms(2)
    const blank = { ...first, meaning: null, learnt: true, learningScore: 3, learningThreshold: 3 }
    const translated = {
      ...blank, meaning: 'Translated before returning', automaticTranslation: true, learnt: false,
      learningScore: 0, contentVersion: blank.contentVersion + 1,
    }
    terms = [blank, next]
    const practicePath = `/api/v1${sourcePath}/practice`
    const previousSnapshot = 'unanswered-learnt-card'
    vi.mocked(api.post).mockImplementation(async (url, body) => {
      if (url === sourceTranslatePath) {
        terms[0] = translated
        return { data: { results: [{ id: translated.id, outcome: 'applied', card: translated }] } }
      }
      if (url === practicePath) {
        const resumed = (body as { previousSnapshot?: string }).previousSnapshot === previousSnapshot
        const stillBlank = terms[0] === blank
        const card = stillBlank ? blank : resumed ? translated : next
        const snapshot = stillBlank ? previousSnapshot : resumed ? null : 'next-eligible-card'
        return { data: { card, snapshot, learningEpoch: 0, progress: { unlearntCount: 21 } } }
      }
      throw new Error(`Unexpected request to ${url}`)
    })
    const actions = userEvent.setup()
    renderSources(`${sourcePath}/practice`)

    await actions.click(await screen.findByRole('link', { name: 'Open in dictionary' }))
    await actions.click(await screen.findByRole('checkbox', { name: `Select for translation: ${blank.phrase}` }))
    await screen.findByLabelText('Provider')
    await actions.click(screen.getByRole('button', { name: 'Translate' }))
    expect(await screen.findByText('1 translated.')).toBeTruthy()
    expect(vi.mocked(api.post).mock.calls.map(([url]) => url)).toEqual([practicePath, sourceTranslatePath])

    await actions.click(screen.getByRole('button', { name: 'Practice' }))
    expect(await screen.findByText(translated.meaning)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expect(api.post).toHaveBeenLastCalledWith(practicePath, { previousSnapshot }, { signal: expect.any(AbortSignal) })

    await actions.click(screen.getByRole('button', { name: 'Continue practice' }))
    await screen.findByRole('heading', { name: next.phrase })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remember' }).disabled).toBe(false)
    expect(api.post).toHaveBeenLastCalledWith(practicePath, {}, { signal: expect.any(AbortSignal) })
  })

  it('edits a saved card directly in its source dictionary', async () => {
    terms = numberedTerms(12)
    const card = { ...terms[11], meaning: null, learnt: true, contentVersion: 12 }
    terms[11] = card
    vi.mocked(api.patch).mockImplementationOnce(async () => {
      const updatedCard = { ...card, meaning: 'ручний переклад', learnt: false, contentVersion: card.contentVersion + 1 }
      terms[11] = updatedCard
      return { data: updatedCard }
    })
    const user = userEvent.setup()
    renderSources(`${sourcePath}?term_id=${card.id}`)

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Phrase' }).value).toBe(card.phrase)
    await user.type(screen.getByRole('textbox', { name: 'Definition' }), 'ручний переклад')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('ручний переклад')).toBeTruthy()
    expect(api.patch).toHaveBeenCalledExactlyOnceWith(`/api/v1/terms/${card.id}`, {
      term: { phrase: card.phrase, meaning: 'ручний переклад' }, expectedContentVersion: card.contentVersion,
    })
    expect(api.post).not.toHaveBeenCalled()
  })

  it.each([
    { termId: 'invalid', shouldRead: false },
    { termId: '123', shouldRead: true },
    { termId: '999', shouldRead: true },
    { termId: '1', shouldRead: false, viewer: reader },
  ])('handles an unavailable card ($termId) and returns to the dictionary', async ({ termId, shouldRead, viewer }) => {
    if (viewer) currentUser = viewer
    terms = numberedTerms(1)
    const cardPath = `/api/v1/terms/${termId}`
    const get = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === '/api/v1/terms/999') return { data: { id: 999, sourceId: otherSource.id, phrase: 'another card' } }
      if (url === '/api/v1/terms/123') throw { response: { status: 404 } }
      return get(url, config)
    })
    renderSources(`${sourcePath}?term_id=${termId}`)

    expect(await screen.findByRole('heading', { name: 'Card unavailable' })).toBeTruthy()
    expect(vi.mocked(api.get).mock.calls.some(([url]) => url === cardPath)).toBe(shouldRead)
    expect(screen.queryByText('another card')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(api.post).not.toHaveBeenCalled()

    await userEvent.setup().click(screen.getByRole('link', { name: 'Back to all terms' }))
    expect(await screen.findByText('word 1')).toBeTruthy()
  })
})

describe('explicit source translation', () => {
  beforeEach(() => {
    currentUser = author
    source = { ...source, targetLanguage: 'uk' }
    terms = numberedTerms(3).map((term) => ({ ...term, meaning: null }))
  })

  it('sends only the selected cards on Translate and shows the paid results before the dictionary reload completes', async () => {
    const refetch = deferredRead()
    const originalGet = vi.mocked(api.get).getMockImplementation()!
    let refetching = false
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === sourceTermsPath && refetching) await refetch.promise
      return originalGet(url, config)
    })
    vi.mocked(api.post).mockImplementation(async () => {
      refetching = true
      const [first, second, third] = terms
      const applied = { ...first, meaning: 'переклад', automaticTranslation: true, contentVersion: first.contentVersion! + 1 }
      terms = [applied, second, third]
      return { data: { results: [
        { id: first.id, outcome: 'applied', card: applied },
        { id: second.id, outcome: 'failed', card: second },
      ] } }
    })
    renderSources()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: word 1' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select for translation: word 2' }))
    await user.selectOptions(await screen.findByLabelText('Provider'), 'openrouter')
    expect(screen.getByText('openai/gpt-oss-20b')).toBeTruthy()
    expect(api.post).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Translate' }))

    expect(await screen.findByText('переклад')).toBeTruthy()
    expect(screen.getByText('1 translated, 1 without a usable result.')).toBeTruthy()
    expect(api.post).toHaveBeenCalledExactlyOnceWith(sourceTranslatePath, {
      expectedUserId: author.id, provider: 'openrouter',
      cards: [{ id: 1, phrase: 'word 1' }, { id: 2, phrase: 'word 2' }],
    })
    await act(async () => { refetch.release() })
  })

  it('keeps the exact selected phrase across pages and requires a new selection after a rename', async () => {
    terms = numberedTerms(11).map((term) => ({ ...term, meaning: null }))
    terms[0] = { ...terms[0], phrase: 'Banks' }
    vi.mocked(api.post).mockRejectedValueOnce({
      response: { status: 409, data: { errors: ['A selected card changed. Review the current words and select them again.'] } },
    })
    renderSources()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: Banks' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('word 11')
    terms[0] = { ...terms[0], phrase: 'River', contentVersion: 2 }
    await screen.findByLabelText('Provider')
    await user.click(screen.getByRole('button', { name: 'Translate' }))

    expect((await screen.findByRole('alert')).textContent).toBe(
      'A selected card changed. Review the current words and select them again.',
    )
    expect(api.post).toHaveBeenCalledExactlyOnceWith(sourceTranslatePath, {
      expectedUserId: author.id, provider: 'groq', cards: [{ id: 1, phrase: 'Banks' }],
    })

    await user.click(screen.getByRole('button', { name: 'Previous' }))
    const current = await screen.findByRole('checkbox', { name: 'Select for translation: River' }) as HTMLInputElement
    expect(current.checked).toBe(false)
    expect(api.post).toHaveBeenCalledTimes(1)
    await user.click(current)
    expect(screen.getByText('1 / 20 selected')).toBeTruthy()
    vi.mocked(api.post).mockResolvedValueOnce({ data: { results: [{ id: 1, outcome: 'failed', card: terms[0] }] } })
    await user.click(screen.getByRole('button', { name: 'Translate' }))
    expect(api.post).toHaveBeenNthCalledWith(2, sourceTranslatePath, {
      expectedUserId: author.id, provider: 'groq', cards: [{ id: 1, phrase: 'River' }],
    })
    expect(await screen.findByText('0 translated, 1 without a usable result.')).toBeTruthy()
  })

  it('allows overlapping clicks and keeps a newer result when replies arrive out of order', async () => {
    const earlier = deferredRead()
    const later = deferredRead()
    const base = terms[0]
    vi.mocked(api.post)
      .mockImplementationOnce(async () => {
        await earlier.promise
        return { data: { results: [{ id: base.id, outcome: 'applied', card: { ...base, meaning: 'Older', contentVersion: 4 } }] } }
      })
      .mockImplementationOnce(async () => {
        await later.promise
        const authoritative = { ...base, meaning: 'Current', contentVersion: 5 }
        terms = [authoritative, ...terms.slice(1)]
        return { data: { results: [{ id: base.id, outcome: 'skipped', card: authoritative }] } }
      })
    renderSources()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: word 1' }))
    await screen.findByLabelText('Provider')
    const translate = screen.getByRole('button', { name: 'Translate' })
    await user.click(translate)
    await user.click(translate)
    expect(screen.getByText('2 translation requests in progress…')).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(2)
    for (const click of [1, 2]) {
      expect(api.post).toHaveBeenNthCalledWith(click, sourceTranslatePath, {
        expectedUserId: author.id, provider: 'groq', cards: [{ id: 1, phrase: 'word 1' }],
      })
    }

    await act(async () => { later.release() })
    expect(await screen.findByText('Current')).toBeTruthy()
    expect(screen.getByText('0 translated, 1 skipped (already translated or changed).')).toBeTruthy()
    await act(async () => { earlier.release() })
    expect(screen.queryByText('Older')).toBeNull()
    expect(screen.getByText('Current')).toBeTruthy()
    expect(screen.getByText('0 translated, 1 skipped (already translated or changed).')).toBeTruthy()
  })

  it('keeps selection after a provider error and never replays translation on reconnect', async () => {
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 429, data: { errors: ['Groq rate limit reached.'] } } })
      .mockResolvedValueOnce({ data: { results: [{ id: 1, outcome: 'failed', card: terms[0] }] } })
    renderSources()
    const user = userEvent.setup()
    const selected = await screen.findByRole('checkbox', { name: 'Select for translation: word 1' }) as HTMLInputElement
    await user.click(selected)
    await screen.findByLabelText('Provider')
    const translate = screen.getByRole('button', { name: 'Translate' }) as HTMLButtonElement
    await user.click(translate)
    expect(await screen.findByText('Groq rate limit reached.')).toBeTruthy()
    expect(selected.checked).toBe(true)

    try {
      act(() => onlineManager.setOnline(false))
      expect(translate.disabled).toBe(true)
      await user.click(translate)
      await act(async () => { onlineManager.setOnline(true) })
      expect(api.post).toHaveBeenCalledTimes(1)
      expect(selected.checked).toBe(true)
      await user.click(translate)
      expect(api.post).toHaveBeenCalledTimes(2)
    } finally {
      act(() => onlineManager.setOnline(true))
    }
  })

  it('drops late feedback after an account switch and hides translation from readers', async () => {
    const waiting = deferredRead()
    vi.mocked(api.post).mockImplementation(async () => {
      await waiting.promise
      return { data: { results: [{ id: 1, outcome: 'applied', card: { ...terms[0], meaning: 'Owner only', contentVersion: 8 } }] } }
    })
    const client = renderSources()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: word 1' }))
    await screen.findByLabelText('Provider')
    await user.click(screen.getByRole('button', { name: 'Translate' }))
    currentUser = reader
    await act(async () => { client.setQueryData(['user'], reader) })
    await act(async () => { waiting.release() })

    expect(await screen.findByText('word 1')).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: 'Select for translation: word 1' })).toBeNull()
    expect(screen.queryByText('Owner only')).toBeNull()
    expect(screen.queryByText('1 translated.')).toBeNull()
  })
})

describe('published dictionary', () => {
  it('checks publication again when the reader returns to the catalogue', async () => {
    const refresh = deferredRead()
    const respond = vi.mocked(api.get).getMockImplementation()!
    let reads = 0
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === publicSourcesPath && ++reads === 2) await refresh.promise
      return respond(url, config)
    })
    renderProductionSource(undefined, '/sources/public')
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('link', { name: source.title }))
    await screen.findByRole('heading', { name: source.title })
    saveSourceSettings({ isPublic: false })

    await actions.click(screen.getByRole('link', { name: 'Open Public Sources' }))
    expect(await screen.findByText('Loading sources…')).toBeTruthy()
    expect(reads).toBe(2)
    expect(screen.queryByRole('link', { name: source.title })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy to My Sources' })).toBeNull()

    await act(async () => { refresh.release() })
    expect(await screen.findByText('No public sources yet.')).toBeTruthy()
    expect(screen.queryByRole('link', { name: source.title })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy to My Sources' })).toBeNull()
  })

  it('hides a cached page during revalidation and after a failed read', async () => {
    const refresh = deferredRead()
    const firstPage = { ...sourceSummary(), id: 30, title: 'Page one dictionary' }
    const replacement = { ...sourceSummary(), id: 31, title: 'Newly published dictionary' }
    const respond = vi.mocked(api.get).getMockImplementation()!
    let secondPageReads = 0
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url !== publicSourcesPath) return respond(url, config)

      const page = config?.params?.page
      if (page === 2 && ++secondPageReads === 2) {
        await refresh.promise
        throw new Error('Connection lost')
      }
      const item = page === 1 ? firstPage : source.isPublic ? sourceSummary() : replacement
      return { data: { data: [item], meta: { currentPage: page, totalPages: 2 } } }
    })
    renderProductionSource(undefined, '/sources/public')
    const actions = userEvent.setup()

    await screen.findByRole('link', { name: firstPage.title })
    await actions.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByRole('link', { name: source.title })
    await actions.click(screen.getByRole('button', { name: 'Previous' }))
    await screen.findByRole('link', { name: firstPage.title })
    saveSourceSettings({ isPublic: false })

    await actions.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('Loading sources…')).toBeTruthy()
    expect(secondPageReads).toBe(2)
    expect(screen.queryByRole('link', { name: source.title })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy to My Sources' })).toBeNull()

    await act(async () => { refresh.release() })
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load public sources')
    expect(screen.queryByRole('link', { name: source.title })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy to My Sources' })).toBeNull()

    await actions.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: replacement.title })).toBeTruthy()
    expect(screen.queryByRole('link', { name: source.title })).toBeNull()
    expect(secondPageReads).toBe(3)
  })

  it('shows the reader every published card in order across pages regardless of the author’s progress', async () => {
    const publishedTerms = numberedTerms(12).map((term, index) => ({
      ...term,
      observedFrequency: index === 0 ? 6 : null,
      automaticTranslation: index === 0,
      learnt: index % 2 === 1,
      learningScore: index % 2 === 1 ? 3 : 1,
      learningThreshold: 3,
      nextReviewAt: '2026-11-19T10:00:00Z',
      learningSnapshot: `snapshot-${term.id}`,
    }))
    terms = publishedTerms
    renderSources('/sources/public')
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('link', { name: source.title }))

    const expectReaderPage = async (pageTerms: typeof publishedTerms) => {
      await screen.findByText(pageTerms[0].phrase)
      expect(screen.getAllByText(/^(word|definition) \d+$/).map((element) => element.textContent))
        .toEqual(pageTerms.flatMap(({ phrase, meaning }) => [phrase, meaning]))
      expect(screen.getByText('12 terms')).toBeTruthy()
      expect(screen.queryByRole('group', { name: 'Term views' })).toBeNull()
      expect(screen.queryByText(/\blearnt\b|\bunlearned\b|^Score |review scheduled|next review/i)).toBeNull()
      expect(screen.queryByText('Automatic translation')).toBeNull()
      expect(screen.queryByRole('button', {
        name: /learnt|unlearned|learn again|already know|edit|delete|practice|reset progress|add term|analyze|import|duplicates/i,
      })).toBeNull()
    }

    await expectReaderPage(publishedTerms.slice(0, 10))
    expect(screen.getByText('Observed occurrences: 6')).toBeTruthy()
    expect(screen.getAllByText('Frequency unknown')).toHaveLength(9)

    await actions.click(screen.getByRole('button', { name: 'Next' }))
    await expectReaderPage(publishedTerms.slice(10))
    const requestedPages = vi.mocked(api.get).mock.calls
      .filter(([url]) => url === sourceTermsPath)
      .map(([, config]) => config?.params)
    expect(requestedPages).toEqual([{ page: 1 }, { page: 2 }])
  })

  it('gives a reader a neutral empty state', async () => {
    renderSources()

    expect(await screen.findByText('This source has no terms.')).toBeTruthy()
    expect(screen.queryByText(/learnt|unlearned/i)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
  })

  it.each([403, 503])('hides the reader’s cached cards when the source refresh fails with %s', async (status) => {
    terms = [{ id: 1, phrase: 'first card', meaning: null, sourceId: source.id }]
    const client = renderSources()
    await screen.findByText('first card')

    vi.mocked(api.get).mockRejectedValueOnce({ response: { status } })
    await act(() => client.invalidateQueries({ queryKey: ['source', source.id] }))

    await screen.findByRole('heading', { name: 'Could not load source' })
    expect(screen.queryByText('first card')).toBeNull()
  })

  it('keeps the learning tabs for the owner and hides progress and edit state from a reader', async () => {
    currentUser = author
    terms = [
      { id: 1, phrase: 'first card', meaning: null, sourceId: source.id, learnt: true, contentVersion: 0, nextReviewAt: '2020-01-01T12:00:00Z' },
      { id: 2, phrase: 'second card', meaning: 'second definition', sourceId: source.id, learnt: false, contentVersion: 0, nextReviewAt: '2020-01-01T12:00:00Z' },
      { id: 3, phrase: 'third card', meaning: 'third definition', sourceId: source.id, learnt: false, contentVersion: 0 },
    ]
    const client = renderSources()
    const actions = userEvent.setup()

    await screen.findByRole('button', { name: 'Unlearned (2)' })
    expect(screen.getByText('1 / 3 learnt')).toBeTruthy()
    expect(screen.getByText('1 learning')).toBeTruthy()
    expect(screen.getByText('1 not started')).toBeTruthy()
    expect(screen.getByText('2 remaining')).toBeTruthy()
    expect(screen.getByText('33%')).toBeTruthy()
    expect(screen.getByText('2 due by today')).toBeTruthy()
    expect(screen.getByText('1 without translation')).toBeTruthy()
    expect(await screen.findByText('second card')).toBeTruthy()
    expect(screen.queryByText('first card')).toBeNull()
    await actions.click(screen.getByRole('button', { name: 'Learnt (1)' }))
    expect(await screen.findByText('first card')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Learn again' })).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText('Phrase')).toBeTruthy()

    currentUser = reader
    act(() => { client.setQueryData(['user'], reader) })

    await screen.findByText('second card')
    expect(screen.getByText('first card')).toBeTruthy()
    expect(screen.queryByLabelText('Phrase')).toBeNull()
    expect(screen.queryByRole('button', { name: /learnt|learn again/i })).toBeNull()
    expect(screen.queryByText('33%')).toBeNull()
    expect(screen.queryByText('2 due by today')).toBeNull()
    expect(screen.queryByText('1 without translation')).toBeNull()
    expect(api.get).toHaveBeenLastCalledWith(sourceTermsPath, expect.objectContaining({ params: { page: 1 } }))
  })

  it('shows zero progress for an empty source owned by the viewer', async () => {
    currentUser = author
    renderSources()

    expect(await screen.findByText('0 / 0 learnt')).toBeTruthy()
    expect(screen.getByText('0 remaining')).toBeTruthy()
    expect(screen.getByText('0%')).toBeTruthy()
  })

  it('saves a new target language and resumes the same practice card with its translation and score', async () => {
    currentUser = author
    source.targetLanguage = 'uk'
    const card = { ...numberedTerms(1)[0], meaning: 'банк', learningScore: 2, learningThreshold: 3 }
    terms = [card]
    const sourceEndpoint = `/api/v1${sourcePath}`
    const practicePath = `${sourceEndpoint}/practice`
    vi.mocked(api.patch).mockImplementationOnce(async (_, data) => {
      const { targetLanguage } = (data as { source: { targetLanguage: string } }).source
      return saveSourceSettings({ targetLanguage })
    })
    vi.mocked(api.post).mockImplementation(async (url, data) => {
      if (url === practicePath) {
        const { previousSnapshot, answeredSnapshot } = data as { previousSnapshot?: string; answeredSnapshot?: string }
        const snapshot = previousSnapshot ? 'resumed-practice' : 'opened-practice'
        const answered = Boolean(answeredSnapshot)
        return { data: {
          card: answered ? null : card,
          snapshot: answered ? null : snapshot,
          learningEpoch: 4,
          answeredSnapshotCurrent: answered,
          answeredCardLearnt: answered,
          progress: { unlearntCount: answered ? 0 : 1 },
        } }
      }
      if (url === recallPath(card.id)) return { data: { card: { ...card, learningScore: 3 }, newlyLearnt: true } }
      throw new Error(`Unexpected request to ${url}`)
    })
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Practice' }))
    expect(await screen.findByText('Score 2 / 3')).toBeTruthy()
    await actions.click(screen.getByRole('link', { name: 'Back to source' }))
    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    const language = screen.getByRole<HTMLInputElement>('textbox', { name: 'Target language' })
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Title' }))
    await actions.tab()
    expect(document.activeElement).toBe(language)
    expect(language.value).toBe('uk')
    await actions.clear(language)
    await actions.type(language, 'pl')
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.patch).toHaveBeenCalledWith(sourceEndpoint, { source: { targetLanguage: 'pl' } })

    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Target language' }).value).toBe('pl'))
    await actions.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('0 / 1 learnt')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Practice' }))
    expect(await screen.findByRole('heading', { name: card.phrase })).toBeTruthy()
    expect(api.post).toHaveBeenCalledWith(practicePath, {
      previousSnapshot: 'opened-practice', answeredSnapshot: undefined,
    }, expect.any(Object))
    expect(screen.getByText('Score 2 / 3')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Reveal definition' }))
    expect(screen.getByText('банк').closest('[hidden]')).toBeNull()
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    expect(api.post).toHaveBeenCalledWith(recallPath(card.id), { answer: 'remember', snapshot: 'resumed-practice' })
    expect(await screen.findByText('1 answered')).toBeTruthy()
  })

  it('supports editing a source title while the target language is unset', async () => {
    currentUser = author
    vi.mocked(api.patch).mockImplementationOnce(async (_, data) => saveSourceSettings((data as { source: Partial<Source> }).source))
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Target language' }).value).toBe('')
    const title = screen.getByRole('textbox', { name: 'Title' })
    await actions.clear(title)
    await actions.type(title, 'Renamed source')
    await actions.click(screen.getByRole('button', { name: 'Save' }))

    expect(api.patch).toHaveBeenCalledWith(`/api/v1${sourcePath}`, {
      source: { title: 'Renamed source' },
    })
  })

  it('saves the source push setting and reopens it even after an older detail response', async () => {
    currentUser = author
    source.pushEnabled = false
    const endpoint = `/api/v1${sourcePath}`
    const respond = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url !== endpoint || source.settingsRevision !== 1) return respond(url, config)

      const { data } = await respond(url, config) as { data: SourceDetails }
      return { data: { ...data, pushEnabled: false, settingsRevision: 0 } }
    })
    vi.mocked(api.patch).mockImplementation(async (_, data) => saveSourceSettings((data as { source: Partial<Source> }).source))
    renderSources()
    const actions = userEvent.setup()
    const name = 'Push reminders for this source'

    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    const initial = screen.getByRole<HTMLInputElement>('checkbox', { name })
    expect(initial.checked).toBe(false)
    await actions.click(initial)
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.patch).toHaveBeenNthCalledWith(1, endpoint, { source: { pushEnabled: true } })

    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    const saved = screen.getByRole<HTMLInputElement>('checkbox', { name })
    expect(saved.checked).toBe(true)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Public source' }).checked).toBe(true)
    await actions.click(saved)
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.patch).toHaveBeenNthCalledWith(2, endpoint, { source: { pushEnabled: false } })
  })

  it('preserves a concurrent rename and change to private when saving only the language', async () => {
    currentUser = author
    source.targetLanguage = 'uk'
    const originalTitle = source.title
    vi.mocked(api.patch).mockImplementationOnce(async (_, data) => saveSourceSettings((data as { source: Partial<Source> }).source))
    const client = renderSources()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))

    saveSourceSettings({ title: 'Private dictionary', isPublic: false })
    await act(() => client.invalidateQueries({ queryKey: ['source', source.id] }))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe(originalTitle)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Public source' }).checked).toBe(true)

    const language = screen.getByRole('textbox', { name: 'Target language' })
    await actions.clear(language)
    await actions.type(language, 'pl')
    await actions.click(screen.getByRole('button', { name: 'Save' }))

    expect(api.patch).toHaveBeenCalledWith(`/api/v1${sourcePath}`, { source: { targetLanguage: 'pl' } })
    expect(await screen.findByRole('heading', { name: 'Private dictionary' })).toBeTruthy()
    expect(screen.getByText('Private')).toBeTruthy()
    expect(source).toMatchObject({ title: 'Private dictionary', isPublic: false, targetLanguage: 'pl' })
  })

  it('refreshes Public Sources after a visibility save and refreshes My Sources on return', async () => {
    currentUser = author
    const title = source.title
    const stillPublic = { ...otherSource, isPublic: true }
    const ownerEndpoint = '/api/v1/sources'
    const pendingSave = deferredRead()
    const preWriteRead = deferredRead()
    const publicReads: Array<{ aborted: boolean } | undefined> = []
    const respond = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url !== publicSourcesPath) return respond(url, config)

      const data = source.isPublic ? [source, stillPublic] : [stillPublic]
      publicReads.push(config?.signal)
      if (publicReads.length === 1) await preWriteRead.promise
      return { data: { data } }
    })
    vi.mocked(api.patch).mockImplementationOnce(async (_, data) => {
      await pendingSave.promise
      return saveSourceSettings((data as { source: Partial<Source> }).source)
    })
    const client = renderSources('/sources/my')
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Open' }))
    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    await actions.click(screen.getByRole('checkbox', { name: 'Public source' }))
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.patch).toHaveBeenCalledWith(`/api/v1${sourcePath}`, { source: { isPublic: false } })

    await actions.click(screen.getByRole('link', { name: 'Open Public Sources' }))
    expect(await screen.findByText('Loading sources…')).toBeTruthy()
    await waitFor(() => expect(publicReads).toHaveLength(1))

    await act(async () => { pendingSave.release() })
    await waitFor(() => expect(client.isMutating()).toBe(0))
    await act(async () => { preWriteRead.release() })
    expect(await screen.findByRole('link', { name: stillPublic.title })).toBeTruthy()
    expect(screen.queryByRole('link', { name: title })).toBeNull()
    expect(publicReads).toHaveLength(2)
    expect(publicReads[0]?.aborted).toBe(true)

    const ownerReads = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === ownerEndpoint).length
    expect(ownerReads()).toBe(1)
    await actions.click(screen.getByRole('link', { name: 'Open My Sources' }))
    expect(await screen.findByText('Private')).toBeTruthy()
    expect(screen.getByText(title)).toBeTruthy()
    expect(ownerReads()).toBe(2)
  })

  it.each(['cached', 'uncached'])('uses a My Sources save when the %s detail read returns older settings', async (cache) => {
    currentUser = author
    source.targetLanguage = 'uk'
    terms = [{ ...numberedTerms(1)[0], learnt: true }]
    const ownerKey = sourceKey(source.id, author.id)
    const pendingSave = deferredRead()
    const pendingRead = deferredRead()
    const respond = vi.mocked(api.get).getMockImplementation()!
    let delayRead = false
    let readStarted = false
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      const response = await respond(url, config)
      if (url === `/api/v1${sourcePath}` && delayRead) {
        readStarted = true
        await pendingRead.promise
      }
      return response
    })
    vi.mocked(api.patch).mockImplementationOnce(async (_, data) => {
      await pendingSave.promise
      saveSourceSettings({ targetLanguage: 'pl' })
      return saveSourceSettings((data as { source: Partial<Source> }).source)
    })
    const client = renderSources(cache === 'cached' ? sourcePath : '/sources/my', author)
    const actions = userEvent.setup()
    if (cache === 'cached') {
      expect(await screen.findByText('Public')).toBeTruthy()
      await actions.click(screen.getByRole('link', { name: 'Open My Sources' }))
    }

    await actions.click(await screen.findByRole('button', { name: 'Edit' }))
    await actions.click(screen.getByRole('checkbox', { name: 'Public source' }))
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.patch).toHaveBeenCalledWith(`/api/v1${sourcePath}`, { source: { title: source.title, isPublic: false } })
    delayRead = true
    await actions.click(screen.getByRole('link', { name: 'Open original source' }))
    await waitFor(() => expect(readStarted).toBe(true))

    await act(async () => { pendingSave.release() })
    await waitFor(() => expect(client.isMutating()).toBe(0))
    if (cache === 'uncached') {
      expect(client.getQueryData(ownerKey)).toBeUndefined()
      expect(screen.queryByRole('button', { name: 'Reset progress' })).toBeNull()
    }

    await act(async () => { pendingRead.release() })
    expect(await screen.findByText('Private')).toBeTruthy()
    expect(screen.getByText('1 / 1 learnt')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reset progress' })).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Edit source' }))
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Public source' }).checked).toBe(false)
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Target language' }).value).toBe('pl')
  })

  it('discards a late My Sources response after the owner signs out and signs back in', async () => {
    currentUser = author
    const pendingSave = deferredRead()
    vi.mocked(api.patch).mockImplementationOnce(async (_, data) => {
      await pendingSave.promise
      return saveSourceSettings((data as { source: Partial<Source> }).source)
    })
    const client = renderSources('/sources/my', author)
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Edit' }))
    await actions.click(screen.getByRole('checkbox', { name: 'Public source' }))
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    const save = client.getMutationCache().getAll().find(({ state }) => state.status === 'pending')
    expect(save).toBeDefined()

    act(() => {
      client.clear()
      client.setQueryData(['user'], author)
    })
    await act(async () => { pendingSave.release() })
    await waitFor(() => expect(save?.state.status).toBe('success'))

    expect(client.getQueryData(sourceSettingsKey(source.id, author.id))).toBeUndefined()
    expect(client.getQueryData(sourceKey(source.id, author.id))).toBeUndefined()
  })

  it('keeps the submitted draft in place while the settings request is pending and unlocks it on failure', async () => {
    currentUser = author
    const pendingSave = deferredRead()
    vi.mocked(api.patch).mockImplementationOnce(async () => {
      await pendingSave.promise
      throw { response: { status: 422, data: { errors: ['Invalid target language'] } } }
    })
    renderSources()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))

    const title = screen.getByRole<HTMLInputElement>('textbox', { name: 'Title' })
    const language = screen.getByRole<HTMLInputElement>('textbox', { name: 'Target language' })
    const visibility = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Public source' })
    const cancel = screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' })
    await actions.type(language, 'Polish')
    await actions.click(screen.getByRole('button', { name: 'Save' }))

    expect([title, language, visibility, cancel].every((control) => control.disabled)).toBe(true)
    await actions.click(cancel)
    expect(screen.queryByRole('button', { name: 'Edit source' })).toBeNull()

    await act(async () => { pendingSave.release() })
    await waitFor(() => expect([title, language, visibility, cancel].every((control) => !control.disabled)).toBe(true))
    expect(language.value).toBe('Polish')
    await actions.click(cancel)
    expect(screen.getByRole('button', { name: 'Edit source' })).toBeTruthy()
  })

  it('reopens with the confirmed settings while a refresh is pending and keeps them after a refresh failure', async () => {
    currentUser = author
    source.targetLanguage = 'uk'
    terms = [{ ...numberedTerms(1)[0], learnt: true }]
    const endpoint = `/api/v1${sourcePath}`
    const staleRead = deferredRead()
    const refresh = deferredRead()
    const respond = vi.mocked(api.get).getMockImplementation()!
    let sourceReads = 0
    let staleSignal: { aborted: boolean } | undefined
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url !== endpoint) return respond(url, config)
      const read = ++sourceReads
      const response = await respond(url, config)
      if (read === 2) {
        staleSignal = config?.signal
        await staleRead.promise
      }
      if (read === 3) {
        await refresh.promise
        throw { response: { status: 503 } }
      }
      return response
    })
    vi.mocked(api.patch).mockImplementation(async (_, data) => {
      const { targetLanguage } = (data as { source: { targetLanguage: string } }).source
      return saveSourceSettings({ targetLanguage: targetLanguage.toLowerCase() })
    })
    const client = renderSources()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))

    const ownerKey = sourceKey(source.id, author.id)
    const otherViewerKey = sourceKey(source.id, reader.id)
    const publicDetails = { ...source, termsCount: 1 }
    act(() => {
      client.setQueryData(otherViewerKey, publicDetails)
      void client.invalidateQueries({ queryKey: ownerKey, exact: true })
    })
    await waitFor(() => expect(staleSignal).toBeDefined())
    saveSourceSettings({ title: 'Private dictionary', isPublic: false })
    const language = screen.getByRole('textbox', { name: 'Target language' })
    await actions.clear(language)
    await actions.type(language, 'PL')
    await actions.click(screen.getByRole('button', { name: 'Save' }))

    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    expect(sourceReads).toBe(2)
    expect(staleSignal?.aborted).toBe(false)
    expect(client.getQueryData(otherViewerKey)).toEqual(publicDetails)
    expect(screen.getByText('1 / 1 learnt')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reset progress' })).toBeTruthy()
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('Private dictionary')
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Public source' }).checked).toBe(false)
    const reopenedLanguage = screen.getByRole<HTMLInputElement>('textbox', { name: 'Target language' })
    expect(reopenedLanguage.value).toBe('pl')

    await act(async () => { staleRead.release() })
    await waitFor(() => expect(client.getQueryState(ownerKey)?.fetchStatus).toBe('idle'))
    expect(client.getQueryData(ownerKey)).toMatchObject({ title: 'Private dictionary', isPublic: false, targetLanguage: 'pl' })

    act(() => { void client.invalidateQueries({ queryKey: ownerKey, exact: true }) })
    await waitFor(() => expect(sourceReads).toBe(3))
    await act(async () => { refresh.release() })
    expect(await screen.findByRole('heading', { name: 'Could not load source' })).toBeTruthy()
    await actions.clear(reopenedLanguage)
    await actions.type(reopenedLanguage, 'uk')
    await actions.click(screen.getByRole('button', { name: 'Save' }))

    expect(api.patch).toHaveBeenNthCalledWith(2, endpoint, { source: { targetLanguage: 'uk' } })
    expect(await screen.findByRole('heading', { name: 'Private dictionary' })).toBeTruthy()
    expect(screen.getByText('Private')).toBeTruthy()
  })

  it('keeps the newer settings when PATCH responses arrive in reverse order and the refresh fails', async () => {
    currentUser = author
    source.targetLanguage = 'uk'
    const endpoint = `/api/v1${sourcePath}`
    const olderSave = deferredRead()
    const newerRefresh = deferredRead()
    const respond = vi.mocked(api.get).getMockImplementation()!
    let failRefresh = false
    let refreshSignal: { aborted: boolean } | undefined
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === endpoint && failRefresh) {
        refreshSignal = config?.signal
        await newerRefresh.promise
        throw { response: { status: 503 } }
      }
      return respond(url, config)
    })
    vi.mocked(api.patch)
      .mockImplementationOnce(async (_, data) => {
        const response = saveSourceSettings((data as { source: Partial<Source> }).source)
        await olderSave.promise
        return response
      })
      .mockImplementationOnce(async (_, data) => {
        failRefresh = true
        return saveSourceSettings((data as { source: Partial<Source> }).source)
      })
    const client = renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    const initialLanguage = screen.getByRole('textbox', { name: 'Target language' })
    await actions.clear(initialLanguage)
    await actions.type(initialLanguage, 'es')
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.patch).toHaveBeenCalledTimes(1)

    await actions.click(screen.getByRole('link', { name: 'Open another source' }))
    await screen.findByRole('heading', { name: otherSource.title })
    await actions.click(screen.getByRole('link', { name: 'Open original source' }))
    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    const title = screen.getByRole('textbox', { name: 'Title' })
    const language = screen.getByRole('textbox', { name: 'Target language' })
    await actions.clear(title)
    await actions.type(title, 'Private dictionary')
    await actions.clear(language)
    await actions.type(language, 'pl')
    await actions.click(screen.getByRole('checkbox', { name: 'Public source' }))
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.patch).toHaveBeenNthCalledWith(2, endpoint, {
      source: { title: 'Private dictionary', isPublic: false, targetLanguage: 'pl' },
    })
    await waitFor(() => expect(refreshSignal).toBeDefined())

    await act(async () => { olderSave.release() })
    await waitFor(() => expect(client.isMutating()).toBe(0))
    expect(refreshSignal?.aborted).toBe(false)
    await act(async () => { newerRefresh.release() })
    expect(await screen.findByRole('heading', { name: 'Could not load source' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Private dictionary' })).toBeTruthy()
    expect(screen.getByText('Private')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Edit source' }))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Target language' }).value).toBe('pl')
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Public source' }).checked).toBe(false)
  })

  it('ignores an older successful PATCH after a newer owner read', async () => {
    currentUser = author
    const pendingSave = deferredRead()
    vi.mocked(api.patch).mockImplementationOnce(async (_, data) => {
      const response = saveSourceSettings((data as { source: Partial<Source> }).source)
      await pendingSave.promise
      return response
    })
    const client = renderSources()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))
    await actions.type(screen.getByRole('textbox', { name: 'Target language' }), 'es')
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.patch).toHaveBeenCalledTimes(1)

    saveSourceSettings({ title: 'Private dictionary', isPublic: false, targetLanguage: 'pl' })
    const ownerKey = sourceKey(source.id, author.id)
    await act(() => client.refetchQueries({ queryKey: ownerKey, exact: true }))
    const readsBefore = vi.mocked(api.get).mock.calls.length

    await act(async () => { pendingSave.release() })
    expect(await screen.findByRole('heading', { name: 'Private dictionary' })).toBeTruthy()
    expect(screen.getByText('Private')).toBeTruthy()
    expect(api.get).toHaveBeenCalledTimes(readsBefore)
    await actions.click(screen.getByRole('button', { name: 'Edit source' }))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Target language' }).value).toBe('pl')
  })

  it('closes the source editor without a request when values return to their original settings', async () => {
    currentUser = author
    source.targetLanguage = 'pt-BR'
    renderSources()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Edit source' }))

    const visibility = screen.getByRole('checkbox', { name: 'Public source' })
    await actions.click(visibility)
    await actions.click(visibility)
    const language = screen.getByRole('textbox', { name: 'Target language' })
    await actions.clear(language)
    await actions.type(language, 'PT-br')
    await actions.click(screen.getByRole('button', { name: 'Save' }))

    expect(screen.getByRole('button', { name: 'Edit source' })).toBeTruthy()
    expect(api.patch).not.toHaveBeenCalled()
  })

  it.each([
    { total: 200, learnt: 199, percent: 99 },
    { total: 100, learnt: 29, percent: 29 },
  ])('shows $percent% for $learnt of $total learnt cards', async ({ total, learnt, percent }) => {
    currentUser = author
    terms = numberedTerms(total).map((term, index) => ({ ...term, learnt: index < learnt }))
    renderSources()

    expect(await screen.findByText(`${learnt} / ${total} learnt`)).toBeTruthy()
    expect(screen.getByText(`${total - learnt} remaining`)).toBeTruthy()
    expect(screen.getByText(`${percent}%`)).toBeTruthy()
  })

  it('lets a source owner add an untranslated phrase, correct its definition, recall it, and delete it', async () => {
    currentUser = author
    const phrase = 'Run out of time'
    const firstDefinition = 'мати мало часу'
    const correctedDefinition = 'не мати більше часу'
    const termId = 42
    const termsEndpoint = '/api/v1/terms'
    const termEndpoint = `${termsEndpoint}/${termId}`
    const keeper = {
      id: 41, phrase: 'Take a break', meaning: 'зробити перерву', sourceId: source.id,
      contentVersion: 1, learnt: true, learningScore: 3, learningThreshold: 3,
    }
    terms = [keeper]
    vi.mocked(api.post).mockImplementation(async (url, data) => {
      if (url === termsEndpoint) {
        const { term } = data as { term: Pick<SourceTerm, 'phrase' | 'meaning' | 'sourceId'> }
        const card = { ...term, id: termId, contentVersion: 0, learnt: false, learningScore: 0, learningThreshold: 3 }
        terms = [...terms, card]
        return { data: [card] }
      }
      if (url === recallPath(termId)) {
        const currentCard = terms.find((term) => term.id === termId)
        if (!currentCard) throw new Error('Card not found')
        const card = { ...currentCard, learningScore: 1, nextReviewAt: new Date(Date.now() + 5 * 60_000).toISOString() }
        terms = terms.map((term) => term.id === termId ? card : term)
        return { data: { card, newlyLearnt: false } }
      }
      throw new Error(`Unexpected POST to ${url}`)
    })
    vi.mocked(api.patch).mockImplementation(async (url, data) => {
      if (url !== termEndpoint) throw new Error(`Unexpected PATCH to ${url}`)
      const { term, expectedContentVersion } = data as { term: Pick<SourceTerm, 'phrase' | 'meaning'>; expectedContentVersion: number }
      const currentCard = terms.find((term) => term.id === termId)
      if (!currentCard || currentCard.contentVersion !== expectedContentVersion) throw new Error('Unexpected card version')
      const card = { ...currentCard, ...term, contentVersion: currentCard.contentVersion + 1 }
      terms = terms.map((term) => term.id === termId ? card : term)
      return { data: card }
    })
    vi.mocked(api.delete).mockImplementation(async (url) => {
      if (url !== termEndpoint) throw new Error(`Unexpected DELETE to ${url}`)
      terms = terms.filter((term) => term.id !== termId)
      return { data: null }
    })
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    vi.stubGlobal('confirm', confirm)
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Learnt (1)' }))
    expect(await screen.findByText(keeper.meaning)).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Unlearned (0)' }))
    await actions.click(await screen.findByRole('button', { name: 'Add Term Manually' }))
    await actions.type(screen.getByLabelText('Phrase'), phrase)
    await actions.click(screen.getByRole('button', { name: 'Add term' }))
    await screen.findByText(phrase)
    expect(screen.getByText('2 terms')).toBeTruthy()
    expect(screen.getByText('1 without translation')).toBeTruthy()
    expect(api.post).toHaveBeenCalledExactlyOnceWith(termsEndpoint, { term: { phrase, meaning: null, sourceId: source.id } })
    await actions.click(screen.getByRole('button', { name: 'Add Term Manually' }))

    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText<HTMLInputElement>('Phrase').value).toBe(phrase)
    const blankDefinition = screen.getByLabelText<HTMLInputElement>('Definition')
    expect(blankDefinition.value).toBe('')
    await actions.type(blankDefinition, firstDefinition)
    await actions.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByText(firstDefinition)
    expect(api.patch).toHaveBeenCalledExactlyOnceWith(termEndpoint, { term: { phrase, meaning: firstDefinition }, expectedContentVersion: 0 })

    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    const definition = screen.getByLabelText<HTMLInputElement>('Definition')
    expect(definition.value).toBe(firstDefinition)
    await actions.clear(definition)
    await actions.type(definition, correctedDefinition)
    await actions.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByText(correctedDefinition)
    expect(screen.queryByText(firstDefinition)).toBeNull()
    expect(api.patch).toHaveBeenNthCalledWith(2, termEndpoint, { term: { phrase, meaning: correctedDefinition }, expectedContentVersion: 1 })
    expect(screen.getByText('Score 0 / 3')).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(1)

    const alreadyKnow = screen.getByRole<HTMLButtonElement>('button', { name: 'Already know' })
    await waitFor(() => expect(alreadyKnow.disabled).toBe(false))
    await actions.click(alreadyKnow)
    expect(await screen.findByText('Score 1 / 3')).toBeTruthy()
    expect(api.post).toHaveBeenNthCalledWith(2, recallPath(termId), { answer: 'remember', snapshot: `snapshot-${termId}-2`, actionId: expect.any(String) })
    expect(api.post).toHaveBeenCalledTimes(2)

    await actions.click(screen.getByRole('button', { name: 'Delete' }))
    expect(confirm).toHaveBeenCalledWith('Delete this term?')
    expect(api.delete).not.toHaveBeenCalled()
    expect(screen.getByText(phrase)).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('No unlearned terms.')).toBeTruthy()
    expect(screen.queryByText(phrase)).toBeNull()
    expect(screen.getByRole('button', { name: 'Unlearned (0)' })).toBeTruthy()
    expect(screen.getByText('1 terms')).toBeTruthy()
    expect(api.delete).toHaveBeenCalledExactlyOnceWith(termEndpoint)

    await actions.click(screen.getByRole('button', { name: 'Learnt (1)' }))
    expect(await screen.findByText(keeper.phrase)).toBeTruthy()
    expect(screen.getByText(keeper.meaning)).toBeTruthy()
    expect(screen.getByText('Score 3 / 3')).toBeTruthy()
    await actions.click(screen.getByRole('link', { name: 'Open another source' }))
    expect(await screen.findByText('another card')).toBeTruthy()
  })

  it('edits matching phrases independently in two dictionaries without offering to move either card', async () => {
    currentUser = author
    source.targetLanguage = 'uk'
    const polishSource = { ...otherSource, title: 'Polish dictionary', targetLanguage: 'pl' }
    const originalCard = { ...numberedTerms(1)[0], phrase: 'bank', meaning: 'берег', automaticTranslation: true }
    const originalPolishCard = { ...originalCard, id: 999, sourceId: polishSource.id, meaning: 'brzeg', contentVersion: 4,
      automaticTranslation: false }
    const editedCard = { ...originalCard, phrase: 'river bank', meaning: 'берег річки', contentVersion: 2,
      automaticTranslation: false }
    const editedPolishCard = { ...originalPolishCard, phrase: 'river bank', meaning: 'brzeg rzeki', contentVersion: 5 }
    let polishCard = originalPolishCard
    terms = [originalCard]

    const respond = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === `/api/v1${otherSourcePath}`) {
        return { data: { ...polishSource, termsCount: 1, learntCount: 0, unlearntCount: 1 } }
      }
      if (url === `/api/v1${otherSourcePath}/terms`) {
        return { data: { data: [polishCard], meta: { currentPage: 1, totalPages: 1 } } }
      }
      return respond(url, config)
    })
    vi.mocked(api.patch)
      .mockImplementationOnce(async () => {
        terms = [editedCard]
        return { data: editedCard }
      })
      .mockImplementationOnce(async () => {
        polishCard = editedPolishCard
        return { data: editedPolishCard }
      })

    const actions = userEvent.setup()
    const editCard = async (original: typeof originalCard, edited: typeof editedCard) => {
      await screen.findByText(original.meaning)
      expect(Boolean(screen.queryByText('Automatic translation'))).toBe(original.automaticTranslation)
      await actions.click(screen.getByRole('button', { name: 'Edit' }))
      const phrase = screen.getByLabelText<HTMLInputElement>('Phrase')
      const definition = screen.getByLabelText<HTMLInputElement>('Definition')
      expect(phrase.value).toBe(original.phrase)
      expect(definition.value).toBe(original.meaning)
      expect(screen.queryByRole('combobox', { name: 'Source' })).toBeNull()

      await actions.clear(phrase)
      await actions.type(phrase, edited.phrase)
      await actions.clear(definition)
      await actions.type(definition, edited.meaning)
      await actions.click(screen.getByRole('button', { name: 'Save changes' }))
      await screen.findByText(edited.meaning)
      expect(screen.queryByText('Automatic translation')).toBeNull()
    }

    renderSources()
    await editCard(originalCard, editedCard)
    expect(api.patch).toHaveBeenCalledExactlyOnceWith(`/api/v1/terms/${originalCard.id}`, {
      term: { phrase: editedCard.phrase, meaning: editedCard.meaning }, expectedContentVersion: originalCard.contentVersion,
    })

    await actions.click(screen.getByRole('link', { name: 'Open another source' }))
    await screen.findByRole('heading', { name: polishSource.title })
    await editCard(originalPolishCard, editedPolishCard)
    expect(api.patch).toHaveBeenNthCalledWith(2, `/api/v1/terms/${originalPolishCard.id}`, {
      term: { phrase: editedPolishCard.phrase, meaning: editedPolishCard.meaning },
      expectedContentVersion: originalPolishCard.contentVersion,
    })

    await actions.click(screen.getByRole('link', { name: 'Open original source' }))
    await screen.findByText(editedCard.meaning)
    expect(screen.queryByText(editedPolishCard.meaning)).toBeNull()
    expect(api.patch).toHaveBeenCalledTimes(2)
  })

  it('keeps an untranslated card available for three separate Already know actions', async () => {
    currentUser = author
    terms = [{ ...numberedTerms(1)[0], meaning: null, learningScore: 0, learningThreshold: 3 }]
    vi.mocked(api.post).mockImplementation(async () => {
      const term = terms[0]
      const learningScore = (term.learningScore ?? 0) + 1
      terms = [{ ...term, learningScore, learnt: learningScore === 3 }]
      return { data: { card: terms[0] } }
    })
    renderSources()
    const actions = userEvent.setup()
    const alreadyKnow = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Already know' })

    for (const score of [0, 1, 2]) {
      await screen.findByText(`Score ${score} / 3`)
      expect(screen.getByRole('button', { name: 'Learnt (0)' })).toBeTruthy()
      await waitFor(() => expect(alreadyKnow().disabled).toBe(false))
      await actions.click(alreadyKnow())
    }

    await screen.findByText('No unlearned terms.')
    expect(await screen.findByText('1 / 1 learnt')).toBeTruthy()
    expect(screen.getByText('0 remaining')).toBeTruthy()
    expect(screen.getByText('100%')).toBeTruthy()
    expect(screen.getByText('1 without translation')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Already know' })).toBeNull()
    await actions.click(await screen.findByRole('button', { name: 'Learnt (1)' }))
    expect(await screen.findByText('Score 3 / 3')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Learn again' })).toBeTruthy()

    const requests = vi.mocked(api.post).mock.calls
    expect(requests).toHaveLength(3)
    const actionIds = requests.map(([path, data]) => {
      expect(path).toBe(recallPath(1))
      expect(data).toEqual({ answer: 'remember', snapshot: 'snapshot-1-1', actionId: expect.any(String) })
      return (data as { actionId: string }).actionId
    })
    expect(new Set(actionIds).size).toBe(3)
  })

  it('refreshes both counts and returns to a valid page after moving or deleting its last card', async () => {
    currentUser = author
    terms = numberedTerms(11)
    vi.mocked(api.post).mockImplementation(async (_, data) => {
      const term = terms.at(-1)!
      term.learnt = (data as { answer: string }).answer === 'remember'
      return { data: { card: term } }
    })
    vi.mocked(api.delete).mockImplementation(async () => {
      terms.pop()
      return { data: null }
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Next' }))
    await screen.findByText('word 11')
    await actions.click(screen.getByRole('button', { name: 'Already know' }))
    await screen.findByText('word 1')
    expect(api.post).toHaveBeenLastCalledWith(recallPath(11), { answer: 'remember', snapshot: 'snapshot-11-11', actionId: expect.any(String) })
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Unlearned (10)' })).toBeTruthy()

    await actions.click(screen.getByRole('button', { name: 'Learnt (1)' }))
    await screen.findByText('word 11')
    await actions.click(screen.getByRole('button', { name: 'Learn again' }))
    await screen.findByText('No learnt terms yet.')
    expect(api.post).toHaveBeenLastCalledWith(recallPath(11), { answer: 'learn_again', snapshot: 'snapshot-11-11', actionId: expect.any(String) })

    await actions.click(screen.getByRole('button', { name: 'Unlearned (11)' }))
    await screen.findByText('word 1')
    await actions.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('word 11')
    await actions.click(screen.getByRole('button', { name: 'Delete' }))
    await screen.findByText('word 1')
    expect(screen.getByText('10 terms')).toBeTruthy()
    expect(api.delete).toHaveBeenCalledWith('/api/v1/terms/11')
    confirm.mockRestore()
  })

  it('keeps practice tied to the selected source and continues after learning its last card', async () => {
    currentUser = author
    const originalCard = { ...numberedTerms(1)[0], learningScore: 2, learningThreshold: 3 }
    const learntCard = { ...originalCard, learningScore: 3, learnt: true }
    const otherCard = { ...originalCard, id: 999, phrase: 'another card', sourceId: otherSource.id, learningScore: 1 }
    const forgottenCard = { ...otherCard, learningScore: 0 }
    const originalPracticePath = `/api/v1${sourcePath}/practice`
    const otherPracticePath = `/api/v1${otherSourcePath}/practice`
    const otherRecallPath = `/api/v1${otherSourcePath}/terms/${otherCard.id}/recall`
    terms = [originalCard]

    const respond = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation(async (url, config) => url === '/api/v1/sources'
      ? { data: { data: [{ ...source, termsCount: 1 }, { ...otherSource, termsCount: 1 }] } }
      : respond(url, config))

    const presentation = (card: typeof originalCard, snapshot: string, answered = false) => ({ data: {
      card, snapshot, learningEpoch: 0, answeredSnapshotCurrent: answered,
      answeredCardLearnt: answered && card.learnt, progress: { unlearntCount: card.learnt ? 0 : 1 },
    } })
    vi.mocked(api.post)
      .mockResolvedValueOnce(presentation(originalCard, 'original-start'))
      .mockImplementationOnce(async () => {
        terms = [learntCard]
        return { data: { card: learntCard, newlyLearnt: true } }
      })
      .mockResolvedValueOnce(presentation(learntCard, 'original-repeat', true))
      .mockResolvedValueOnce(presentation(otherCard, 'other-start'))
      .mockResolvedValueOnce({ data: { card: forgottenCard, newlyLearnt: false } })
      .mockResolvedValueOnce(presentation(forgottenCard, 'other-repeat', true))
      .mockResolvedValueOnce(presentation(learntCard, 'original-resumed'))
      .mockResolvedValueOnce({ data: { card: learntCard, newlyLearnt: false } })
      .mockResolvedValueOnce(presentation(learntCard, 'original-next', true))

    renderSources('/sources/my')
    const actions = userEvent.setup()
    const choosePractice = async (sourceIndex: number, title: string) => {
      const openButtons = await screen.findAllByRole('button', { name: 'Open' })
      await actions.click(openButtons[sourceIndex])
      await screen.findByRole('heading', { name: title })
      await actions.click(screen.getByRole('button', { name: 'Practice' }))
    }

    await choosePractice(0, source.title)
    await screen.findByRole('heading', { name: originalCard.phrase })
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    expect(await screen.findByText('0 left in source')).toBeTruthy()
    expect(screen.getByText('1 learnt this session')).toBeTruthy()
    await actions.click(screen.getByRole('link', { name: 'Back to source' }))
    await screen.findByRole('heading', { name: source.title })

    await actions.click(screen.getByRole('link', { name: 'Open My Sources' }))
    await choosePractice(1, otherSource.title)
    await screen.findByRole('heading', { name: otherCard.phrase })
    expect(screen.queryByRole('heading', { name: originalCard.phrase })).toBeNull()
    expect(screen.getByText('0 answered')).toBeTruthy()
    expect(screen.getByText('0 learnt this session')).toBeTruthy()
    expect(screen.getByText('1 left in source')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Forgot' }))
    await screen.findByText('1 answered')
    await actions.click(screen.getByRole('button', { name: 'Stop practice' }))
    await screen.findByRole('heading', { name: 'Practice paused' })
    await actions.click(screen.getByRole('link', { name: 'Back to source' }))
    await screen.findByRole('heading', { name: otherSource.title })

    await actions.click(screen.getByRole('link', { name: 'Open My Sources' }))
    await choosePractice(0, source.title)
    await screen.findByRole('heading', { name: originalCard.phrase })
    expect(screen.queryByRole('heading', { name: otherCard.phrase })).toBeNull()
    expect(screen.getByText('1 answered')).toBeTruthy()
    expect(screen.getByText('1 learnt this session')).toBeTruthy()
    expect(screen.getByText('0 left in source')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Remember' }))
    expect(await screen.findByText('2 answered')).toBeTruthy()
    expect(screen.getByText('1 learnt this session')).toBeTruthy()
    expect(screen.getByText('0 left in source')).toBeTruthy()

    await actions.click(screen.getByRole('button', { name: 'Stop practice' }))
    await screen.findByRole('heading', { name: 'Practice paused' })
    expect(screen.queryByRole('button', { name: 'Remember' })).toBeNull()
    expect(vi.mocked(api.post).mock.calls.map(([url, data]) => [url, data])).toEqual([
      [originalPracticePath, { previousSnapshot: undefined, answeredSnapshot: undefined }],
      [recallPath(originalCard.id), { snapshot: 'original-start', answer: 'remember' }],
      [originalPracticePath, { previousSnapshot: undefined, answeredSnapshot: 'original-start' }],
      [otherPracticePath, { previousSnapshot: undefined, answeredSnapshot: undefined }],
      [otherRecallPath, { snapshot: 'other-start', answer: 'forgot' }],
      [otherPracticePath, { previousSnapshot: undefined, answeredSnapshot: 'other-start' }],
      [originalPracticePath, { previousSnapshot: 'original-repeat', answeredSnapshot: undefined }],
      [recallPath(originalCard.id), { snapshot: 'original-resumed', answer: 'remember' }],
      [originalPracticePath, { previousSnapshot: undefined, answeredSnapshot: 'original-resumed' }],
    ])
  })

  it('refreshes both affected sources when a practice answer is confirmed after navigation', async () => {
    currentUser = author
    const card = { ...numberedTerms(1)[0], learningScore: 2, learningThreshold: 3 }
    terms = [card]
    const saved = deferredRead()
    const respond = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation((url, config) => {
      if (url === `/api/v1${otherSourcePath}` && terms[0].learnt) {
        return Promise.resolve({ data: { ...otherSource, termsCount: 1, learntCount: 1, unlearntCount: 0 } })
      }
      return respond(url, config)
    })
    vi.mocked(api.post).mockImplementation(async (url) => {
      if (url === `/api/v1${sourcePath}/practice`) {
        return { data: { card, snapshot: 'practice-snapshot', learningEpoch: 0, progress: { unlearntCount: 1 } } }
      }
      if (url === recallPath(card.id)) {
        await saved.promise
        terms = [{ ...card, learningScore: 3, learnt: true }]
        return { data: { card: terms[0], newlyLearnt: true } }
      }
      throw new Error(`Unexpected request to ${url}`)
    })
    const client = renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Practice' }))
    await actions.click(await screen.findByRole('button', { name: 'Remember' }))
    expect(api.post).toHaveBeenLastCalledWith(recallPath(card.id), { answer: 'remember', snapshot: 'practice-snapshot' })
    await actions.click(screen.getByRole('link', { name: 'Open another source' }))
    expect(await screen.findByRole('heading', { name: otherSource.title })).toBeTruthy()
    expect(await screen.findByText('0 / 1 learnt')).toBeTruthy()

    await act(async () => { saved.release() })
    expect(await screen.findByText('1 / 1 learnt')).toBeTruthy()
    expect(screen.getByText('0 remaining')).toBeTruthy()
    expect(screen.getByText('100%')).toBeTruthy()
    expect(client.getQueryState(['source', source.id, author.id])?.isInvalidated).toBe(true)
  })

  it('reloads after a stale learning action without repeating it automatically', async () => {
    currentUser = author
    terms = numberedTerms(1)
    renderSources()
    const actions = userEvent.setup()
    await screen.findByText('word 1')
    terms = [{ ...terms[0], meaning: 'new definition', contentVersion: 3 }]
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409 } })
    vi.mocked(api.post).mockResolvedValueOnce({ data: { card: terms[0] } })
    const reads = vi.mocked(api.get).mock.calls.length

    await actions.click(screen.getByRole('button', { name: 'Already know' }))
    await screen.findByText('Learning progress changed')
    expect(screen.getByText('definition 1')).toBeTruthy()
    expect(api.get).toHaveBeenCalledTimes(reads)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Already know' }).disabled).toBe(true)
    expect(api.post).toHaveBeenLastCalledWith(recallPath(1), { answer: 'remember', snapshot: 'snapshot-1-1', actionId: expect.any(String) })

    await actions.click(screen.getByRole('button', { name: 'Reload terms' }))
    await screen.findByText('new definition')
    expect(api.post).toHaveBeenCalledTimes(1)
    await actions.click(screen.getByRole('button', { name: 'Already know' }))
    expect(api.post).toHaveBeenLastCalledWith(recallPath(1), { answer: 'remember', snapshot: 'snapshot-1-3', actionId: expect.any(String) })
  })

  it.each([401, 403, 404].flatMap((status) => [
    { status, action: 'Already know', learnt: false, answer: 'remember' },
    { status, action: 'Learn again', learnt: true, answer: 'learn_again' },
  ]))('keeps the visible card and counts after $action returns $status', async ({ status, action, learnt, answer }) => {
    currentUser = author
    terms = numberedTerms(3).map((term) => ({ ...term, learnt: term.id === 1 ? learnt : !learnt }))
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status } })
    renderSources()
    const actions = userEvent.setup()
    if (learnt) await actions.click(await screen.findByRole('button', { name: 'Learnt (1)' }))

    const update = await screen.findByRole<HTMLButtonElement>('button', { name: action })
    const reads = vi.mocked(api.get).mock.calls.length
    await actions.click(update)

    expect(await screen.findByText('Learning progress changed')).toBeTruthy()
    expect(screen.getByText('word 1')).toBeTruthy()
    expect(screen.getByText('definition 1')).toBeTruthy()
    expect(screen.getByRole('button', { name: `Learnt (${learnt ? 1 : 2})` })).toBeTruthy()
    expect(update.disabled).toBe(true)
    expect(api.post).toHaveBeenCalledWith(recallPath(1), { answer, snapshot: 'snapshot-1-1', actionId: expect.any(String) })
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.get).toHaveBeenCalledTimes(reads)
  })

  it('keeps the card visible and retries the same action after a lost response', async () => {
    currentUser = author
    terms = numberedTerms(1)
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 503 } })
    vi.mocked(api.post).mockResolvedValue({ data: { card: { ...terms[0], learningScore: 1, learningThreshold: 3 } } })
    renderSources()
    const actions = userEvent.setup()

    const alreadyKnow = await screen.findByRole<HTMLButtonElement>('button', { name: 'Already know' })
    await actions.click(alreadyKnow)
    const retry = await screen.findByRole('button', { name: 'Retry update' })
    expect(alreadyKnow.disabled).toBe(true)
    expect(screen.getByText('definition 1')).toBeTruthy()
    await actions.click(retry)
    await waitFor(() => expect(alreadyKnow.disabled).toBe(false))
    expect(vi.mocked(api.post).mock.calls[1]).toEqual(vi.mocked(api.post).mock.calls[0])

    await actions.click(alreadyKnow)
    expect(vi.mocked(api.post).mock.calls[2][1]).not.toEqual(vi.mocked(api.post).mock.calls[0][1])
  })

  it('refreshes the current dictionary after receiving a historical receipt', async () => {
    currentUser = author
    terms = [{ ...numberedTerms(1)[0], learningScore: 2, learningThreshold: 3 }]
    vi.mocked(api.post).mockRejectedValueOnce(new Error('The response was lost'))
    const feedback = vi.spyOn(toast, 'success')
    renderSources()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Already know' }))
    const retry = await screen.findByRole('button', { name: 'Retry update' })

    vi.mocked(api.post).mockResolvedValueOnce({ data: { card: { ...terms[0], learnt: true, learningScore: 3 } } })
    terms = [{ ...terms[0], learningScore: 0 }]
    await actions.click(retry)

    expect(await screen.findByText('Score 0 / 3')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Unlearned (1)' })).toBeTruthy()
    expect(feedback).toHaveBeenCalledWith('Progress update confirmed')
    expect(feedback).not.toHaveBeenCalledWith('Marked as learnt')
    feedback.mockRestore()
  })

  it('requires fresh source details and the active page after reconnecting, even when the active tab changes', async () => {
    currentUser = author
    terms = numberedTerms(2)
    terms[0] = { ...terms[0], learnt: true, learningScore: 3, learningThreshold: 3 }
    const actions = userEvent.setup()
    const respond = vi.mocked(api.get).getMockImplementation()!
    const late = deferredRead()
    const details = deferredRead()
    const learnt = deferredRead()
    const unlearned = deferredRead()
    const refreshed = { details: false, learnt: false, unlearned: false }
    let phase = 'initial'
    let staleSignal: { aborted: boolean } | undefined
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (phase === 'stale' && url === sourceTermsPath && config?.params?.learnt === true) {
        staleSignal = config.signal
        const stale = await respond(url, config)
        await late.promise
        return stale
      }
      if (phase === 'refresh') {
        if (url === `/api/v1${sourcePath}`) {
          refreshed.details = true
          await details.promise
        } else if (url === sourceTermsPath && config?.params?.learnt === true) {
          refreshed.learnt = true
          await learnt.promise
        } else if (url === sourceTermsPath && config?.params?.learnt === false) {
          refreshed.unlearned = true
          await unlearned.promise
        }
      }
      return respond(url, config)
    })
    let client!: QueryClient
    renderProductionSource((currentClient) => { client = currentClient })
    const reset = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Reset progress' })
    const learnAgain = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Learn again' })

    try {
      await screen.findByRole('button', { name: 'Already know' })
      await actions.click(screen.getByRole('button', { name: 'Learnt (1)' }))
      await screen.findByRole('button', { name: 'Learn again' })
      await waitFor(() => expect(learnAgain().disabled).toBe(false))

      phase = 'stale'
      let preDisconnectRead!: Promise<void>
      act(() => {
        preDisconnectRead = client.refetchQueries({ queryKey: ['source', 10, author.id, 'terms', 1, true], exact: true })
      })
      await waitFor(() => expect(staleSignal).toBeDefined())
      act(() => onlineManager.setOnline(false))
      expect(staleSignal?.aborted).toBe(true)
      expect(learnAgain().disabled).toBe(true)
      expect(reset().disabled).toBe(true)

      terms[0] = { ...terms[0], learnt: false, learningScore: 2 }
      phase = 'refresh'
      act(() => onlineManager.setOnline(true))
      await waitFor(() => expect(refreshed).toMatchObject({ details: true, learnt: true }))
      await act(async () => {
        late.release()
        await preDisconnectRead
      })
      expect(learnAgain().disabled).toBe(true)
      expect(reset().disabled).toBe(true)
      expect(screen.getByText('Refreshing learning progress…')).toBeTruthy()
      await actions.click(learnAgain())
      expect(api.post).not.toHaveBeenCalled()

      await act(async () => { learnt.release() })
      await screen.findByText('No learnt terms yet.')
      await actions.click(screen.getByRole('button', { name: 'Unlearned (1)' }))
      await waitFor(() => expect(refreshed.unlearned).toBe(true))
      await act(async () => { details.release() })
      await screen.findByRole('button', { name: 'Unlearned (2)' })
      expect(reset().disabled).toBe(true)
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Already know' }).disabled).toBe(true)

      await act(async () => { unlearned.release() })
      await screen.findByText('Score 2 / 3')
      await waitFor(() => expect(reset().disabled).toBe(false))
      expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'Already know' }).every((button) => !button.disabled)).toBe(true)
      expect(screen.queryByRole('button', { name: 'Learn again' })).toBeNull()
      expect(api.post).not.toHaveBeenCalled()
    } finally {
      act(() => onlineManager.setOnline(true))
    }
  })

  it.each([
    { resource: 'source', endpoint: `/api/v1${sourcePath}` },
    { resource: 'terms', endpoint: sourceTermsPath },
  ])('keeps a draft and an explicit pending retry when the fresh $resource read fails', async ({ resource, endpoint }) => {
    currentUser = author
    terms = numberedTerms(1)
    const actions = userEvent.setup()
    const respond = vi.mocked(api.get).getMockImplementation()!
    let failRefresh = false
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === endpoint && failRefresh) {
        failRefresh = false
        throw { response: { status: 503 } }
      }
      return respond(url, config)
    })
    vi.mocked(api.post).mockRejectedValueOnce(new Error('The response was lost'))
    renderProductionSource()

    try {
      const answer = await screen.findByRole<HTMLButtonElement>('button', { name: 'Already know' })
      await actions.click(screen.getByRole('button', { name: 'Add Term Manually' }))
      const draft = screen.getByLabelText<HTMLInputElement>('Phrase')
      await actions.type(draft, 'Unsaved term')
      await actions.click(answer)
      await screen.findByRole('button', { name: 'Retry update' })

      act(() => onlineManager.setOnline(false))
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retry update' }).disabled).toBe(true)
      failRefresh = true
      act(() => onlineManager.setOnline(true))
      await screen.findByRole('heading', { name: `Could not load ${resource}` })
      expect(screen.getByLabelText('Phrase')).toBe(draft)
      expect(draft.value).toBe('Unsaved term')
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reset progress' }).disabled).toBe(true)
      expect(api.post).toHaveBeenCalledTimes(1)

      await actions.click(screen.getByRole('button', { name: 'Try again' }))
      await screen.findByRole('button', { name: 'Already know' })
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Already know' }).disabled).toBe(true)
      expect(screen.getByLabelText('Phrase')).toBe(draft)
      expect(api.post).toHaveBeenCalledTimes(1)

      vi.mocked(api.post).mockResolvedValueOnce({ data: { card: terms[0] } })
      await actions.click(screen.getByRole('button', { name: 'Retry update' }))
      await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Already know' }).disabled).toBe(false))
      expect(vi.mocked(api.post).mock.calls[1]).toEqual(vi.mocked(api.post).mock.calls[0])
      expect(draft.value).toBe('Unsaved term')
    } finally {
      act(() => onlineManager.setOnline(true))
    }
  })

  it('keeps progress on cancellation and shows zero progress after a confirmed reset', async () => {
    currentUser = author
    terms = numberedTerms(3)
    terms[0] = { ...terms[0], learnt: true, learningScore: 3, nextReviewAt: '2020-01-01T12:00:00Z' }
    terms[1] = { ...terms[1], learningScore: 1, nextReviewAt: '2020-01-01T12:00:00Z' }
    vi.mocked(api.post).mockImplementationOnce(async () => {
      terms = terms.map((term) => ({ ...term, learnt: false, learningScore: 0, nextReviewAt: null }))
      return { data: { learningEpoch: 1 } }
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    try {
      renderSources()
      const actions = userEvent.setup()
      await screen.findByText('word 2')
      expect(screen.getByText('33%')).toBeTruthy()
      const reset = screen.getByRole('button', { name: 'Reset progress' })

      await actions.click(reset)
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining(`“${source.title}”? All scores and review schedules will be cleared.`))
      expect(api.post).not.toHaveBeenCalled()
      expect(screen.getByText('33%')).toBeTruthy()

      await actions.click(reset)
      expect(api.post).toHaveBeenCalledExactlyOnceWith(`/api/v1${sourcePath}/reset_progress`, {
        snapshot: 'reset-snapshot', actionId: expect.any(String),
      })
      await screen.findByText('0%')
      expect(screen.getByText('0 / 3 learnt')).toBeTruthy()
      expect(screen.getByText('0 learning')).toBeTruthy()
      expect(screen.getByText('3 not started')).toBeTruthy()
      expect(screen.getByText('0 due by today')).toBeTruthy()
      expect(await screen.findByText('word 1')).toBeTruthy()
    } finally {
      confirm.mockRestore()
    }
  })

  it('keeps an editor draft when another session changes the card and it leaves its tab', async () => {
    currentUser = author
    terms = [{ ...numberedTerms(1)[0], learnt: true }]
    const client = renderSources()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Learnt (1)' }))
    await actions.click(await screen.findByRole('button', { name: 'Edit' }))
    const definition = screen.getByLabelText<HTMLInputElement>('Definition')
    await actions.clear(definition)
    await actions.type(definition, 'my draft')

    terms = [{ ...terms[0], meaning: 'new definition', learnt: false, contentVersion: 2 }]
    await act(() => client.invalidateQueries({ queryKey: ['source', source.id] }))
    vi.mocked(api.patch).mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    await actions.click(screen.getByRole('button', { name: 'Save changes' }))
    const reload = await screen.findByRole('button', { name: 'Reload card' })
    expect(definition.value).toBe('my draft')
    expect(api.patch).toHaveBeenLastCalledWith('/api/v1/terms/1', {
      term: { phrase: 'word 1', meaning: 'my draft' }, expectedContentVersion: 1,
    })

    await actions.click(reload)
    expect(await screen.findByDisplayValue('new definition')).toBeTruthy()
  })

  it.each([
    { resource: 'source', endpoint: `/api/v1${sourcePath}` },
    { resource: 'terms', endpoint: sourceTermsPath },
  ])('keeps an editor conflict and draft through a failed background $resource refresh and retry', async ({ resource, endpoint }) => {
    currentUser = author
    terms = numberedTerms(2)
    const respond = vi.mocked(api.get).getMockImplementation()!
    let failNextRefresh = false
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (failNextRefresh && url === endpoint) {
        failNextRefresh = false
        throw { response: { status: 503 } }
      }
      return respond(url, config)
    })
    vi.mocked(api.patch).mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    vi.mocked(api.post).mockImplementationOnce(async () => {
      terms[1] = { ...terms[1], learnt: true }
      failNextRefresh = true
      return { data: { card: terms[1] } }
    })

    renderSources()
    const actions = userEvent.setup()
    const [editFirst] = await screen.findAllByRole('button', { name: 'Edit' })
    await actions.click(editFirst)
    const definition = screen.getByLabelText<HTMLInputElement>('Definition')
    await actions.clear(definition)
    await actions.type(definition, 'my draft')
    await actions.click(screen.getByRole('button', { name: 'Save changes' }))
    const reloadCard = await screen.findByRole('button', { name: 'Reload card' })

    await actions.click(screen.getByRole('button', { name: 'Already know' }))
    const errorHeading = await screen.findByRole('heading', { name: `Could not load ${resource}` })
    expect(screen.getByLabelText('Definition')).toBe(definition)
    expect(definition.value).toBe('my draft')
    expect(screen.getByRole('button', { name: 'Reload card' })).toBe(reloadCard)

    await actions.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('button', { name: 'Unlearned (1)' })
    await waitFor(() => expect(errorHeading.isConnected).toBe(false))
    expect(screen.getByLabelText('Definition')).toBe(definition)
    expect(definition.value).toBe('my draft')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Reload card' })).toBe(reloadCard)
  })

  it.each([
    { status: 401, key: ['source', 10, author.id], errorTitle: 'Could not load source' },
    { status: 403, key: ['source', 10, author.id, 'terms'], errorTitle: 'Could not load terms' },
    { status: 404, key: ['source', 10, author.id], errorTitle: 'Could not load source' },
  ])('hides owner cards and their editor on a $status response', async ({ status, key, errorTitle }) => {
    currentUser = author
    terms = numberedTerms(3)
    terms[2] = { ...terms[2], learnt: true }
    const client = renderSources()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Learnt (1)' }))
    await screen.findByText('word 3')
    await actions.click(screen.getByRole('button', { name: 'Unlearned (2)' }))
    const [editFirst] = await screen.findAllByRole('button', { name: 'Edit' })
    await actions.click(editFirst)
    await actions.type(screen.getByLabelText('Definition'), ' draft')

    vi.mocked(api.get).mockRejectedValueOnce({ response: { status } })
    await act(() => client.invalidateQueries({ queryKey: key, exact: key.length === 3 }))

    await screen.findByRole('heading', { name: errorTitle })
    expect(screen.queryByLabelText('Definition')).toBeNull()
    expect(screen.queryByText('word 2')).toBeNull()
    expect(screen.queryByText('word 3')).toBeNull()
    expect(screen.queryByText(source.title)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Practice' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Unlearned|Learnt/ })).toBeNull()

    if (status === 403) {
      const respond = vi.mocked(api.get).getMockImplementation()!
      let rejectTerms = true
      vi.mocked(api.get).mockImplementation(async (url, config) => {
        if (url === sourceTermsPath && rejectTerms) {
          rejectTerms = false
          throw { response: { status: 503 } }
        }
        return respond(url, config)
      })
      const retry = screen.getByRole<HTMLButtonElement>('button', { name: 'Try again' })
      await actions.click(retry)
      await waitFor(() => {
        expect(rejectTerms).toBe(false)
        expect(retry.disabled).toBe(false)
      })
      expect(screen.queryByText(source.title)).toBeNull()
    }

    await actions.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('word 1')
    expect(screen.queryByLabelText('Definition')).toBeNull()
  })

  it('checks the source list before closing the editor of a deleted card', async () => {
    currentUser = author
    terms = numberedTerms(2)
    const respond = vi.mocked(api.get).getMockImplementation()!
    let holdTermsRefresh = false
    let releaseTermsRefresh!: () => void
    const pendingTerms = new Promise<void>((resolve) => { releaseTermsRefresh = resolve })
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (holdTermsRefresh && url === sourceTermsPath) await pendingTerms
      return respond(url, config)
    })

    renderSources()
    const actions = userEvent.setup()
    const [editFirst] = await screen.findAllByRole('button', { name: 'Edit' })
    await actions.click(editFirst)
    await actions.type(screen.getByLabelText('Definition'), ' draft')
    holdTermsRefresh = true
    vi.mocked(api.patch).mockRejectedValueOnce({ response: { status: 404 } })
    await actions.click(screen.getByRole('button', { name: 'Save changes' }))

    const close = await screen.findByRole<HTMLButtonElement>('button', { name: 'Close editor' })
    expect(close.disabled).toBe(true)
    expect(screen.queryByLabelText('Definition')).toBeNull()

    terms = terms.slice(1)
    releaseTermsRefresh()
    await waitFor(() => expect(close.disabled).toBe(false))
    await actions.click(close)
    expect(screen.queryByText('word 1')).toBeNull()
    expect(screen.getByText('word 2')).toBeTruthy()
  })

  it('waits for the restored second page after deleting and replacing its last card', async () => {
    currentUser = author
    terms = numberedTerms(11)
    const replacement = { id: 12, phrase: 'replacement card', meaning: null, sourceId: source.id }
    const respond = vi.mocked(api.get).getMockImplementation()!
    let deferPageTwo = false
    let releasePageTwo!: () => void
    const pendingPageTwo = new Promise<void>((resolve) => { releasePageTwo = resolve })
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (deferPageTwo && url === sourceTermsPath && config?.params?.page === 2) {
        await pendingPageTwo
      }
      return respond(url, config)
    })
    vi.mocked(api.delete).mockImplementation(async () => {
      terms.pop()
      return { data: null }
    })
    vi.mocked(api.post).mockImplementation(async () => {
      terms.push(replacement)
      return { data: [replacement] }
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Next' }))
    await screen.findByText('word 11')
    await actions.click(screen.getByRole('button', { name: 'Delete' }))
    await screen.findByText('word 1')

    await actions.click(screen.getByRole('button', { name: 'Add Term Manually' }))
    await actions.type(screen.getByLabelText('Phrase'), replacement.phrase)
    await actions.click(screen.getByRole('button', { name: 'Add term' }))
    deferPageTwo = true
    await actions.click(await screen.findByRole('button', { name: 'Next' }))

    expect(screen.queryByText('word 1')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(screen.getByText('Loading terms…')).toBeTruthy()

    releasePageTwo()
    expect(await screen.findByText(replacement.phrase)).toBeTruthy()
    expect(screen.queryByText('word 1')).toBeNull()
    confirm.mockRestore()
  })

  it('resets the term page and pending edits when navigating to another source', async () => {
    currentUser = author
    terms = numberedTerms(11)
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Next' }))
    await screen.findByText('word 11')
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    await actions.click(screen.getByRole('link', { name: 'Open another source' }))

    await screen.findByText('another card')
    expect(screen.queryByLabelText('Phrase')).toBeNull()
    expect(api.get).toHaveBeenLastCalledWith(`/api/v1${otherSourcePath}/terms`, expect.objectContaining({ params: { page: 1, learnt: false } }))
  })

  it('retries the failed term page without displaying cards from the previous page', async () => {
    terms = numberedTerms(11)
    renderSources()
    const actions = userEvent.setup()

    await screen.findByText('word 1')
    vi.mocked(api.get).mockRejectedValueOnce(new Error('Network unavailable'))
    await actions.click(screen.getByRole('button', { name: 'Next' }))

    await screen.findByRole('heading', { name: 'Could not load terms' })
    expect(screen.queryByText('word 1')).toBeNull()
    await actions.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('word 11')).toBeTruthy()
  })

  it('refreshes counts and pages after creating a card and analyzing text', async () => {
    currentUser = author
    terms = numberedTerms(11)
    terms[0] = { ...terms[0], learnt: true, learningScore: 3, learningThreshold: 3 }
    const manual = { id: 12, phrase: 'manual card', meaning: null, sourceId: source.id }
    const analyzed = { id: 13, phrase: 'Analyzed', meaning: null, sourceId: source.id }
    const respond = vi.mocked(api.get).getMockImplementation()!
    let pendingPageSignal: { aborted: boolean } | undefined
    vi.mocked(api.get).mockImplementation((url, config) => {
      if (url === sourceTermsPath && config?.params?.page === 2 && !pendingPageSignal) {
        pendingPageSignal = config?.signal
        return new Promise(() => {})
      }
      return respond(url, config)
    })
    vi.mocked(api.post).mockImplementation(async (url) => {
      if (url === '/api/v1/terms') {
        terms.push(manual)
        return { data: [manual] }
      }
      if (url === textImportsPath) {
        return { data: {
          id: 'preview-1',
          words: [{ key: 'analyzed', phrase: analyzed.phrase, existing: false, addedOccurrences: 1, totalOccurrences: 1 }],
        } }
      }
      if (url === `${textImportsPath}/preview-1/confirm`) {
        terms.push(analyzed)
        return { data: source }
      }
      throw new Error(`Unexpected request to ${url}`)
    })
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Add Term Manually' }))
    await actions.type(screen.getByLabelText('Phrase'), manual.phrase)
    await actions.click(screen.getByRole('button', { name: 'Add term' }))
    await screen.findByRole('button', { name: 'Unlearned (11)' })
    await actions.click(await screen.findByRole('button', { name: 'Next' }))
    await screen.findByText('Loading terms…')

    await actions.click(screen.getByRole('button', { name: 'Analyze Text' }))
    await actions.type(screen.getByLabelText('Text to analyze'), analyzed.phrase)
    await actions.click(screen.getByRole('button', { name: 'Preview import' }))
    await screen.findByRole('heading', { name: 'Review import' })
    expect(api.post).toHaveBeenLastCalledWith(textImportsPath, {
      sourceId: source.id, frequencies: [{ key: 'analyzed', occurrences: 1 }],
    })
    expect(screen.getByRole('button', { name: 'Unlearned (11)' })).toBeTruthy()
    expect(screen.getByText('1 / 12 learnt')).toBeTruthy()
    expect(screen.getByText('8%')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Save import' }))
    await screen.findByRole('button', { name: 'Unlearned (12)' })

    await screen.findByText(manual.phrase)
    expect(screen.getByText(analyzed.phrase)).toBeTruthy()
    expect(screen.getByText('13 terms')).toBeTruthy()
    expect(screen.getByText('1 / 13 learnt')).toBeTruthy()
    expect(screen.getByText('12 not started')).toBeTruthy()
    expect(screen.getByText('12 remaining')).toBeTruthy()
    expect(screen.getByText('7%')).toBeTruthy()
    expect(pendingPageSignal?.aborted).toBe(true)
    await actions.click(screen.getByRole('button', { name: 'Learnt (1)' }))
    expect(await screen.findByText('word 1')).toBeTruthy()
    expect(screen.getByText('Score 3 / 3')).toBeTruthy()
  })

  it('cancels an append preview without changing the saved dictionary', async () => {
    currentUser = author
    terms = [{ id: 1, phrase: 'King', meaning: 'monarch', sourceId: source.id, observedFrequency: 2 }]
    vi.mocked(api.post).mockResolvedValueOnce({ data: {
      id: 'discarded-append',
      words: [
        { key: 'king', phrase: 'King', existing: true, addedOccurrences: 3, totalOccurrences: 5 },
        { key: 'jon', phrase: 'Jon', existing: false, addedOccurrences: 1, totalOccurrences: 1 },
      ],
    } })
    vi.mocked(api.delete).mockResolvedValueOnce({ status: 204 })
    renderSources()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Analyze Text' }))
    await user.type(screen.getByLabelText('Text to analyze'), 'King king king Jon')
    await user.click(screen.getByRole('button', { name: 'Preview import' }))
    const king = await screen.findByRole('row', { name: /King.*In dictionary/ })
    expect(within(king).getAllByRole('cell').slice(1).map((cell) => cell.textContent)).toEqual(['3', '5'])
    expect(screen.getByText('Observed occurrences: 2')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Cancel preview' }))
    await screen.findByRole('button', { name: 'Preview import' })
    expect(api.delete).toHaveBeenCalledExactlyOnceWith(`${textImportsPath}/discarded-append`)
    expect(api.post).toHaveBeenCalledExactlyOnceWith(textImportsPath, {
      sourceId: source.id, frequencies: [{ key: 'king', occurrences: 3 }, { key: 'jon', occurrences: 1 }],
    })
    expect(screen.queryByRole('button', { name: 'Save import' })).toBeNull()
    expect(screen.queryByText('Jon')).toBeNull()
    expect(screen.getByRole('button', { name: 'Unlearned (1)' })).toBeTruthy()
    expect(screen.getByText('Observed occurrences: 2')).toBeTruthy()
  })

  it.each([true, false])('previews and confirms EPUB using only word counts (new source: %s)', async (newSource) => {
    currentUser = author
    const title = 'Imported book'
    const previewId = 'epub-preview'
    vi.mocked(api.post).mockResolvedValueOnce({ data: {
      id: previewId,
      words: epubFrequencies.map(({ key, occurrences }) => ({
        key, phrase: key, existing: false, addedOccurrences: occurrences, totalOccurrences: occurrences,
      })),
    } }).mockResolvedValueOnce({ data: source })
    renderSources(newSource ? '/sources/my' : sourcePath)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: newSource ? 'Create from text' : 'Analyze Text' }))
    if (newSource) await user.type(screen.getByLabelText('Title'), title)

    const file = epubFixture()
    const broken = new File(['This is not an EPUB'], 'broken.epub')
    await user.upload(screen.getByLabelText(uploadTextLabel), [broken, file])
    await user.click(screen.getByRole('button', { name: 'Preview import' }))

    await screen.findByRole('heading', { name: 'Review import' })
    const files = within(screen.getByRole('list', { name: 'Import files' }))
    expect(within(files.getByText(broken.name).closest('li')!).getByText(/Could not read the EPUB/)).toBeTruthy()
    expect(within(files.getByText(file.name).closest('li')!).getByText(`${epubCounts.wordCount} unique words · ${epubCounts.occurrences} occurrences`)).toBeTruthy()
    expect(api.post).toHaveBeenCalledExactlyOnceWith(textImportsPath, {
      ...(newSource ? { source: { title, isPublic: false } } : { sourceId: source.id }),
      frequencies: epubFrequencies,
    })

    await user.click(await screen.findByRole('button', { name: newSource ? 'Create source' : 'Save import' }))
    expect(api.post).toHaveBeenLastCalledWith(`${textImportsPath}/${previewId}/confirm`, {
      selectedKeys: epubFrequencies.map(({ key }) => key),
    })
  })

  it('shows the damaged file and retries confirmation of the four valid files without a new preview', async () => {
    currentUser = author
    const kingCard = { id: 1, phrase: 'King', meaning: null, sourceId: source.id, observedFrequency: 2 }
    terms = [kingCard]
    const subtitle = new File(['1\n00:00:01,000 --> 00:00:03,000\nKing king Jon'], 'episode.srt')
    const vtt = new File(['WEBVTT\n\n00:01.000 --> 00:03.000\nKing'], 'another.vtt')
    const badFile = new File(['broken'], 'broken.vtt')
    const third = new File(['1\n00:00:01,000 --> 00:00:03,000\nKing Jon'], 'third.srt')
    const fourth = new File(['WEBVTT\n\n00:01.000 --> 00:03.000\nKing Jon Jon'], 'fourth.vtt')
    const remainingRead = deferredRead()
    const readThird = third.arrayBuffer.bind(third)
    vi.spyOn(third, 'arrayBuffer').mockImplementation(async () => {
      await remainingRead.promise
      return readThird()
    })
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: {
        id: 'preview-2',
        words: [
          { key: 'king', phrase: 'King', existing: true, addedOccurrences: 5, totalOccurrences: 7 },
          { key: 'jon', phrase: 'Jon', existing: false, addedOccurrences: 4, totalOccurrences: 4 },
        ],
      } })
      .mockRejectedValueOnce(new Error('Network disconnected'))
      .mockImplementationOnce(async () => {
        kingCard.observedFrequency = 7
        return { data: source }
      })
    renderSources()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Analyze Text' }))
    const batch = [subtitle, vtt, badFile, third, fourth]
    await user.upload(screen.getByLabelText(uploadTextLabel), batch)
    await user.click(screen.getByRole('button', { name: 'Preview import' }))

    expect(await screen.findByText('Processing locally… 3 of 5 processed.')).toBeTruthy()
    const partialResults = within(screen.getByRole('list', { name: 'Import files' }))
    expect(partialResults.getAllByRole('listitem')).toHaveLength(3)
    expect(within(partialResults.getByText(badFile.name).closest('li')!).getByText(/Could not read the subtitle cues/)).toBeTruthy()
    expect(api.post).not.toHaveBeenCalled()
    expect(importWorkers).toHaveLength(1)
    expect(importWorkers[0].url.pathname).toMatch(/textImport\.worker\.ts$/)
    expect(importWorkers[0].options).toEqual({ type: 'module' })
    expect(importWorkers[0].postMessage).toHaveBeenCalledExactlyOnceWith({ text: '', files: batch })
    expect(importWorkers[0].terminate).not.toHaveBeenCalled()
    await act(async () => { remainingRead.release() })

    const king = await screen.findByRole('row', { name: /King.*In dictionary/ })
    expect(importWorkers[0].terminate).toHaveBeenCalledTimes(1)
    expect(within(king).getAllByRole('cell').slice(1).map((cell) => cell.textContent)).toEqual(['5', '7'])
    expect(within(king).queryByRole('button')).toBeNull()
    expect(screen.getByText('Observed occurrences: 2')).toBeTruthy()
    const files = within(screen.getByRole('list', { name: 'Import files' }))
    expect(files.getAllByRole('listitem')).toHaveLength(batch.length)
    for (const file of [subtitle, vtt, third, fourth]) {
      expect(within(files.getByText(file.name).closest('li')!).getByText(/occurrences/)).toBeTruthy()
    }
    const brokenResult = within(files.getByText(badFile.name).closest('li')!)
    expect(brokenResult.getByText(/Could not read the subtitle cues/)).toBeTruthy()
    expect(api.post).toHaveBeenCalledExactlyOnceWith(textImportsPath, {
      sourceId: source.id, frequencies: [{ key: 'king', occurrences: 5 }, { key: 'jon', occurrences: 4 }],
    })
    const wordFrequencies = within(screen.getByRole('region', { name: 'Word frequencies' }))
    await user.click(wordFrequencies.getByRole('button', { name: 'Remove Jon from preview' }))
    expect(wordFrequencies.queryByRole('row', { name: /Jon/ })).toBeNull()
    expect(screen.getByText('0 new cards selected')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Save import' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not confirm the import')
    expect(wordFrequencies.queryByRole('row', { name: /Jon/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Retry save' }))
    await screen.findByRole('button', { name: 'Preview import' })
    expect(await screen.findByText('Observed occurrences: 7')).toBeTruthy()
    expect(screen.queryByText('Jon')).toBeNull()

    const confirms = vi.mocked(api.post).mock.calls.slice(1)
    expect(confirms).toEqual(Array(2).fill([`${textImportsPath}/preview-2/confirm`, { selectedKeys: [] }]))
    expect(screen.getByLabelText<HTMLInputElement>(uploadTextLabel).files).toHaveLength(0)
    await user.upload(screen.getByLabelText(uploadTextLabel), subtitle)
    expect(screen.getByLabelText<HTMLInputElement>(uploadTextLabel).files?.item(0)).toBe(subtitle)
  })

  it.each(['collapse', 'navigation'])('stops local processing on %s and ignores late results', async (exit) => {
    currentUser = author
    const read = deferredRead()
    const file = new File(['Old words'], 'old.txt')
    const readFile = file.arrayBuffer.bind(file)
    vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
      await read.promise
      return readFile()
    })
    vi.mocked(api.post).mockResolvedValueOnce({ data: { id: 'current-preview', words: [] } })
    renderSources()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Analyze Text' }))
    await user.upload(screen.getByLabelText(uploadTextLabel), file)
    await user.click(screen.getByRole('button', { name: 'Preview import' }))
    expect(await screen.findByText('Processing locally… 0 of 1 processed.')).toBeTruthy()

    const worker = importWorkers[0]
    await user.click(exit === 'collapse'
      ? screen.getByRole('button', { name: 'Analyze Text' })
      : screen.getByRole('link', { name: 'Open another source' }))
    expect(worker.terminate).toHaveBeenCalledTimes(1)

    await user.click(await screen.findByRole('button', { name: 'Analyze Text' }))
    await user.type(screen.getByLabelText('Text to analyze'), 'Current')
    await act(async () => { read.release() })
    expect(screen.queryByText(file.name)).toBeNull()
    expect(screen.getByLabelText<HTMLTextAreaElement>('Text to analyze').value).toBe('Current')
    expect(api.post).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Preview import' }))
    await screen.findByRole('button', { name: 'Save import' })
    expect(api.post).toHaveBeenCalledExactlyOnceWith(textImportsPath, {
      sourceId: exit === 'collapse' ? source.id : otherSource.id, frequencies: [{ key: 'current', occurrences: 1 }],
    })
  })

  it('shows local word counts before the server responds and retries a failed draft with counts alone', async () => {
    currentUser = author
    const request = deferredRead()
    const unsupportedWord = '\u{10940}'
    vi.mocked(api.post)
      .mockImplementationOnce(async () => {
        await request.promise
        throw new Error('Connection lost before receiving the draft')
      })
      .mockResolvedValueOnce({ data: {
        id: 'retry-preview',
        words: [
          { key: 'king', phrase: 'King', existing: false, addedOccurrences: 3, totalOccurrences: 3 },
          { key: "don't", phrase: "Don't", existing: true, addedOccurrences: 2, totalOccurrences: 4 },
        ],
      } })
      .mockResolvedValueOnce({ data: source })
    renderSources()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Analyze Text' }))
    await user.type(screen.getByLabelText('Text to analyze'), `King king KING Don’t don't ${unsupportedWord}`)
    await user.click(screen.getByRole('button', { name: 'Preview import' }))

    const localWord = await screen.findByRole('row', { name: /don't/ })
    expect(within(localWord).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(["don't", '2', '—'])
    const localKing = screen.getByRole('row', { name: /king/ })
    expect(within(localKing).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['king', '3', '—'])
    expect(screen.getByRole('row', { name: new RegExp(unsupportedWord) })).toBeTruthy()
    expect(screen.getByText('Checking the Source for existing words…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save import' })).toBeNull()
    expect(api.post).toHaveBeenCalledExactlyOnceWith(textImportsPath, {
      sourceId: source.id,
      frequencies: [{ key: 'king', occurrences: 3 }, { key: "don't", occurrences: 2 }, { key: unsupportedWord, occurrences: 1 }],
    })

    await act(async () => { request.release() })
    expect(await screen.findByRole('alert')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Retry preview' }))
    const serverWord = await screen.findByRole('row', { name: /Don't.*In dictionary/ })
    expect(within(serverWord).getAllByRole('cell').slice(1).map((cell) => cell.textContent)).toEqual(['2', '4'])
    const serverKing = screen.getByRole('row', { name: /King/ })
    expect(within(serverKing).getAllByRole('cell').slice(1).map((cell) => cell.textContent)).toEqual(['3', '3'])
    expect(within(serverKing).getByRole('button', { name: 'Remove King from preview' })).toBeTruthy()
    screen.getByRole('heading', { name: 'Review import' }).focus()
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save import' }))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel preview' }))
    expect(screen.queryByRole('row', { name: new RegExp(unsupportedWord) })).toBeNull()
    expect(screen.getByText(/1 word form was skipped/)).toBeTruthy()
    expect(vi.mocked(api.post).mock.calls[0]).toEqual(vi.mocked(api.post).mock.calls[1])

    await user.click(screen.getByRole('button', { name: 'Save import' }))
    await screen.findByRole('button', { name: 'Preview import' })
    expect(api.post).toHaveBeenLastCalledWith(`${textImportsPath}/retry-preview/confirm`, { selectedKeys: ['king'] })
  })

  it('lets the user edit local input after a failed preview request', async () => {
    currentUser = author
    vi.mocked(api.post).mockRejectedValueOnce(new Error('Connection lost before receiving the draft'))
      .mockResolvedValueOnce({ data: { id: 'corrected-preview', words: [] } })
    renderSources()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Analyze Text' }))
    await user.type(screen.getByLabelText('Text to analyze'), 'Jon Jon')
    await user.upload(screen.getByLabelText(uploadTextLabel), new File(['Ready'], 'episode.txt'))
    await user.click(screen.getByRole('button', { name: 'Preview import' }))
    await user.click(await screen.findByRole('button', { name: 'Back' }))

    const input = screen.getByLabelText<HTMLTextAreaElement>('Text to analyze')
    expect(input.value).toBe('Jon Jon')
    expect(screen.getByText('Selected files episode.txt')).toBeTruthy()
    await user.clear(input)
    await user.type(input, 'King')
    await user.click(screen.getByRole('button', { name: 'Preview import' }))
    await screen.findByRole('button', { name: 'Save import' })
    expect(api.post).toHaveBeenLastCalledWith(textImportsPath, {
      sourceId: source.id, frequencies: [{ key: 'king', occurrences: 1 }, { key: 'ready', occurrences: 1 }],
    })
  })

  it.each([false, true])('retries the same SourceView confirmation after collapsing and switching tabs (rollback: %s)', async (rollback) => {
    currentUser = author
    const response = deferredRead()
    const first = new File(['1\n00:00:01,000 --> 00:00:03,000\nJon Jon'], 'first.srt')
    const jon = { key: 'jon', phrase: 'Jon', existing: false }
    const card = { id: 1, phrase: 'Jon', meaning: null, sourceId: source.id, observedFrequency: 4 }
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: {
        id: 'first',
        words: [{ ...jon, addedOccurrences: 2, totalOccurrences: 2 }],
      } })
      .mockResolvedValueOnce({ data: source })
      .mockResolvedValueOnce({ data: {
        id: 'second',
        words: [{ ...jon, addedOccurrences: 2, totalOccurrences: 4 }],
      } })
      .mockImplementationOnce(async () => {
        if (!rollback) terms.push(card)
        await response.promise
        throw failedConfirmation(rollback)
      })
      .mockImplementationOnce(async () => {
        if (rollback) terms.push(card)
        return { data: source }
      })
    renderSources()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Analyze Text' }))
    const preview = async (file: File) => {
      await user.upload(screen.getByLabelText(uploadTextLabel), file)
      await user.click(screen.getByRole('button', { name: 'Preview import' }))
      await screen.findByRole('button', { name: 'Save import' })
      return within(screen.getByRole('region', { name: 'Word frequencies' }))
    }
    const firstPreview = await preview(first)
    expect(within(firstPreview.getByRole('row', { name: /Jon/ })).getAllByRole('cell').slice(1).map((cell) => cell.textContent))
      .toEqual(['2', '2'])
    firstPreview.getByRole('button', { name: 'Remove Jon from preview' }).focus()
    await user.keyboard('{Enter}')
    expect(firstPreview.queryByRole('row', { name: /Jon/ })).toBeNull()
    expect(firstPreview.getByText('No words left in the preview. You can still save the frequencies.')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Import files' })).getByText(/2 occurrences/)).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save import' }))
    await user.keyboard('{Enter}')
    await screen.findByRole('button', { name: 'Preview import' })
    expect(screen.queryByText('Jon')).toBeNull()
    expect(api.post).toHaveBeenLastCalledWith(`${textImportsPath}/first/confirm`, { selectedKeys: [] })

    const secondPreview = await preview(first)
    const rows = secondPreview.getAllByRole('row', { name: /Jon/ })
    expect(rows).toHaveLength(1)
    expect(within(rows[0]).getAllByRole('cell').slice(1).map((cell) => cell.textContent)).toEqual(['2', '4'])
    await user.click(screen.getByRole('button', { name: 'Save import' }))
    await user.click(screen.getByRole('button', { name: 'Analyze Text' }))
    expect(screen.queryByRole('heading', { name: 'Review import' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Add Term Manually' }))
    expect(screen.getByLabelText('Phrase')).toBeTruthy()
    await act(async () => { response.release() })
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Analyze Text' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not confirm the import')
    expect(screen.queryByText('Observed occurrences: 4')).toBeNull()
    expect(secondPreview.getByRole<HTMLButtonElement>('button', { name: 'Remove Jon from preview' }).disabled).toBe(!rollback)
    await user.click(screen.getByRole('button', { name: 'Retry save' }))
    expect(await screen.findByText('Observed occurrences: 4')).toBeTruthy()
    expect(screen.getAllByText('Jon')).toHaveLength(1)
    expect(vi.mocked(api.post).mock.calls.slice(-2)).toEqual(
      Array(2).fill([`${textImportsPath}/second/confirm`, { selectedKeys: ['jon'] }]),
    )
  })

  it('shows every failed subtitle without offering confirmation or changing the dictionary', async () => {
    currentUser = author
    terms = [{ id: 1, phrase: 'Jon', meaning: null, sourceId: source.id, observedFrequency: 2 }]
    const batch = [
      new File(['1\n00:00:01,000 -> 00:00:03,000\nJon'], 'bad-timing.srt'),
      new File(['SUBTITLES\n\n00:01.000 --> 00:03.000\nWorks'], 'bad-header.vtt'),
      new File([new Uint8Array([0x80])], 'bad-encoding.srt'),
      new File(['WEBVTT\n\n00:xx.000 --> 00:03.000\nWaits'], 'bad-cue.vtt'),
      new File(['1\nMissing timing\nLeaves'], 'bad-block.srt'),
    ]
    const files = batch.map(({ name }) => ({
      name,
      error: name === 'bad-encoding.srt'
        ? 'Use a UTF-8 file or a UTF-16 file with a byte order mark.'
        : 'Could not read the subtitle cues. Check the timestamps and formatting.',
    }))
    renderSources()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Analyze Text' }))
    expect(await screen.findByText('Observed occurrences: 2')).toBeTruthy()
    await user.upload(screen.getByLabelText(uploadTextLabel), batch)
    await user.click(screen.getByRole('button', { name: 'Preview import' }))

    expect((await screen.findByText('No text could be imported.')).getAttribute('role')).toBe('status')
    const results = within(screen.getByRole('list', { name: 'Import files' }))
    expect(results.getAllByRole('listitem')).toHaveLength(batch.length)
    for (const { name, error } of files) {
      expect(within(results.getByText(name).closest('li')!).getByText(error)).toBeTruthy()
    }
    expect(screen.queryByRole('heading', { name: 'Review import' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save import' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel preview' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Unlearned (1)' })).toBeTruthy()
    expect(screen.getByText('Jon')).toBeTruthy()
    expect(screen.getByText('Observed occurrences: 2')).toBeTruthy()
    expect(api.post).not.toHaveBeenCalled()
  })

  it.each([false, true])('retries Source creation after hiding the confirmation in My Sources (rollback: %s)', async (rollback) => {
    currentUser = author
    const response = deferredRead()
    const text = 'Jon Jon Winterfell'
    const words = [
      { key: 'jon', phrase: 'Jon', existing: false, addedOccurrences: 2, totalOccurrences: 2 },
      { key: 'winterfell', phrase: 'Winterfell', existing: false, addedOccurrences: 1, totalOccurrences: 1 },
    ]
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { id: 'abandoned', words } })
      .mockResolvedValueOnce({ data: { id: 'new-source', words } })
      .mockImplementationOnce(async () => {
        await response.promise
        throw failedConfirmation(rollback)
      })
      .mockResolvedValueOnce({ data: source })
    renderSources('/sources/my')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Create from text' }))
    const analyzer = within(screen.getByRole('region', { name: 'Text Analyzer' }))
    const preview = async () => {
      await user.type(analyzer.getByLabelText('Text to analyze'), text)
      await user.click(analyzer.getByRole('button', { name: 'Preview import' }))
      await analyzer.findByRole('button', { name: 'Create source' })
    }
    await user.type(analyzer.getByLabelText('Title'), 'World of Ice and Fire')
    await user.click(analyzer.getByRole('checkbox', { name: 'Make source public' }))
    await preview()
    expect(analyzer.getByText('World of Ice and Fire · Public')).toBeTruthy()
    expect(api.post).toHaveBeenCalledExactlyOnceWith(textImportsPath, {
      source: { title: 'World of Ice and Fire', isPublic: true },
      frequencies: [{ key: 'jon', occurrences: 2 }, { key: 'winterfell', occurrences: 1 }],
    })
    await user.click(analyzer.getByRole('button', { name: 'Cancel preview' }))
    await analyzer.findByRole('button', { name: 'Preview import' })
    expect(analyzer.getByLabelText<HTMLTextAreaElement>('Text to analyze').value).toBe('')
    expect(api.delete).toHaveBeenCalledWith(`${textImportsPath}/abandoned`)
    expect(api.post).toHaveBeenCalledTimes(1)

    await preview()
    const jon = analyzer.getByRole('button', { name: 'Remove Jon from preview' })
    await user.click(analyzer.getByRole('button', { name: 'Remove Winterfell from preview' }))
    expect(document.activeElement).toBe(jon)
    expect(analyzer.queryByRole('row', { name: /Winterfell/ })).toBeNull()
    expect(analyzer.getByText('1 new card selected')).toBeTruthy()
    await user.click(analyzer.getByRole('button', { name: 'Create source' }))
    await user.click(screen.getByRole('button', { name: 'Create from text' }))
    expect(screen.queryByRole('region', { name: 'Text Analyzer' })).toBeNull()
    await act(async () => { response.release() })
    await user.click(screen.getByRole('button', { name: 'Create from text' }))
    expect((await analyzer.findByRole('alert')).textContent).toContain('Could not confirm the import')
    if (rollback) await user.click(analyzer.getByRole('button', { name: 'Remove Jon from preview' }))
    await user.click(analyzer.getByRole('button', { name: 'Retry save' }))
    await screen.findByRole('button', { name: 'Analyze Text' })
    expect(vi.mocked(api.post).mock.calls.slice(-2)).toEqual([
      [`${textImportsPath}/new-source/confirm`, { selectedKeys: ['jon'] }],
      [`${textImportsPath}/new-source/confirm`, { selectedKeys: rollback ? [] : ['jon'] }],
    ])
  })

  it.each(['confirmation', 'invalidation'])('stays on the new screen when leaving My Sources during %s', async (stage) => {
    currentUser = author
    const confirmation = deferredRead()
    const invalidation = deferredRead()
    const createdSource = { ...source, id: 30, title: 'Imported dictionary' }
    let listRequests = 0
    const respond = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === '/api/v1/sources' && ++listRequests > 1) await invalidation.promise
      return respond(url, config)
    })
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { id: 'new-source', words: [] } })
      .mockImplementationOnce(async () => {
        await confirmation.promise
        return { data: createdSource }
      })
    const client = renderSources('/sources/my')
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const user = userEvent.setup()

    await screen.findByText(source.title)
    await user.click(screen.getByRole('button', { name: 'Create from text' }))
    await user.type(screen.getByLabelText('Title'), createdSource.title)
    await user.type(screen.getByLabelText('Text to analyze'), 'Jon')
    await user.click(screen.getByRole('button', { name: 'Preview import' }))
    await user.click(await screen.findByRole('button', { name: 'Create source' }))
    expect(api.post).toHaveBeenLastCalledWith(`${textImportsPath}/new-source/confirm`, { selectedKeys: [] })

    if (stage === 'invalidation') {
      await act(async () => { confirmation.release() })
      await waitFor(() => expect(listRequests).toBe(2))
    }
    await user.click(screen.getByRole('link', { name: 'Open another source' }))
    await screen.findByRole('heading', { name: otherSource.title })

    await act(async () => {
      confirmation.release()
      invalidation.release()
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['sources'] })
    expect(screen.getByRole('heading', { name: otherSource.title })).toBeTruthy()
  })

  it.each(['preparation', 'confirmation', 'invalidation'])('respects a pending BrowserRouter navigation during %s', async (stage) => {
    currentUser = author
    const activity = deferredRead()
    const refetch = deferredRead()
    const created = { ...source, id: 30, title: 'Imported dictionary' }
    let listRequests = 0
    const respond = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === '/api/v1/sources' && ++listRequests > 1) {
        await refetch.promise
        return { data: { data: [source, created] } }
      }
      return respond(url, config)
    })
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { id: 'new-source', words: [] } })
      .mockImplementationOnce(async () => {
        await activity.promise
        return { data: created }
      })
    const { loadSettings, releaseSettings, cleanup } = renderSourcesWithPendingSettings()
    const user = userEvent.setup()

    try {
      await screen.findByText(source.title)
      await user.click(screen.getByRole('button', { name: 'Create from text' }))
      const analyzer = screen.getByRole('region', { name: 'Text Analyzer' })
      await user.type(within(analyzer).getByLabelText('Title'), created.title)
      if (stage === 'preparation') {
        const file = new File(['Jon'], 'episode.txt')
        const readFile = file.arrayBuffer.bind(file)
        vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
          await activity.promise
          return readFile()
        })
        await user.upload(within(analyzer).getByLabelText(uploadTextLabel), file)
      } else {
        await user.type(within(analyzer).getByLabelText('Text to analyze'), 'Jon')
      }
      await user.click(within(analyzer).getByRole('button', { name: 'Preview import' }))
      if (stage === 'preparation') {
        await within(analyzer).findByText('Processing locally… 0 of 1 processed.')
      } else {
        await user.click(await within(analyzer).findByRole('button', { name: 'Create source' }))
      }
      if (stage === 'invalidation') {
        await act(async () => { activity.release() })
        await waitFor(() => expect(listRequests).toBe(2))
      }

      await user.click(screen.getByRole('link', { name: 'Open Settings' }))
      expect(loadSettings).toHaveBeenCalled()
      expect(window.location.pathname).toBe('/settings')
      expect(screen.getByRole('region', { name: 'Text Analyzer' })).toBe(analyzer)

      await act(async () => {
        activity.release()
        refetch.release()
      })
      if (stage === 'preparation') {
        expect(importWorkers[0].terminate).toHaveBeenCalledTimes(1)
        expect(api.post).not.toHaveBeenCalled()
      } else {
        expect(await screen.findByText(created.title)).toBeTruthy()
        expect(api.post).toHaveBeenLastCalledWith(`${textImportsPath}/new-source/confirm`, { selectedKeys: [] })
      }
      expect(window.location.pathname).toBe('/settings')

      await act(async () => { releaseSettings() })
      expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy()
    } finally {
      cleanup()
    }
  })

  it.each([
    { action: 'Preview import', initialUrl: '/sources/my', settingsUrl: '/settings' },
    { action: 'Retry preview', initialUrl: '/sources/my?from=import#analyzer', settingsUrl: '/settings?tab=account#overview' },
    { action: 'Save import', initialUrl: `${sourcePath}?from=import`, settingsUrl: '/settings#notifications' },
  ])('ignores $action on the previous route while Settings loads', async ({ action, initialUrl, settingsUrl }) => {
    currentUser = author
    if (action === 'Retry preview') vi.mocked(api.post).mockRejectedValueOnce(new Error('No preview response'))
    vi.mocked(api.post).mockResolvedValue({ data: { id: 'draft-before-navigation', words: [] } })
    const { loadSettings, releaseSettings, cleanup } = renderSourcesWithPendingSettings(initialUrl, settingsUrl)
    const targetUrl = new URL(settingsUrl, window.location.href).href
    const user = userEvent.setup()

    try {
      expect(window.history.state?.key).toBeUndefined()
      const isNewSource = action !== 'Save import'
      await user.click(await screen.findByRole('button', { name: isNewSource ? 'Create from text' : 'Analyze Text' }))
      const input = screen.getByLabelText('Text to analyze')
      if (isNewSource) await user.type(screen.getByLabelText('Title'), 'Imported dictionary')
      await user.type(input, 'Jon')
      if (action !== 'Preview import') await user.click(screen.getByRole('button', { name: 'Preview import' }))
      const button = await screen.findByRole<HTMLButtonElement>('button', { name: action })
      const workerCount = importWorkers.length
      const postCount = vi.mocked(api.post).mock.calls.length

      await user.click(screen.getByRole('link', { name: 'Open Settings' }))
      expect(loadSettings).toHaveBeenCalled()
      expect(window.location.href).toBe(targetUrl)
      expect(screen.getByRole('button', { name: action })).toBe(button)
      expect(button.disabled).toBe(false)

      await user.click(button)
      expect(importWorkers).toHaveLength(workerCount)
      expect(api.post).toHaveBeenCalledTimes(postCount)
      expect(window.location.href).toBe(targetUrl)

      await act(async () => { releaseSettings() })
      expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy()
    } finally {
      cleanup()
    }
  })

  it('refreshes the server page after importing an Excel file', async () => {
    currentUser = author
    const success = vi.spyOn(toast, 'success')
    terms = numberedTerms(11)
    terms[0] = { ...terms[0], learnt: true, learningScore: 3, learningThreshold: 3 }
    const imported = { id: 12, phrase: 'imported card', meaning: null, sourceId: source.id }
    const sheet = utils.aoa_to_sheet([])
    utils.sheet_add_aoa(sheet, [['   ', '  ']], { origin: 'A3' })
    utils.sheet_add_aoa(sheet, [[imported.phrase]], { origin: 'A7' })
    vi.mocked(api.post).mockImplementation(async () => {
      terms.push(imported)
      return { data: [imported] }
    })
    renderProductionSource(undefined, '/sources/my')
    const actions = userEvent.setup()

    expect(await screen.findByText('11 terms')).toBeTruthy()
    await actions.click(screen.getByRole('link', { name: 'Open Public Sources' }))
    expect(await screen.findByText('11 terms')).toBeTruthy()
    await actions.click(screen.getByRole('link', { name: source.title }))
    expect(await screen.findByText('1 / 11 learnt')).toBeTruthy()
    expect(screen.getByText('9%')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Import from Excel' }))
    expect(screen.getByText('Put the word or phrase in column A and the optional translation in column B. Blank rows are skipped.')).toBeTruthy()
    await actions.upload(document.querySelector<HTMLInputElement>('input[type=file]')!, xlsxFile(sheet))
    await screen.findByText('1 row ready to upload')
    await actions.click(screen.getByRole('button', { name: 'Upload terms' }))
    await screen.findByRole('button', { name: 'Unlearned (11)' })
    expect(screen.getByText('12 terms')).toBeTruthy()
    expect(screen.getByText('1 / 12 learnt')).toBeTruthy()
    expect(screen.getByText('11 not started')).toBeTruthy()
    expect(screen.getByText('11 remaining')).toBeTruthy()
    expect(screen.getByText('8%')).toBeTruthy()

    await actions.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText(imported.phrase)).toBeTruthy()
    expect(api.post).toHaveBeenCalledWith('/api/v1/terms', {
      terms: [{ phrase: imported.phrase, meaning: null, sourceId: source.id, rowNumber: 7 }],
    })
    await actions.click(screen.getByRole('button', { name: 'Learnt (1)' }))
    expect(await screen.findByText('word 1')).toBeTruthy()
    expect(screen.getByText('Score 3 / 3')).toBeTruthy()
    expect(success).toHaveBeenCalledWith('1 card added or updated from Excel.')
    await actions.click(screen.getByRole('link', { name: 'Open My Sources' }))
    expect(await screen.findByText('12 terms')).toBeTruthy()
    await actions.click(screen.getByRole('link', { name: 'Open Public Sources' }))
    expect(await screen.findByText('12 terms')).toBeTruthy()
    success.mockRestore()
  })

  it('shows the existing card with its Excel translation and reset progress after reloading', async () => {
    currentUser = author
    const blank = {
      id: 11, phrase: 'bank', meaning: null, sourceId: source.id, learnt: true, contentVersion: 4,
      learningScore: 3, learningThreshold: 3, nextReviewAt: '2026-11-23T10:00:00Z',
    }
    terms = [blank]
    vi.mocked(api.post).mockImplementation(async () => {
      const updated = {
        ...blank, meaning: 'банк', learnt: false, contentVersion: 5, learningScore: 0, nextReviewAt: null,
      }
      terms = [updated]
      return { data: [updated] }
    })
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Learnt (1)' }))
    expect(await screen.findByText('Score 3 / 3')).toBeTruthy()
    expect(screen.getByText('Next review')).toBeTruthy()

    await actions.click(screen.getByRole('button', { name: 'Import from Excel' }))
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    await actions.upload(input, xlsxFile(utils.aoa_to_sheet([['bank', 'банк']])))
    await screen.findByText('1 row ready to upload')
    await actions.click(screen.getByRole('button', { name: 'Upload terms' }))

    expect(await screen.findByText('No learnt terms yet.')).toBeTruthy()
    await actions.click(await screen.findByRole('button', { name: 'Unlearned (1)' }))
    expect(await screen.findByText('банк')).toBeTruthy()
    expect(screen.getByText('Score 0 / 3')).toBeTruthy()
    expect(screen.getByText('No review scheduled')).toBeTruthy()
    expect(screen.getByText('1 terms')).toBeTruthy()
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/v1/terms', {
      terms: [{ phrase: 'bank', meaning: 'банк', sourceId: source.id, rowNumber: 1 }],
    })
  })

  it.each([
    { cell: 'shore', meaning: 'shore' },
    { cell: ' \t ', meaning: null },
  ])('preserves progress when Excel includes a covered row with translation $meaning', async ({ cell, meaning }) => {
    currentUser = author
    const success = vi.spyOn(toast, 'success')
    const learntReview = '2026-11-23T10:00:00Z'
    const unlearntReview = '2026-11-21T10:05:00Z'
    terms = [
      { id: 11, phrase: 'Bank', meaning: 'shore', sourceId: source.id, learnt: true, contentVersion: 4,
        learningScore: 3, learningThreshold: 3, nextReviewAt: learntReview },
      { id: 12, phrase: 'Take off', meaning: 'leave', sourceId: source.id, learnt: false, contentVersion: 2,
        learningScore: 2, learningThreshold: 3, nextReviewAt: unlearntReview },
    ]
    vi.mocked(api.post).mockResolvedValue({ data: [] })
    renderSources()
    const actions = userEvent.setup()

    await screen.findByText('Take off')
    await actions.click(await screen.findByRole('button', { name: 'Import from Excel' }))
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    const sheet = utils.aoa_to_sheet([['BANK', cell], ['TAKE OFF', ' leave ']])
    await actions.upload(input, xlsxFile(sheet))
    await screen.findByText('2 rows ready to upload')
    vi.mocked(api.get).mockClear()
    await actions.click(screen.getByRole('button', { name: 'Upload terms' }))

    await waitFor(() => expect(success).toHaveBeenCalledWith('No cards changed. This source already covers the imported rows.'))
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/v1/terms', {
      terms: [
        { phrase: 'BANK', meaning, sourceId: source.id, rowNumber: 1 },
        { phrase: 'TAKE OFF', meaning: 'leave', sourceId: source.id, rowNumber: 2 },
      ],
    })
    expect(api.get).toHaveBeenCalledWith(sourceTermsPath, expect.objectContaining({ params: { page: 1, learnt: false } }))
    expect(screen.getByText('2 terms')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Unlearned (1)' })).toBeTruthy()
    expect(screen.getByText('leave')).toBeTruthy()
    expect(screen.getByText('Score 2 / 3')).toBeTruthy()
    expect(screen.getByText('Next review').querySelector('time')?.dateTime).toBe(unlearntReview)

    await actions.click(screen.getByRole('button', { name: 'Learnt (1)' }))
    expect(await screen.findByText('Bank')).toBeTruthy()
    expect(screen.getByText('shore')).toBeTruthy()
    expect(screen.getByText('Score 3 / 3')).toBeTruthy()
    expect(screen.getByText('Next review').querySelector('time')?.dateTime).toBe(learntReview)
    success.mockRestore()
  })

  it('removes NUL characters from both cells before staging the Excel import', async () => {
    currentUser = author
    vi.mocked(api.post).mockResolvedValue({ data: [{ id: 1 }] })
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Import from Excel' }))
    const sheet = utils.aoa_to_sheet([])
    utils.sheet_add_aoa(sheet, [['\u0000', '\u0000\u0000']], { origin: 'A4' })
    utils.sheet_add_aoa(sheet, [['  ex\u0000ample ', ' de\u0000fi\u0000nition  ']], { origin: 'A9' })
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    await actions.upload(input, xlsxFile(sheet))

    await screen.findByText('1 row ready to upload')
    await actions.click(screen.getByRole('button', { name: 'Upload terms' }))
    expect(api.post).toHaveBeenCalledWith('/api/v1/terms', {
      terms: [{ phrase: 'example', meaning: 'definition', sourceId: source.id, rowNumber: 9 }],
    })
  })

  it('disables upload and identifies missing words by worksheet row after a valid file was staged', async () => {
    currentUser = author
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Import from Excel' }))
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    await actions.upload(input, xlsxFile(utils.aoa_to_sheet([['valid']])))
    await screen.findByText('1 row ready to upload')

    const sheet = utils.aoa_to_sheet([])
    utils.sheet_add_aoa(sheet, [['Kept row']], { origin: 'A4' })
    utils.sheet_add_aoa(sheet, [['No word']], { origin: 'B7' })
    utils.sheet_add_aoa(sheet, [['\u0000', 'No word either']], { origin: 'A10' })
    await actions.upload(input, xlsxFile(sheet))

    expect((await screen.findByRole('alert')).textContent).toBe('Add a word or phrase in column A on Excel rows 7, 10.')
    expect(screen.queryByText('1 row ready to upload')).toBeNull()
    expect((screen.getByRole('button', { name: 'Upload terms' }) as HTMLButtonElement).disabled).toBe(true)
    expect(api.post).not.toHaveBeenCalled()
  })

  it('reports a translation in column B when the worksheet range starts in that column', async () => {
    currentUser = author
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Import from Excel' }))
    const sheet = utils.aoa_to_sheet([])
    utils.sheet_add_aoa(sheet, [['Translation only']], { origin: 'B8' })
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    await actions.upload(input, xlsxFile(sheet))

    expect((await screen.findByRole('alert')).textContent).toBe('Add a word or phrase in column A on Excel row 8.')
  })
})

describe('source duplicate groups', () => {
  beforeEach(() => {
    currentUser = author
    duplicateGroups = [duplicateGroup('bank', 30)]
  })

  it('lets the owner cancel or explicitly choose the card and translation before merging', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    vi.mocked(api.post).mockImplementation(async () => {
      duplicateGroups = []
      return { data: {} }
    })
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Duplicates' }))
    const group = await screen.findByRole('region', { name: 'bank' })
    expect(within(group).getByText('Observed occurrences: 7')).toBeTruthy()
    expect(within(group).getByText('BANK · Unlearned · #31')).toBeTruthy()
    expect(within(group).getByText('bank · Learnt · #30')).toBeTruthy()
    await actions.click(within(group).getByRole('button', { name: 'Merge cards' }))
    await actions.click(within(group).getByRole('button', { name: 'Keep cards separate' }))
    expect(within(group).queryByLabelText('Card to keep')).toBeNull()
    expect(api.post).not.toHaveBeenCalled()

    await actions.click(within(group).getByRole('button', { name: 'Merge cards' }))
    const submit = within(group).getByRole<HTMLButtonElement>('button', { name: 'Merge and delete' })
    expect(submit.disabled).toBe(true)
    await actions.selectOptions(within(group).getByLabelText('Card to keep'), '30')
    await actions.selectOptions(within(group).getByLabelText('Translation to keep'), '31')
    await actions.click(submit)
    expect(confirm).toHaveBeenCalledWith('Keep card #30 and delete card #31?')
    expect(api.post).not.toHaveBeenCalled()

    await actions.click(submit)
    expect(await screen.findByText('No duplicate phrases in this source.')).toBeTruthy()
    expect(api.post).toHaveBeenCalledWith(`${duplicatesPath}/merge`, {
      keepId: 30, keepContentVersion: 2, removeId: 31, removeContentVersion: 4, translationId: 31,
    })
    confirm.mockRestore()
  })

  it('requires a card to delete when more than one duplicate can be removed', async () => {
    const group = duplicateGroups[0]
    const thirdCard = { id: 32, phrase: 'bank', meaning: 'third translation', learnt: false, contentVersion: 1 }
    duplicateGroups = [{ ...group, terms: [...group.terms, thirdCard] }]
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.mocked(api.post).mockImplementation(async () => {
      duplicateGroups = [{ ...group, terms: [{ ...group.terms[0], meaning: thirdCard.meaning }, group.terms[1]] }]
      return { data: {} }
    })
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Duplicates' }))
    const cards = within(await screen.findByRole('region', { name: 'bank' }))
    await actions.click(cards.getByRole('button', { name: 'Merge cards' }))
    await actions.selectOptions(cards.getByLabelText('Card to keep'), '30')

    const translation = cards.getByLabelText<HTMLSelectElement>('Translation to keep')
    const submit = cards.getByRole<HTMLButtonElement>('button', { name: 'Merge and delete' })
    expect(translation.disabled).toBe(true)
    expect(submit.disabled).toBe(true)

    await actions.selectOptions(cards.getByLabelText('Card to delete'), '32')
    await actions.selectOptions(translation, '32')
    await actions.click(submit)

    expect(confirm).toHaveBeenCalledWith('Keep card #30 and delete card #32?')
    expect(api.post).toHaveBeenCalledWith(`${duplicatesPath}/merge`, {
      keepId: 30, keepContentVersion: 2, removeId: 32, removeContentVersion: 1, translationId: 32,
    })
    await waitFor(() => expect(cards.queryByRole('button', { name: 'Delete card 32' })).toBeNull())
    expect(cards.getByText('second translation')).toBeTruthy()
    confirm.mockRestore()
  })

  it('confirms and versions an individual delete, then clamps the last page', async () => {
    duplicateGroups = [
      ...Array.from({ length: 10 }, (_, index) => duplicateGroup(`word ${index}`, 100 + index * 2)),
      ...duplicateGroups,
    ]
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    vi.mocked(api.delete).mockImplementation(async () => {
      duplicateGroups.pop()
      return { data: {} }
    })
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Duplicates' }))
    await actions.click(await screen.findByRole('button', { name: 'Next' }))
    const remove = await screen.findByRole('button', { name: 'Delete card 31' })
    await actions.click(remove)
    expect(api.delete).not.toHaveBeenCalled()
    await actions.click(remove)

    expect(await screen.findByRole('region', { name: 'word 0' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
    expect(api.delete).toHaveBeenCalledWith(`${duplicatesPath}/31`, { data: { expectedContentVersion: 4 } })
    confirm.mockRestore()
  })

  it('keeps stale duplicate actions blocked until the owner reloads the group', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.mocked(api.delete).mockRejectedValueOnce({ response: { status: 409 } })
    renderSources()
    const actions = userEvent.setup()

    await actions.click(await screen.findByRole('button', { name: 'Duplicates' }))
    await actions.click(await screen.findByRole('button', { name: 'Delete card 30' }))

    expect(await screen.findByRole('heading', { name: 'These cards changed' })).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete card 30' }).disabled).toBe(true)
    duplicateGroups = []
    await actions.click(screen.getByRole('button', { name: 'Reload duplicates' }))
    expect(await screen.findByText('No duplicate phrases in this source.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Delete card 30' })).toBeNull()
    confirm.mockRestore()
  })

  it('refreshes an inactive duplicate view after Excel imports and blocks cached actions until fresh', async () => {
    const bank = duplicateGroup('bank', 30)
    const asSourceTerm = (term: SourceDuplicateGroup['terms'][number]) => ({ ...term, sourceId: source.id })
    const newVariant = { id: 32, phrase: 'bank', meaning: 'third translation', learnt: false, contentVersion: 0 }
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    duplicateGroups = []
    terms = [asSourceTerm(bank.terms[0])]
    vi.mocked(api.post)
      .mockImplementationOnce(async () => {
        terms.push(asSourceTerm(bank.terms[1]))
        duplicateGroups = [bank]
        return { data: [terms[1]] }
      })
      .mockImplementationOnce(async () => {
        terms.push(asSourceTerm(newVariant))
        const edited = { ...bank.terms[0], contentVersion: 3 }
        duplicateGroups = [{ ...bank, terms: [edited, bank.terms[1], newVariant] }]
        return { data: [asSourceTerm(newVariant)] }
      })
    vi.mocked(api.delete).mockResolvedValue({ data: {} })

    const respond = vi.mocked(api.get).getMockImplementation()!
    let holdNextRefresh = false
    let releaseRefresh: (() => void) | undefined
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === duplicatesPath && holdNextRefresh) {
        holdNextRefresh = false
        await new Promise<void>((resolve) => { releaseRefresh = resolve })
      }
      return respond(url, config)
    })

    renderProductionSource()
    const actions = userEvent.setup()
    const selectDuplicates = () => actions.click(screen.getByRole('button', { name: 'Duplicates' }))
    const upload = async (translation: string, resultCount: number) => {
      const input = document.querySelector<HTMLInputElement>('input[type=file]')!
      await actions.upload(input, xlsxFile(utils.aoa_to_sheet([['bank', translation]])))
      await screen.findByText('1 row ready to upload')
      await actions.click(screen.getByRole('button', { name: 'Upload terms' }))
      await screen.findByText(`${resultCount} terms`)
      await waitFor(() => expect(screen.queryByText('1 row ready to upload')).toBeNull())
    }

    await actions.click(await screen.findByRole('button', { name: 'Duplicates' }))
    await screen.findByText('No duplicate phrases in this source.')

    await actions.click(screen.getByRole('button', { name: 'Unlearned (0)' }))
    await actions.click(screen.getByRole('button', { name: 'Import from Excel' }))
    await upload('second translation', 2)
    holdNextRefresh = true
    await selectDuplicates()
    expect(await screen.findByRole('heading', { name: 'Loading duplicates…' })).toBeTruthy()
    expect(screen.queryByText('No duplicate phrases in this source.')).toBeNull()
    await waitFor(() => expect(releaseRefresh).toBeTypeOf('function'))
    await act(async () => releaseRefresh?.())
    expect(await screen.findByRole('region', { name: 'bank' })).toBeTruthy()

    await actions.click(screen.getByRole('button', { name: 'Learnt (1)' }))
    await upload('third translation', 3)
    releaseRefresh = undefined
    holdNextRefresh = true
    await selectDuplicates()
    const cachedDelete = screen.getByRole<HTMLButtonElement>('button', { name: 'Delete card 30' })
    expect(cachedDelete.disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Merge cards' }).disabled).toBe(true)
    await actions.click(cachedDelete)
    expect(confirm).not.toHaveBeenCalled()
    expect(api.delete).not.toHaveBeenCalled()

    await waitFor(() => expect(releaseRefresh).toBeTypeOf('function'))
    await act(async () => releaseRefresh?.())
    expect(await screen.findByText('third translation')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Delete card 30' }))
    expect(api.delete).toHaveBeenCalledWith(`${duplicatesPath}/30`, { data: { expectedContentVersion: 3 } })
    confirm.mockRestore()
  })

  it('blocks cached and open duplicate actions offline until a fresh read succeeds', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const actions = userEvent.setup()
    const respond = vi.mocked(api.get).getMockImplementation()!
    let holdRefresh = false
    let finishRefresh: (() => void) | undefined
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === duplicatesPath && holdRefresh) {
        holdRefresh = false
        await new Promise<void>((resolve) => { finishRefresh = resolve })
      }
      return respond(url, config)
    })
    renderProductionSource()

    const deleteButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Delete card 30' })
    const mergeButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Merge cards' })
    const selectMerge = async () => {
      await actions.click(mergeButton())
      await actions.selectOptions(screen.getByLabelText('Card to keep'), '30')
      await actions.selectOptions(screen.getByLabelText('Translation to keep'), '31')
      return screen.getByRole<HTMLButtonElement>('button', { name: 'Merge and delete' })
    }

    try {
      await actions.click(await screen.findByRole('button', { name: 'Duplicates' }))
      await screen.findByRole('region', { name: 'bank' })
      const submit = await selectMerge()
      act(() => onlineManager.setOnline(false))
      expect(deleteButton().disabled).toBe(true)
      expect(mergeButton().disabled).toBe(true)
      expect(submit.matches(':disabled')).toBe(true)
      fireEvent.submit(submit.form!)
      expect(confirm).not.toHaveBeenCalled()

      await actions.click(screen.getByRole('button', { name: 'Learnt (0)' }))
      await actions.click(screen.getByRole('button', { name: 'Duplicates' }))
      expect(deleteButton().disabled).toBe(true)
      expect(mergeButton().disabled).toBe(true)
      await actions.click(deleteButton())
      await actions.click(mergeButton())
      expect(vi.mocked(api.get).mock.calls.filter(([url]) => url === duplicatesPath)).toHaveLength(1)
      expect(confirm).not.toHaveBeenCalled()

      holdRefresh = true
      act(() => onlineManager.setOnline(true))
      await waitFor(() => expect(finishRefresh).toBeTypeOf('function'))
      expect(deleteButton().disabled).toBe(true)
      expect(mergeButton().disabled).toBe(true)
      await act(async () => finishRefresh?.())
      await waitFor(() => expect(deleteButton().disabled).toBe(false))

      const confirmedSubmit = await selectMerge()
      confirm.mockImplementationOnce(() => {
        onlineManager.setOnline(false)
        return true
      })
      await actions.click(confirmedSubmit)
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(api.post).not.toHaveBeenCalled()
      expect(api.delete).not.toHaveBeenCalled()

      act(() => onlineManager.setOnline(true))
      await waitFor(() => expect(deleteButton().disabled).toBe(false))
      expect(api.post).not.toHaveBeenCalled()
      expect(api.delete).not.toHaveBeenCalled()
    } finally {
      act(() => onlineManager.setOnline(true))
      confirm.mockRestore()
    }
  })

  it('ignores a late pre-disconnect read while reconnect is waiting for a paused mutation', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const actions = userEvent.setup()
    const respond = vi.mocked(api.get).getMockImplementation()!
    let duplicateRequests = 0
    let lateSignal: { aborted: boolean } | undefined
    let finishLate!: () => void
    let finishFresh!: () => void
    let finishMutation!: () => void
    const lateRead = new Promise<void>((resolve) => { finishLate = resolve })
    const freshRead = new Promise<void>((resolve) => { finishFresh = resolve })
    const resumedMutation = new Promise<void>((resolve) => { finishMutation = resolve })
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === duplicatesPath) {
        duplicateRequests += 1
        if (duplicateRequests === 2) {
          lateSignal = config?.signal
          await lateRead
        }
        if (duplicateRequests === 3) await freshRead
      }
      return respond(url, config)
    })

    let client!: QueryClient
    renderProductionSource((currentClient) => { client = currentClient })
    const deleteButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Delete card 30' })
    const mergeButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Merge cards' })
    const queuedAction = vi.fn(() => resumedMutation)
    const queryKey = [...sourceDuplicatesKey(source.id, author.id), 1]

    try {
      await actions.click(await screen.findByRole('button', { name: 'Duplicates' }))
      await screen.findByRole('region', { name: 'bank' })
      await actions.click(mergeButton())
      await actions.selectOptions(screen.getByLabelText('Card to keep'), '30')
      await actions.selectOptions(screen.getByLabelText('Translation to keep'), '31')
      const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Merge and delete' })
      expect(submit.matches(':disabled')).toBe(false)

      let refetch!: Promise<void>
      act(() => { refetch = client.refetchQueries({ queryKey, exact: true }) })
      await waitFor(() => expect(duplicateRequests).toBe(2))
      act(() => onlineManager.setOnline(false))
      const unrelated = client.getMutationCache().build(client, { networkMode: 'online', mutationFn: queuedAction })
      const queuedResult = unrelated.execute(undefined)
      await waitFor(() => expect(unrelated.state.isPaused).toBe(true))
      expect(queuedAction).not.toHaveBeenCalled()

      await act(async () => {
        finishLate()
        await refetch
      })
      act(() => onlineManager.setOnline(true))
      await waitFor(() => expect(queuedAction).toHaveBeenCalledOnce())
      expect(duplicateRequests).toBe(2)
      expect(deleteButton().disabled).toBe(true)
      expect(mergeButton().disabled).toBe(true)
      expect(submit.matches(':disabled')).toBe(true)
      await actions.click(deleteButton())
      fireEvent.submit(submit.form!)
      expect(confirm).not.toHaveBeenCalled()
      expect(lateSignal?.aborted).toBe(true)

      await act(async () => {
        finishMutation()
        await queuedResult
      })
      await waitFor(() => expect(duplicateRequests).toBe(3))
      expect(deleteButton().disabled).toBe(true)
      expect(submit.matches(':disabled')).toBe(true)
      await act(async () => { finishFresh() })
      await waitFor(() => expect(deleteButton().disabled).toBe(false))
      expect(mergeButton().disabled).toBe(false)
      expect(api.delete).not.toHaveBeenCalled()
      expect(api.post).not.toHaveBeenCalled()
    } finally {
      act(() => onlineManager.setOnline(true))
      finishLate()
      finishFresh()
      finishMutation()
      confirm.mockRestore()
    }
  })
})
