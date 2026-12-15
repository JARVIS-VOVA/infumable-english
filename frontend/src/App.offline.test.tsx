import { onlineManager, QueryClient, useQueryClient } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { useEffect } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { installReconnectReload } from 'src/lib/connection'
import { AppProviders } from 'src/providers/AppProviders'
import App from './App'

const authPath = '/api/v1/current_user'
const termPath = '/api/v1/terms/7'
const sourcePath = '/api/v1/sources/17'
const sourceTermsPath = `${sourcePath}/terms`
const translatePath = `${sourcePath}/translate`
const publicSourcesPath = '/api/v1/sources/public'
const account = { id: 1, username: 'Reader', translation_language: 'uk' }
const response = (config: InternalAxiosRequestConfig, data: unknown, status = 200, headers = {}) =>
  ({ config, data, status, statusText: '', headers })
const requestFailure = (config: InternalAxiosRequestConfig, status: number, data?: unknown, headers = {}) =>
  new AxiosError(`HTTP ${status}`, 'ERR_BAD_RESPONSE', config, undefined, response(config, data, status, headers))

const source = () => ({
  id: 17, title: 'Coastal vocabulary', user_id: account.id, terms_count: 1,
  learnt_count: 0,
})
const page = <T,>(data: T[]) => ({
  data, meta: { current_page: 1, total_pages: 1, total_count: data.length, per_page: 10 },
})
const sourceTerms = (meaning: string | null) => page([{ id: 7, source_id: 17, phrase: 'shore', meaning }])

const preserveAdapter = api.defaults.adapter
const originalAddress = window.location.href
const reloadPage = vi.fn(() => window.location.href)
let online: boolean

beforeEach(() => {
  online = true
  reloadPage.mockClear()
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
})

afterEach(() => {
  api.defaults.adapter = preserveAdapter
  window.history.replaceState(null, '', originalAddress)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  onlineManager.setOnline(true)
})

const changeConnection = (connected: boolean) =>
  act(async () => {
    online = connected
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  })

const ClearQueryClientOnUnmount = () => {
  const client = useQueryClient()
  useEffect(() => () => client.clear(), [client])
  return null
}

const renderApp = (path: string) => {
  const retryConnection = installReconnectReload(reloadPage)
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppProviders>
        <App retryConnection={retryConnection} />
        <ClearQueryClientOnUnmount />
      </AppProviders>
    </MemoryRouter>,
  )
}

it('keeps an offline launch idle and reloads its full address once when retry finds a connection', async () => {
  online = false
  const deepLink = '/terms?term_id=7#definition'
  window.history.replaceState(null, '', deepLink)
  const adapter = vi.fn<AxiosAdapter>(async (config) => response(config, account))
  api.defaults.adapter = adapter
  renderApp(deepLink)
  const user = userEvent.setup()

  const alert = screen.getByRole('alert')
  expect(within(alert).getByRole('heading', { name: 'No internet connection' })).toBeTruthy()
  expect(document.activeElement).toBe(alert.closest('main'))
  const retry = within(alert).getByRole('button', { name: 'Try again' })
  await user.click(retry)
  expect(within(alert).getByText(/Still offline/)).toBeTruthy()
  expect(adapter).not.toHaveBeenCalled()
  expect(reloadPage).not.toHaveBeenCalled()

  online = true
  await user.click(retry)
  await changeConnection(true)
  expect(reloadPage).toHaveBeenCalledExactlyOnceWith()
  expect(reloadPage.mock.results[0].value).toBe(new URL(deepLink, originalAddress).href)
  expect(onlineManager.isOnline()).toBe(false)
  expect(adapter).not.toHaveBeenCalled()
})

it('reloads on the browser event without resuming queued or newly dispatched writes in the old page', async () => {
  const adapter = vi.fn<AxiosAdapter>(async (config) => response(config, config.url === authPath
    ? account
    : { id: 7, phrase: 'shore', meaning: 'берег' }))
  api.defaults.adapter = adapter
  renderApp('/terms?term_id=7')
  await screen.findByRole('heading', { name: 'shore' })
  await changeConnection(true)
  expect(reloadPage).not.toHaveBeenCalled()

  const client = new QueryClient()
  client.mount()
  const attemptedWrite = vi.fn()
  const oldPageWrite = () => { void api.post(translatePath).catch(attemptedWrite) }
  window.addEventListener('online', oldPageWrite)
  try {
    await changeConnection(false)
    expect(screen.getByRole('heading', { name: 'No internet connection' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'shore' })).toBeNull()
    const pausedWrite = vi.fn()
    const mutation = client.getMutationCache().build(client, { mutationFn: pausedWrite, networkMode: 'online' })
    void mutation.execute(undefined)
    await waitFor(() => expect(mutation.state.isPaused).toBe(true))

    await changeConnection(true)
    await changeConnection(true)
    expect(reloadPage).toHaveBeenCalledExactlyOnceWith()
    expect(onlineManager.isOnline()).toBe(false)
    expect(mutation.state.isPaused).toBe(true)
    expect(pausedWrite).not.toHaveBeenCalled()
    expect(attemptedWrite).toHaveBeenCalled()
    expect(adapter.mock.calls.map(([config]) => [config.method, config.url])).toEqual([
      ['get', authPath], ['get', termPath], ['get', '/api/v1/ai_provider_keys'],
    ])
  } finally {
    window.removeEventListener('online', oldPageWrite)
    client.clear()
    client.unmount()
  }
})

it('reads the fresh server result on the new page without replaying an in-flight translation', async () => {
  let finishTranslation!: () => void
  const pending = new Promise<void>((resolve) => { finishTranslation = resolve })
  let serverMeaning: string | null = null
  const adapter = vi.fn<AxiosAdapter>(async (config) => {
    switch (config.url) {
      case authPath: return response(config, account)
      case sourcePath: return response(config, source())
      case sourceTermsPath: return response(config, sourceTerms(serverMeaning))
      case '/api/v1/ai_provider_keys': return response(config, [{ id: 1, provider: 'groq', name: 'Key 1', defaultModel: 'openai/gpt-oss-20b', connected: true }])
      case `${sourcePath}/translation_cost_estimate`: return response(config, { estimate: null })
      case translatePath:
        await pending
        return response(config, { results: [] })
      default: throw new Error(`Unexpected request to ${config.url}`)
    }
  })
  api.defaults.adapter = adapter
  const original = renderApp('/sources/17')
  const user = userEvent.setup()
  await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: shore' }))
  await user.selectOptions(await screen.findByLabelText('Translation key'), '1')
  await user.click(screen.getByRole('button', { name: 'Translate' }))
  await screen.findByText('Translating…')
  const writes = () => adapter.mock.calls.filter(([config]) => config.method !== 'get')
  expect(writes()).toHaveLength(1)

  await changeConnection(false)
  await changeConnection(true)
  expect(reloadPage).toHaveBeenCalledOnce()
  expect(writes()).toHaveLength(1)
  original.unmount()
  await act(async () => {
    serverMeaning = 'узбережжя'
    finishTranslation()
  })
  renderApp('/sources/17')
  await screen.findByText('узбережжя')
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select for translation: shore' }).checked).toBe(false)
  expect(writes()).toHaveLength(1)
})

it.each(['an HTTP failure', 'a proxy fallback page'])('offers a session retry after %s on an online document', async (failure) => {
  const adapter = vi.fn<AxiosAdapter>(async (config) => {
    if (failure === 'an HTTP failure') throw requestFailure(config, 503)
    return response(config, '<html>Service unavailable</html>')
  })
  api.defaults.adapter = adapter
  renderApp('/terms?term_id=7')

  await screen.findByRole('heading', { name: 'Could not check your session' })
  expect(screen.queryByRole('heading', { name: 'No internet connection' })).toBeNull()
  adapter.mockImplementation(async (config) => response(config, config.url === authPath
    ? account
    : { id: 7, phrase: 'shore', meaning: 'берег' }))

  await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByRole('heading', { name: 'shore' })
  expect(reloadPage).not.toHaveBeenCalled()
})

it('offers a session retry when the online document exceeds its session-read timeout', async () => {
  const adapter = vi.fn<AxiosAdapter>(async (config) => new Promise((_, reject) => {
    if (config.timeout) setTimeout(() => reject(new AxiosError('Session request timed out', 'ECONNABORTED', config)), config.timeout)
  }))
  api.defaults.adapter = adapter
  vi.useFakeTimers()
  try {
    renderApp('/terms?term_id=7')
    await act(async () => { await vi.advanceTimersByTimeAsync(10_100) })
    expect(screen.getByRole('heading', { name: 'Could not check your session' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(adapter).toHaveBeenCalledOnce()
    expect(reloadPage).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('times out a stalled Public Sources read after reloading and retries the list explicitly', async () => {
  let stall = false
  let stalledRead: InternalAxiosRequestConfig | undefined
  const adapter = vi.fn<AxiosAdapter>(async (config) => {
    if (config.url === authPath) return response(config, account)
    if (config.url !== publicSourcesPath) throw new Error(`Unexpected request to ${config.url}`)
    if (stall) {
      stalledRead = config
      return new Promise(() => {})
    }
    return response(config, page([source()]))
  })
  api.defaults.adapter = adapter
  const previous = renderApp('/sources/public')
  await screen.findByRole('link', { name: 'Coastal vocabulary' })
  await changeConnection(false)
  await changeConnection(true)
  expect(reloadPage).toHaveBeenCalledOnce()
  previous.unmount()

  stall = true
  vi.useFakeTimers()
  try {
    renderApp('/sources/public')
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(screen.getByText('Loading sources…')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(10_100) })
    expect(stalledRead?.signal?.aborted).toBe(true)
    expect(screen.getByRole('heading', { name: 'Could not load public sources' })).toBeTruthy()
    expect(screen.getByText('The app server could not load public sources.')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Coastal vocabulary' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'No internet connection' })).toBeNull()
  } finally {
    vi.useRealTimers()
  }

  stall = false
  await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByRole('link', { name: 'Coastal vocabulary' })
  expect(adapter.mock.calls.filter(([config]) => config.url === publicSourcesPath)).toHaveLength(3)
  expect(adapter.mock.calls.every(([config]) => config.method === 'get')).toBe(true)
  expect(reloadPage).toHaveBeenCalledOnce()
})

it.each([
  { failure: 'an HTML proxy fallback', payload: '<html>Proxy fallback</html>', contentType: 'text/html' },
  { failure: 'invalid entries', payload: page([null]), contentType: 'application/json' },
  { failure: 'invalid pagination', payload: { data: [], meta: { current_page: 1, total_pages: 'unknown' } }, contentType: 'application/json' },
])('offers retry for $failure and accepts an empty Public Sources page on retry', async ({ payload, contentType }) => {
  let fail = true
  const adapter = vi.fn<AxiosAdapter>(async (config) => {
    if (config.url === authPath) return response(config, account)
    if (config.url !== publicSourcesPath) throw new Error(`Unexpected request to ${config.url}`)
    return fail ? response(config, payload, 200, { 'content-type': contentType }) : response(config, page([]))
  })
  api.defaults.adapter = adapter
  renderApp('/sources/public')

  const error = await screen.findByRole('alert')
  expect(within(error).getByText('The app server could not load public sources.')).toBeTruthy()
  expect(screen.queryByText('No public sources yet.')).toBeNull()
  expect(screen.queryByRole('heading', { name: 'No internet connection' })).toBeNull()
  fail = false
  await userEvent.setup().click(within(error).getByRole('button', { name: 'Try again' }))

  await screen.findByText('No public sources yet.')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(adapter.mock.calls.filter(([config]) => config.url === publicSourcesPath)).toHaveLength(2)
  expect(reloadPage).not.toHaveBeenCalled()
})

it.each([
  { path: '/sources/17', endpoint: sourcePath, error: 'Could not load source' },
  { path: '/sources/17', endpoint: sourceTermsPath, error: 'Could not load terms' },
  { path: '/sources/17?term_id=7', endpoint: termPath, error: 'Could not load card' },
])('keeps an explicit retry when a new document gets HTML from $endpoint', async ({ path, endpoint, error }) => {
  let fail = true
  api.defaults.adapter = async (config) => {
    if (config.url === authPath) return response(config, account)
    if (fail && config.url === endpoint) return response(config, '<html>Proxy fallback</html>', 200, { 'content-type': 'text/html' })
    if (config.url === sourcePath) return response(config, source())
    if (config.url === sourceTermsPath) return response(config, sourceTerms('берег'))
    if (config.url === termPath) return response(config, sourceTerms('берег').data[0])
    throw new Error(`Unexpected request to ${config.url}`)
  }
  renderApp(path)
  await screen.findByRole('heading', { name: error })
  expect(screen.queryByRole('heading', { name: 'No internet connection' })).toBeNull()

  fail = false
  await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByText('берег')
  expect(reloadPage).not.toHaveBeenCalled()
})

it.each([
  { name: 'online transport failure' },
  { name: 'Rails failure', status: 500, payload: { status: 500, error: 'Internal Server Error' } },
  { name: 'proxy error page', status: 502, payload: '<html>Bad gateway</html>' },
  { name: 'JSON proxy error', status: 503, payload: { errors: ['Upstream connection closed'] } },
  { name: 'JSON proxy error that names a provider', status: 503, payload: { errors: ['Groq could not be reached. Try translating again.'] } },
  { name: 'unmarked proxy rate limit', status: 429, payload: { errors: ['Groq rate limit reached.'] } },
  { name: 'unmarked proxy conflict', status: 409, payload: { errors: ['A selected card changed. Review the current words and select them again.'] } },
  { name: 'unmarked access response', status: 403, payload: { error: 'Groq refused the request.' }, expected: 'Could not access this source to translate. Reload the source and try again.' },
  { name: 'proxy fallback page', status: 200, payload: '<html>Service unavailable</html>' },
  { name: 'null translation result', status: 200, payload: { results: [null] } },
  { name: 'missing translation outcome', status: 200, payload: { results: [{ id: 7, card: null }] } },
  { name: 'unknown translation outcome', status: 200, payload: { results: [{ id: 7, outcome: 'unknown', card: null }] } },
  { name: 'missing card in an applied translation', status: 200, payload: { results: [{ id: 7, outcome: 'applied', card: null }] } },
  { name: 'missing card in a failed translation', status: 200, payload: { results: [{ id: 7, outcome: 'failed', card: null }] } },
  { name: 'Groq failure', status: 503, provider: 'groq', message: 'Groq could not be reached. Try translating again.' },
  { name: 'OpenRouter failure', status: 502, provider: 'openrouter', message: 'OpenRouter returned an unreadable translation response.' },
  { name: 'Groq rate limit', status: 429, message: 'Groq rate limit reached. Try again when the limit resets.' },
  { name: 'Rails validation error', status: 422, kind: 'request', message: 'Set a target language for this source before translating.' },
  { name: 'Rails conflict', status: 409, kind: 'request', message: 'A selected card changed. Review the current words and select them again.' },
])('reports a $name through the Translate UI while online', async ({ status, payload, provider = 'groq', message, kind = 'provider', expected }) => {
  api.defaults.adapter = async (config) => {
    switch (config.url) {
      case authPath: return response(config, account)
      case sourcePath: return response(config, source())
      case sourceTermsPath: return response(config, sourceTerms(null))
      case '/api/v1/ai_provider_keys': return response(config, [{ id: 1, provider, name: 'Key 1', defaultModel: 'openai/gpt-oss-20b', connected: true }])
      case `${sourcePath}/translation_cost_estimate`: return response(config, { estimate: null })
      case translatePath: {
        if (status === 200) return response(config, payload)
        if (status !== undefined) {
          throw requestFailure(config, status, message ? { errors: [message] } : payload, message ? { 'translation-error': kind } : {})
        }
        throw new AxiosError('Network error', 'ERR_NETWORK', config)
      }
      default: throw new Error(`Unexpected request to ${config.url}`)
    }
  }
  renderApp('/sources/17')

  const user = userEvent.setup()
  const selection = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Select for translation: shore' })
  await user.click(selection)
  await user.selectOptions(await screen.findByLabelText('Translation key'), '1')
  await user.click(screen.getByRole('button', { name: 'Translate' }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    expected ?? message ?? 'Could not confirm the translation with the app server. Use Translate to try again.',
  )
  expect(selection.checked).toBe(true)
  expect(screen.queryByText(/\d+ translated/)).toBeNull()
  expect(screen.queryByRole('heading', { name: 'No internet connection' })).toBeNull()
})

it.each([
  { problem: 'a card belongs to another source', invalidRows: [{ outcome: 'skipped', card: { source_id: 999 } }] },
  { problem: 'an applied result has a blank meaning', renameSkipped: true, invalidRows: [{ outcome: 'applied', card: {
    phrase: 'Riverbank', meaning: '',
  } }] },
  { problem: 'a failed result has a non-string phrase', invalidRows: [{ outcome: 'failed', card: { phrase: false } }] },
  { problem: 'a result is missing for a selected card', invalidRows: [] },
])('rejects a batch when $problem before showing or caching a valid row', async ({ invalidRows, renameSkipped }) => {
  const first = sourceTerms(null).data[0]
  const second = { ...first, id: 8, phrase: 'river' }
  const skippedCard = renameSkipped ? { ...first, phrase: 'coast', meaning: 'Manual correction' } : null
  let releaseRead!: () => void
  const refresh = new Promise<void>((resolve) => { releaseRead = resolve })
  let posts = 0
  api.defaults.adapter = async (config) => {
    switch (config.url) {
      case authPath: return response(config, account)
      case sourcePath: return response(config, { ...source(), terms_count: 2 })
      case sourceTermsPath:
        if (posts) await refresh
        return response(config, page([first, second]))
      case '/api/v1/ai_provider_keys': return response(config, [{ id: 1, provider: 'groq', name: 'Key 1', defaultModel: 'openai/gpt-oss-20b', connected: true }])
      case `${sourcePath}/translation_cost_estimate`: return response(config, { estimate: null })
      case translatePath:
        posts += 1
        if (posts === 3) return response(config, { results: [] })
        return response(config, { results: posts === 1 ? [
          { id: first.id, outcome: 'applied', card: { ...first, meaning: 'Partial translation' } },
          ...invalidRows.map(({ outcome, card }) => ({ id: second.id, outcome, card: { ...second, ...card } })),
        ] : [
          { id: first.id, outcome: 'skipped', card: skippedCard },
          { id: second.id, outcome: 'failed', card: second },
        ] })
      default: throw new Error(`Unexpected request to ${config.url}`)
    }
  }
  renderApp('/sources/17')

  try {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'Select for translation: shore' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select for translation: river' }))
    await user.selectOptions(await screen.findByLabelText('Translation key'), '1')
    const translate = screen.getByRole('button', { name: 'Translate' })
    await user.click(translate)

    expect((await screen.findByRole('alert')).textContent).toBe('Could not confirm the translation with the app server. Use Translate to try again.')
    expect(screen.queryByText('Partial translation')).toBeNull()
    expect(screen.queryByText('Incorrect definition')).toBeNull()
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select for translation: river' }).checked).toBe(true)
    expect(screen.queryByText(/\d+ translated/)).toBeNull()
    expect(posts).toBe(1)

    await user.click(translate)
    await screen.findByText('0 translated, 1 skipped (already translated or changed), 1 without a usable result.')
    if (renameSkipped) expect(screen.getByText('Manual correction')).toBeTruthy()
    expect(posts).toBe(2)

    await user.click(translate)
    await waitFor(() => expect(screen.queryByText('Translating…')).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/\d+ translated/)).toBeNull()
    expect(posts).toBe(3)
  } finally {
    await act(async () => { releaseRead() })
  }
})
