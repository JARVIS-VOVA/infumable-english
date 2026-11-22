import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const script = readFileSync(new NodeURL('../public/sw.js', import.meta.url), 'utf8')
const origin = 'https://words.example'
const apiBase = 'https://api.example/'
const presentation = 'b3d292cd-79fe-422f-9300-46bc5131ec4d'
const reviewPath = `/terms?term_id=7&push_review=${presentation}`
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

type WorkerListener =
  | ['notificationclick' | 'notificationclose', (event: NotificationEvent) => void]
  | ['push', (event: PushEvent) => void]

function loadWorker(configured = true) {
  let onClick: (event: NotificationEvent) => void
  let onClose: ((event: NotificationEvent) => void) | undefined
  let onPush: (event: PushEvent) => void
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ card: { id: 7 } }) })
  const openWindow = vi.fn()
  const matchAll = vi.fn().mockResolvedValue([])
  const close = vi.fn()
  const getSubscription = vi.fn().mockResolvedValue({ toJSON: () => proof })
  const showNotification = vi.fn().mockResolvedValue(undefined)
  const href = configured ? `${origin}/sw.js?api_base=${encodeURIComponent(apiBase)}` : `${origin}/sw.js`

  runInNewContext(script, {
    self: {
      location: { origin, href },
      addEventListener: (...[type, callback]: WorkerListener) => {
        if (type === 'notificationclick') onClick = callback
        if (type === 'notificationclose') onClose = callback
        if (type === 'push') onPush = callback
      },
      clients: { openWindow, matchAll },
      registration: { pushManager: { getSubscription }, showNotification },
    },
    fetch, URL: NodeURL, AbortController, setTimeout, clearTimeout,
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

  return { click, dismiss, receivePush, fetch, close, getSubscription, openWindow, matchAll, showNotification }
}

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

  it('focuses the matching review window without submitting on a notification body click', async () => {
    const worker = loadWorker()
    const focus = vi.fn()
    worker.matchAll.mockResolvedValue([{ url: origin + reviewPath, focus }])

    await worker.click('', { url: reviewPath })

    expect(focus).toHaveBeenCalledOnce()
    expect(worker.openWindow).not.toHaveBeenCalled()
    expect(worker.fetch).not.toHaveBeenCalled()
  })

  it('opens the exact review in a new window when native buttons are unavailable', async () => {
    const worker = loadWorker()
    const focus = vi.fn()
    worker.matchAll.mockResolvedValue([{ url: `${origin}/terms?term_id=8`, focus }])

    await worker.click('', { url: reviewPath })

    expect(worker.close).toHaveBeenCalledOnce()
    expect(worker.openWindow).toHaveBeenCalledExactlyOnceWith(`${origin}${reviewPath}`)
    expect(focus).not.toHaveBeenCalled()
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

  it.each([401, 403, 404, 409])('opens the card as unconfirmed when the response status is %i', async (status) => {
    const worker = loadWorker()
    worker.fetch.mockResolvedValue({ ok: false, status, json: async () => ({ card: { id: 7 } }) })

    await worker.click('forgot', { url: reviewPath })

    expect(worker.openWindow).toHaveBeenCalledWith(`${origin}${reviewPath}&push_answer=unconfirmed`)
    expect(worker.fetch).toHaveBeenCalledOnce()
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
    expect(worker.openWindow).toHaveBeenCalledWith(fallback)
    expect(worker.fetch).toHaveBeenCalledOnce()
  })
})
