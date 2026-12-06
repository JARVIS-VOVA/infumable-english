import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const script = readFileSync(new NodeURL('../public/sw.js', import.meta.url), 'utf8')
const origin = 'https://words.example'
const apiBase = 'https://api.example/'
const presentation = 'b3d292cd-79fe-422f-9300-46bc5131ec4d'
const reviewPath = `/terms?term_id=7&push_review=${presentation}`
const reviewSignIn = `/login?term_id=7&push_review=${presentation}`
const proof = { endpoint: 'https://push.example/device', keys: { p256dh: 'public-key', auth: 'secret' } }

type NotificationEvent = {
  action: string
  notification: { data: object; close: () => void }
  waitUntil: (request: Promise<unknown>) => void
}

type PushEvent = {
  data: { json: () => object }
  waitUntil: (request: Promise<unknown>) => void
}

type NavigationRequest = { url: string; mode: string; method: string; destination: string; signal: AbortSignal }
type FetchEvent = {
  request: NavigationRequest
  respondWith: (response: Promise<Response>) => void
}

type WorkerListener =
  | ['notificationclick' | 'notificationclose', (event: NotificationEvent) => void]
  | ['push', (event: PushEvent) => void]
  | ['fetch', (event: FetchEvent) => void]
  | ['activate', (event: { waitUntil: (completion: Promise<void>) => void }) => void]

function loadWorker(configured = true) {
  let onClick: (event: NotificationEvent) => void
  let onClose: ((event: NotificationEvent) => void) | undefined
  let onPush: (event: PushEvent) => void
  let onFetch: (event: FetchEvent) => void
  let onActivate: (event: { waitUntil: (completion: Promise<void>) => void }) => void
  const navigator = { onLine: true }
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ card: { id: 7 } }) })
  const openWindow = vi.fn()
  const claim = vi.fn().mockResolvedValue(undefined)
  const matchAll = vi.fn().mockResolvedValue([])
  const close = vi.fn()
  const getSubscription = vi.fn().mockResolvedValue({ toJSON: () => proof })
  const showNotification = vi.fn().mockResolvedValue(undefined)
  const href = configured ? `${origin}/sw.js?api_base=${encodeURIComponent(apiBase)}` : `${origin}/sw.js`

  runInNewContext(script, {
    self: {
      navigator,
      location: { origin, href },
      addEventListener: (...[type, callback]: WorkerListener) => {
        if (type === 'notificationclick') onClick = callback
        if (type === 'notificationclose') onClose = callback
        if (type === 'push') onPush = callback
        if (type === 'fetch') onFetch = callback
        if (type === 'activate') onActivate = callback
      },
      clients: { openWindow, matchAll, claim },
      registration: { pushManager: { getSubscription }, showNotification },
    },
    fetch, URL: NodeURL, Response, AbortController, setTimeout, clearTimeout,
  })

  function click(action: string, data: object) {
    let completion: Promise<unknown>
    onClick({ action, notification: { data, close }, waitUntil: (request) => { completion = request } })
    return completion!
  }

  function dismiss(data: object) {
    let completion: Promise<unknown> | undefined
    onClose?.({ action: '', notification: { data, close }, waitUntil: (request) => { completion = request } })
    return completion
  }

  function receivePush(payload: object) {
    let completion: Promise<unknown>
    onPush({ data: { json: () => payload }, waitUntil: (request) => { completion = request } })
    return completion!
  }

  function activate() {
    let completion: Promise<void> | undefined
    onActivate({ waitUntil: (request) => { completion = request } })
    return completion
  }

  function navigate(path: string, options: Partial<NavigationRequest> = {}) {
    const request = {
      url: new NodeURL(path, origin).href,
      mode: 'navigate',
      method: 'GET',
      destination: 'document',
      signal: new AbortController().signal,
      ...options,
    }
    let response: Promise<Response> | undefined
    onFetch({ request, respondWith: (result) => { response = result } })
    return response
  }

  return { click, dismiss, receivePush, navigate, activate, claim, navigator, fetch, close, getSubscription, openWindow, matchAll, showNotification }
}

describe('document navigation', () => {
  it('starts controlling the first online visit once active', async () => {
    const worker = loadWorker()
    await worker.activate()
    expect(worker.claim).toHaveBeenCalledOnce()
  })

  it.each(['/', reviewPath])('offers a same-address retry for an offline launch at %s', async (path) => {
    const worker = loadWorker()
    worker.navigator.onLine = false
    worker.fetch.mockRejectedValueOnce(new TypeError('network unavailable'))

    const fallback = (await worker.navigate(path))!
    const html = await fallback.text()
    expect(fallback.status).toBe(503)
    expect(fallback.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(fallback.headers.get('cache-control')).toBe('no-store')
    expect(html).toContain('<h1>No internet connection</h1>')
    const retry = html.match(/<a href="([^"]*)">Try again<\/a>/)?.[1]
    expect(retry).toBeDefined()

    const url = new NodeURL(retry!, new NodeURL(path, origin)).href
    const live = new Response('server document')
    worker.fetch.mockResolvedValueOnce(live)
    expect(await worker.navigate(url)).toBe(live)
    expect(worker.fetch.mock.calls.map(([request]) => request.url)).toEqual([origin + path, origin + path])
  })

  it.each([
    { scenario: 'after the page starts offline', onlineAtStart: false, onlineAtFailure: false, onlineAtLoad: false },
    { scenario: 'when connectivity returns before the script runs', onlineAtStart: false, onlineAtFailure: false, onlineAtLoad: true },
    { scenario: 'when connectivity returns before the navigation fails', onlineAtStart: false, onlineAtFailure: true, onlineAtLoad: true },
    { scenario: 'after the navigation loses connectivity', onlineAtStart: true, onlineAtFailure: false, onlineAtLoad: false },
    { scenario: 'after a new disconnect on the backend error page', onlineAtStart: true, onlineAtFailure: true, onlineAtLoad: true },
  ])('reloads the fallback document once $scenario', async ({ onlineAtStart, onlineAtFailure, onlineAtLoad }) => {
    const worker = loadWorker()
    worker.navigator.onLine = onlineAtStart
    let rejectFetch!: (error: Error) => void
    worker.fetch.mockReturnValueOnce(new Promise<Response>((_, reject) => { rejectFetch = reject }))
    const navigation = worker.navigate(reviewPath)!
    worker.navigator.onLine = onlineAtFailure
    rejectFetch(new TypeError('network unavailable'))
    const fallback = await navigation
    const html = await fallback.text()
    const fallbackScript = html.match(/<script>([\s\S]+?)<\/script>/)?.[1]
    expect(fallbackScript).toBeDefined()

    const page = new EventTarget()
    const navigator = { onLine: onlineAtLoad }
    const reload = vi.fn()
    runInNewContext(fallbackScript!, {
      navigator,
      window: { addEventListener: page.addEventListener.bind(page), location: { reload } },
    })
    const navigationWasOffline = !onlineAtStart || !onlineAtFailure
    if (onlineAtLoad && navigationWasOffline) expect(reload).toHaveBeenCalledExactlyOnceWith()
    else expect(reload).not.toHaveBeenCalled()
    if (!navigationWasOffline) {
      page.dispatchEvent(new Event('online'))
      expect(reload).not.toHaveBeenCalled()
      navigator.onLine = false
      page.dispatchEvent(new Event('offline'))
    }
    navigator.onLine = true
    page.dispatchEvent(new Event('online'))
    page.dispatchEvent(new Event('online'))
    expect(reload).toHaveBeenCalledExactlyOnceWith()
    expect(worker.fetch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: origin + reviewPath }), { cache: 'no-store' })
  })

  it.each([302, 404, 503])('passes through a real HTTP %i response', async (status) => {
    const worker = loadWorker()
    const serverResponse = new Response(null, { status })
    worker.fetch.mockResolvedValueOnce(serverResponse)
    expect(await worker.navigate('/sources/7/practice')).toBe(serverResponse)
  })

  it('describes an unreachable frontend without declaring the browser offline', async () => {
    const worker = loadWorker()
    worker.fetch.mockRejectedValueOnce(new TypeError('network unavailable'))
    expect(await (await worker.navigate('/'))?.text()).toContain('<h1>Could not reach Infumable English</h1>')
  })

  it('lets aborts, API requests, resources, and non-GET or cross-origin navigation pass through', async () => {
    const worker = loadWorker()
    expect(worker.navigate('/api/v1/current_user')).toBeUndefined()
    expect(worker.navigate('/assets/index.js', { mode: 'cors', destination: 'script' })).toBeUndefined()
    expect(worker.navigate('/', { destination: 'iframe' })).toBeUndefined()
    expect(worker.navigate('/', { method: 'POST' })).toBeUndefined()
    expect(worker.navigate('https://other.example/')).toBeUndefined()
    expect(worker.fetch).not.toHaveBeenCalled()

    const aborted = new Error('navigation cancelled')
    worker.fetch.mockRejectedValueOnce(aborted)
    await expect(worker.navigate('/', { signal: AbortSignal.abort() })).rejects.toBe(aborted)
  })
})

it('displays the word and passes both review actions to the browser without submitting an answer', async () => {
  const worker = loadWorker()
  const actions = [{ action: 'remember', title: 'Remember' }, { action: 'forgot', title: 'Forgot' }]

  await worker.receivePush({ title: 'Infumable English', body: 'bridge', url: reviewPath, actions })

  expect(worker.showNotification).toHaveBeenCalledWith('Infumable English', expect.objectContaining({
    body: 'bridge', actions, data: { url: reviewPath },
  }))
  expect(worker.fetch).not.toHaveBeenCalled()
})

it('leaves the review unanswered and the app closed when the notification is dismissed', async () => {
  const worker = loadWorker()

  await worker.dismiss({ url: reviewPath })

  expect(worker.matchAll).not.toHaveBeenCalled()
  expect(worker.openWindow).not.toHaveBeenCalled()
  expect(worker.fetch).not.toHaveBeenCalled()
})

describe('notification clicks', () => {
  it.each([
    ['/terms?term_id=7', ''],
    ['/terms?term_id=7', 'mark-learnt'],
    ['/terms?mark_learnt_term_id=7', ''],
  ])('opens the old link %s without grading on action "%s"', async (path, action) => {
    const worker = loadWorker()

    await worker.click(action, { url: path, termId: 7 })

    expect(worker.close).toHaveBeenCalledOnce()
    expect(worker.openWindow).toHaveBeenCalledExactlyOnceWith(`${origin}${path}`)
    expect(worker.fetch).not.toHaveBeenCalled()
  })

  it('checks the server session again in an already-open review without submitting a body click', async () => {
    const worker = loadWorker()
    const focus = vi.fn()
    const navigate = vi.fn().mockResolvedValue({ focus })
    const recentNavigate = vi.fn()
    worker.matchAll.mockResolvedValue([
      { url: `${origin}/settings`, navigate: recentNavigate, frameType: 'top-level' },
      { url: origin + reviewPath, navigate, frameType: 'top-level' },
    ])

    await worker.click('', { url: reviewPath })

    expect(navigate).toHaveBeenCalledExactlyOnceWith(origin + reviewSignIn)
    expect(recentNavigate).not.toHaveBeenCalled()
    expect(focus).toHaveBeenCalledOnce()
    expect(worker.openWindow).not.toHaveBeenCalled()
    expect(worker.fetch).not.toHaveBeenCalled()
  })

  it('opens a new window only when there is no suitable app window for a review', async () => {
    const worker = loadWorker()
    const navigate = vi.fn()
    worker.matchAll.mockResolvedValue([
      { url: 'https://other.example/settings', navigate, frameType: 'top-level' },
      { url: `${origin}/terms?term_id=8`, navigate, frameType: 'nested' },
      { url: `${origin}/api/v1/current_user`, navigate, frameType: 'top-level' },
    ])

    await worker.click('', { url: reviewPath })

    expect(worker.close).toHaveBeenCalledOnce()
    expect(worker.openWindow).toHaveBeenCalledExactlyOnceWith(origin + reviewSignIn)
    expect(navigate).not.toHaveBeenCalled()
    expect(worker.fetch).not.toHaveBeenCalled()
  })

  it.each(['', 'forgot'])('reuses the most recent navigable app window on another route for action "%s"', async (action) => {
    const worker = loadWorker()
    const focus = vi.fn()
    const stale = vi.fn().mockResolvedValue(null)
    const recent = vi.fn().mockResolvedValue({ focus })
    const older = vi.fn()
    worker.matchAll.mockResolvedValue([
      { url: `${origin}/sources/7/practice`, frameType: 'top-level', navigate: stale },
      { url: `${origin}/index.html`, frameType: 'top-level', navigate: recent },
      { url: `${origin}/settings`, frameType: 'top-level', navigate: older },
    ])
    if (action) worker.fetch.mockResolvedValueOnce({ status: 401 })
      .mockResolvedValueOnce({ status: 200, json: async () => ({ authenticated: false }) })

    await worker.click(action, { url: reviewPath })

    expect(stale).toHaveBeenCalledExactlyOnceWith(origin + reviewSignIn)
    expect(recent).toHaveBeenCalledExactlyOnceWith(origin + reviewSignIn)
    expect(focus).toHaveBeenCalledOnce()
    expect(older).not.toHaveBeenCalled()
    expect(worker.openWindow).not.toHaveBeenCalled()
    expect(worker.fetch).toHaveBeenCalledTimes(action ? 2 : 0)
  })

  it('offers a body-click fallback that still checks the session and returns to the exact card', async () => {
    const worker = loadWorker()
    worker.openWindow.mockRejectedValueOnce(new Error('window could not open'))

    await worker.click('', { url: reviewPath })

    const data = { url: origin + reviewPath }
    expect(worker.showNotification).toHaveBeenCalledWith('Open your review', expect.objectContaining({ data }))
    await worker.click('', data)
    expect(worker.openWindow).toHaveBeenLastCalledWith(origin + reviewSignIn)
    expect(worker.fetch).not.toHaveBeenCalled()
  })

  it.each(['remember', 'forgot'])('posts only an explicit "%s" action from the current device', async (answer) => {
    const worker = loadWorker()

    await worker.click(answer, { url: reviewPath })

    const [[url, options]] = worker.fetch.mock.calls
    expect(url.href).toBe(`${apiBase}api/v1/push_reviews/${presentation}/answer`)
    expect(options).toMatchObject({ method: 'POST', credentials: 'include', redirect: 'error' })
    expect(JSON.parse(options.body)).toEqual({ term_id: '7', answer, subscription: proof })
    expect(worker.matchAll).not.toHaveBeenCalled()
    expect(worker.openWindow).not.toHaveBeenCalled()
  })

  it.each([403, 404, 409])('opens the card as unconfirmed when the response status is %i', async (status) => {
    const worker = loadWorker()
    worker.fetch.mockResolvedValue({ ok: false, status, json: async () => ({ card: { id: 7 } }) })

    await worker.click('forgot', { url: reviewPath })

    expect(worker.openWindow).toHaveBeenCalledWith(`${origin}${reviewPath}&push_answer=unconfirmed`)
    expect(worker.fetch).toHaveBeenCalledOnce()
  })

  it.each(['remember', 'forgot'])('refreshes expired access and saves the %s answer once', async (action) => {
    const worker = loadWorker()
    const lock = vi.fn((_name: string, _options: { mode: string }, operation: () => Promise<unknown>) => operation())
    Object.assign(worker.navigator, { locks: { request: lock } })
    worker.fetch.mockResolvedValueOnce({ status: 401 }).mockResolvedValueOnce({ status: 401 })
      .mockResolvedValueOnce({ status: 204 })

    await worker.click(action, { url: reviewPath })

    const paths = worker.fetch.mock.calls.map(([url]) => new URL(url).pathname)
    const answerPath = `/api/v1/push_reviews/${presentation}/answer`
    expect(paths).toEqual([answerPath, '/api/v1/sessions', '/api/v1/sessions/refresh', answerPath])
    expect(worker.fetch.mock.calls[2][1]).toMatchObject({ method: 'POST', credentials: 'include', redirect: 'error' })
    expect(worker.fetch.mock.calls[3][1].body).toBe(worker.fetch.mock.calls[0][1].body)
    expect(worker.openWindow).not.toHaveBeenCalled()
    expect(lock).toHaveBeenCalledWith('infumable-account-session', expect.objectContaining({ mode: 'shared' }), expect.any(Function))
    expect(lock).toHaveBeenCalledWith('infumable-account-refresh', expect.objectContaining({ mode: 'exclusive' }), expect.any(Function))
  })

  it('rechecks credentials after an expired session by navigating an existing card window to sign-in', async () => {
    const worker = loadWorker()
    const focus = vi.fn()
    const navigate = vi.fn().mockResolvedValue({ focus })
    worker.matchAll.mockResolvedValue([{ url: origin + reviewPath, navigate }])
    worker.fetch.mockResolvedValueOnce({ status: 401 })
      .mockResolvedValueOnce({ status: 200, json: async () => ({ authenticated: false }) })

    await worker.click('remember', { url: reviewPath })

    expect(navigate).toHaveBeenCalledExactlyOnceWith(`${origin}/login?term_id=7&push_review=${presentation}`)
    expect(focus).toHaveBeenCalledOnce()
    expect(worker.fetch).toHaveBeenCalledTimes(2)
    expect(worker.openWindow).not.toHaveBeenCalled()
  })

  it('offers a no-replay sign-in link when the expired session cannot open a window', async () => {
    const worker = loadWorker()
    worker.fetch.mockResolvedValueOnce({ status: 401 }).mockResolvedValueOnce({ status: 401 })
      .mockResolvedValueOnce({ status: 401 })
    worker.openWindow.mockRejectedValueOnce(new Error('activation has elapsed'))

    await worker.click('forgot', { url: reviewPath })

    const fallback = `${origin}${reviewPath}&push_answer=sign_in`
    expect(worker.showNotification).toHaveBeenCalledWith('Sign in to answer', expect.objectContaining({ data: { url: fallback } }))
    await worker.click('', { url: fallback })
    expect(worker.openWindow).toHaveBeenLastCalledWith(`${origin}/login?term_id=7&push_review=${presentation}`)
    expect(worker.fetch).toHaveBeenCalledTimes(3)
  })

  it('does not retry an answer when checking the session fails', async () => {
    const worker = loadWorker()
    worker.fetch.mockResolvedValueOnce({ status: 401 }).mockResolvedValueOnce({ status: 503 })

    await worker.click('forgot', { url: reviewPath })

    expect(worker.openWindow).toHaveBeenCalledWith(`${origin}${reviewPath}&push_answer=unconfirmed`)
    expect(worker.fetch).toHaveBeenCalledTimes(2)
  })

  it('opens the card as already answered when another device answered it', async () => {
    const worker = loadWorker()
    worker.fetch.mockResolvedValue({ ok: false, status: 409, json: async () => ({ code: 'push_review_answered' }) })

    await worker.click('forgot', { url: reviewPath })

    expect(worker.openWindow).toHaveBeenCalledWith(`${origin}${reviewPath}&push_answer=answered`)
  })

  it('does not show a replacement notification when the already answered card cannot open', async () => {
    const worker = loadWorker()
    worker.fetch.mockResolvedValue({ ok: false, status: 409, json: async () => ({ code: 'push_review_answered' }) })
    worker.openWindow.mockRejectedValue(new Error('window could not open'))

    await worker.click('forgot', { url: reviewPath })

    expect(worker.showNotification).not.toHaveBeenCalled()
  })

  it.each([{ status: 'ok' }, { card: { id: 8 } }])('requires a receipt for the requested card when the response is %j', async (receipt) => {
    const worker = loadWorker()
    worker.fetch.mockResolvedValue({ ok: true, json: async () => receipt })

    await worker.click('forgot', { url: reviewPath })

    expect(worker.openWindow).toHaveBeenCalledWith(`${origin}${reviewPath}&push_answer=unconfirmed`)
    expect(worker.fetch).toHaveBeenCalledOnce()
  })

  it.each(['config', 'network', 'subscription'])('opens an unconfirmed review when %s is unavailable', async (failure) => {
    const worker = loadWorker(failure !== 'config')
    if (failure === 'network') worker.fetch.mockRejectedValue(new TypeError('network unavailable'))
    if (failure === 'subscription') worker.getSubscription.mockResolvedValue(null)

    await worker.click('forgot', { url: reviewPath })

    expect(worker.openWindow).toHaveBeenCalledWith(`${origin}${reviewPath}&push_answer=unconfirmed`)
    expect(worker.fetch).toHaveBeenCalledTimes(failure === 'config' || failure === 'subscription' ? 0 : 1)
  })

  it('discards cross-origin targets before opening a window or posting an answer', async () => {
    const worker = loadWorker()

    await worker.click('forgot', { url: `https://other.example${reviewPath}` })

    expect(worker.openWindow).toHaveBeenCalledWith(`${origin}/terms`)
    expect(worker.fetch).not.toHaveBeenCalled()
  })

  it('offers a read-only link when a slow failure prevents opening a window', async () => {
    const worker = loadWorker()
    worker.fetch.mockRejectedValue(new TypeError('network unavailable'))
    worker.openWindow.mockRejectedValueOnce(new Error('activation has elapsed'))

    await worker.click('forgot', { url: reviewPath })

    const fallback = `${origin}${reviewPath}&push_answer=unconfirmed`
    expect(worker.showNotification).toHaveBeenCalledWith('Review answer unconfirmed', expect.objectContaining({
      data: { url: fallback },
    }))
    await worker.click('', { url: fallback })
    expect(worker.openWindow).toHaveBeenLastCalledWith(`${origin}${reviewSignIn}&push_answer=unconfirmed`)
    expect(worker.fetch).toHaveBeenCalledOnce()
  })
})
