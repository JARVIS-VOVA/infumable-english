import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const script = readFileSync(new NodeURL('../public/sw.js', import.meta.url), 'utf8')
const origin = 'https://words.example'

type WorkerEvent = {
  notification?: { data: object; close: () => void }
  data?: { json: () => object }
  waitUntil: (request: Promise<unknown>) => void
}

function loadWorker() {
  let onClick: ((event: WorkerEvent) => void) | undefined
  let onPush: ((event: WorkerEvent) => void) | undefined
  const openWindow = vi.fn()
  const matchAll = vi.fn().mockResolvedValue([])
  const showNotification = vi.fn().mockResolvedValue(undefined)
  const close = vi.fn()

  runInNewContext(script, {
    self: {
      location: { origin, href: `${origin}/sw.js` },
      navigator: { onLine: true, locks: undefined },
      addEventListener: (type: string, callback: (event: WorkerEvent) => void) => {
        if (type === 'notificationclick') onClick = callback
        if (type === 'push') onPush = callback
      },
      clients: { openWindow, matchAll, claim: vi.fn() },
      registration: {
        pushManager: { getSubscription: vi.fn() },
        showNotification,
      },
    },
    URL: NodeURL,
    Response,
    fetch: vi.fn(),
  })

  const click = (data: object) => {
    let completion: Promise<unknown>
    onClick?.({
      notification: { data, close },
      waitUntil: (request: Promise<unknown>) => { completion = request },
    })
    return completion!
  }

  const push = (payload: object) => {
    let completion: Promise<unknown>
    onPush?.({
      data: { json: () => payload },
      waitUntil: (request: Promise<unknown>) => { completion = request },
    })
    return completion!
  }

  return { click, push, openWindow, matchAll, showNotification, close }
}

it('opens the ordinary term page when a notification is clicked', async () => {
  const worker = loadWorker()

  await worker.click({ url: '/terms?term_id=7', termId: 7 })

  expect(worker.close).toHaveBeenCalledOnce()
  expect(worker.openWindow).toHaveBeenCalledWith(`${origin}/terms?term_id=7`)
})

it('shows push payload text and URL without notification actions', async () => {
  const worker = loadWorker()

  await worker.push({
    title: 'Infumable English',
    body: 'Hello - привіт',
    url: '/terms?term_id=7',
    term_id: 7,
  })

  expect(worker.showNotification).toHaveBeenCalledWith(
    'Infumable English',
    expect.objectContaining({
      body: 'Hello - привіт',
      data: { url: '/terms?term_id=7', termId: 7 },
    }),
  )
  expect(worker.showNotification.mock.calls[0][1]).not.toHaveProperty('actions')
})
