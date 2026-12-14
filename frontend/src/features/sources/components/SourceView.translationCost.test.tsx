import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError } from 'axios'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import type { TranslationSelectionCard } from '../api/translateSourceSelection'
import type { SourceDetails, SourceTerm } from '../types'
import SourceView from './SourceView'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }))
vi.mock('src/features/shared/components/BaseLayout', () => ({
  BaseLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}))

const owner = { id: 1, username: 'owner', translationLanguage: 'uk' }
const source: SourceDetails = {
  id: 10, title: 'Dictionary', userId: owner.id,
  termsCount: 2, learntCount: 0, unlearntCount: 2,
}
const terms: SourceTerm[] = [
  { id: 11, phrase: 'Bank', meaning: null, sourceId: source.id},
  { id: 12, phrase: 'Bend over backwards', meaning: null, sourceId: source.id},
]
const sourcePath = `/sources/${source.id}`
const estimatePath = `/api/v1${sourcePath}/translation_cost_estimate`
const unavailable = 'Translation cost estimate unavailable.'
type EstimateParams = {
  expectedUserId: number
  model: string
  providerKeyId: number
  termIds: number[]
}

const quote = (
  cards: TranslationSelectionCard[], textOnlyUsd: number, route: string | null = null, validForMs = 300_000,
) => ({
  data: {
    model: 'openai/gpt-oss-20b',
    route,
    estimate: { targetLanguage: 'uk', cards, textOnlyUsd, atOutputLimitUsd: 0.00124, validForMs },
  },
})

const renderSource = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnMount: false, staleTime: 300_000 } },
  })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[sourcePath]}>
        <Routes><Route path="/sources/:id" element={<SourceView />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.get).mockImplementation(async (url) => {
    switch (url) {
      case '/api/v1/current_user': return { data: owner }
      case '/api/v1/ai_provider_keys':
        return { data: [{ id: 1, provider: 'groq', name: 'Key 1', defaultModel: 'openai/gpt-oss-20b', connected: true }, { id: 2, provider: 'openrouter', name: 'Key 2', defaultModel: 'openai/gpt-oss-20b', connected: true }] }
      case `/api/v1${sourcePath}`: return { data: source }
      case `/api/v1${sourcePath}/terms`:
        return { data: { data: terms, meta: { currentPage: 1, totalPages: 1, totalCount: 2, perPage: 20 } } }
      default: throw new Error(`Unexpected request to ${url}`)
    }
  })
  vi.mocked(api.post).mockResolvedValue({ data: { results: [] } })
})

it('updates with the selected cards and provider while Translate remains available during the lookup', async () => {
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  let finishOpenRouter!: () => void
  const openRouter = new Promise<void>((resolve) => { finishOpenRouter = resolve })
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url !== estimatePath) return otherReads(url, config)

    const { providerKeyId, termIds } = config?.params as EstimateParams
    const cards = terms.filter(({ id }) => termIds.includes(id))
    if (providerKeyId === 2) {
      await openRouter
      return quote(cards, 0.000052, 'groq')
    }
    return quote(cards, cards.length === 1 ? 0.000021 : 0.000034)
  })

  renderSource()
  const user = userEvent.setup()
  await user.selectOptions(await screen.findByLabelText('Translation key'), '1')
  await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: Bank' }))
  expect(await screen.findByText('Estimated cost $0.000021–$0.00124 USD')).toBeTruthy()
  await user.click(screen.getByRole('checkbox', { name: 'Select for translation: Bend over backwards' }))
  expect(await screen.findByText('Estimated cost $0.000034–$0.00124 USD')).toBeTruthy()
  await user.selectOptions(screen.getByLabelText('Translation key'), '2')
  expect(await screen.findByText('Estimating translation cost…')).toBeTruthy()
  expect(screen.queryByText('Estimated cost $0.000034–$0.00124 USD')).toBeNull()
  expect(api.get).toHaveBeenCalledWith(estimatePath, expect.objectContaining({
    params: { expectedUserId: owner.id, providerKeyId: 2, model: 'openai/gpt-oss-20b', termIds: [11, 12] },
  }))
  expect(api.post).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: 'Translate' }))
  expect(api.post).toHaveBeenCalledExactlyOnceWith(`/api/v1${sourcePath}/translate`, {
    expectedUserId: owner.id, providerKeyId: 2, model: 'openai/gpt-oss-20b',
    cards: terms.map(({ id, phrase }) => ({ id, phrase })),
  })

  finishOpenRouter()
  expect(await screen.findByText('Estimated cost $0.000052–$0.00124 USD')).toBeTruthy()
  expect(screen.getByText('Route groq')).toBeTruthy()
  expect((screen.getByLabelText('Model') as HTMLSelectElement).value).toBe('openai/gpt-oss-20b')

  await user.click(screen.getByRole('button', { name: 'Clear selection' }))
  expect(screen.queryByText(/Estimated cost/)).toBeNull()
})

it('hides expired pricing and pricing for a different saved phrase without retrying automatically', async () => {
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  const estimates = vi.fn()
    .mockResolvedValueOnce(quote([terms[0]], 0.000021, null, 250))
    .mockResolvedValueOnce(quote([terms[0], { ...terms[1], phrase: 'A changed phrase' }], 0.000034))
  vi.mocked(api.get).mockImplementation((url, config) => url === estimatePath ? estimates() : otherReads(url, config))

  renderSource()
  const user = userEvent.setup()
  await user.selectOptions(await screen.findByLabelText('Translation key'), '1')
  await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: Bank' }))
  expect(await screen.findByText('Estimated cost $0.000021–$0.00124 USD')).toBeTruthy()
  expect(await screen.findByText(unavailable)).toBeTruthy()
  expect(estimates).toHaveBeenCalledTimes(1)

  await user.click(screen.getByRole('checkbox', { name: 'Select for translation: Bend over backwards' }))
  expect(await screen.findByText(unavailable)).toBeTruthy()
  expect(screen.queryByText(/Estimated cost/)).toBeNull()
  expect(estimates).toHaveBeenCalledTimes(2)
  expect(api.post).not.toHaveBeenCalled()
})

it('retries the current estimate when its shared rate refresh is busy and sends Translate only once', async () => {
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  let finishRetry!: () => void
  const retry = new Promise<void>((resolve) => { finishRetry = resolve })
  const estimates = vi.fn()
    .mockResolvedValueOnce({ status: 202, data: { estimate: null } })
    .mockImplementationOnce(async () => { await retry; return quote([terms[0]], 0.000052, 'groq') })
  vi.mocked(api.get).mockImplementation((url, config) => {
    if (url !== estimatePath) return otherReads(url, config)
    const params = config?.params as EstimateParams | undefined
    return params?.providerKeyId === 2 ? estimates(params) : Promise.resolve(quote([terms[0]], 0.000021))
  })

  renderSource()
  const user = userEvent.setup()
  await user.selectOptions(await screen.findByLabelText('Translation key'), '1')
  await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: Bank' }))
  await user.selectOptions(await screen.findByLabelText('Translation key'), '2')
  expect(await screen.findByText('Estimating translation cost…')).toBeTruthy()

  await user.click(screen.getByRole('button', { name: 'Translate' }))
  expect(api.post).toHaveBeenCalledExactlyOnceWith(`/api/v1${sourcePath}/translate`, {
    expectedUserId: owner.id, providerKeyId: 2, model: 'openai/gpt-oss-20b', cards: [{ id: 11, phrase: 'Bank' }],
  })
  finishRetry()

  expect(await screen.findByText('Estimated cost $0.000052–$0.00124 USD')).toBeTruthy()
  const estimateParams = { expectedUserId: owner.id, providerKeyId: 2, model: 'openai/gpt-oss-20b', termIds: [11] }
  expect(estimates.mock.calls).toEqual([[estimateParams], [estimateParams]])
  expect(api.post).toHaveBeenCalledTimes(1)
})

it('uses a short timeout for estimates and leaves Translate available after a timeout', async () => {
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  const estimates = vi.fn().mockRejectedValue(new AxiosError('Estimate timed out', AxiosError.ECONNABORTED))
  vi.mocked(api.get).mockImplementation((url, config) => url === estimatePath ? estimates(config) : otherReads(url, config))

  renderSource()
  const user = userEvent.setup()
  await user.selectOptions(await screen.findByLabelText('Translation key'), '1')
  await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: Bank' }))
  expect(await screen.findByText(unavailable)).toBeTruthy()
  expect(estimates).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    timeout: 8_000,
    signal: expect.any(AbortSignal),
  }))
  expect(api.post).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: 'Translate' }))
  expect(api.post).toHaveBeenCalledExactlyOnceWith(`/api/v1${sourcePath}/translate`, {
    expectedUserId: owner.id, providerKeyId: 1, model: 'openai/gpt-oss-20b', cards: [{ id: 11, phrase: 'Bank' }],
  })
})

it('shows unavailable when the quote lifetime elapses while the response is in flight', async () => {
  const otherReads = vi.mocked(api.get).getMockImplementation()!
  let finishRequest!: () => void
  const delayedResponse = new Promise<void>((resolve) => { finishRequest = resolve })
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url !== estimatePath) return otherReads(url, config)
    await delayedResponse
    return quote([terms[0]], 0.000021, null, 3000)
  })

  const now = performance.now.bind(performance)
  let elapsed = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + elapsed)
  try {
    renderSource()
    const user = userEvent.setup()
    await user.selectOptions(await screen.findByLabelText('Translation key'), '1')
    await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: Bank' }))
    expect(await screen.findByText('Estimating translation cost…')).toBeTruthy()

    elapsed = 3500
    finishRequest()
    expect(await screen.findByText(unavailable)).toBeTruthy()
    expect(screen.queryByText(/Estimated cost/)).toBeNull()
  } finally {
    finishRequest()
    clock.mockRestore()
  }
})
