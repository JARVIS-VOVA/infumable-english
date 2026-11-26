/// <reference types="vitest/jsdom" />

import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRoot } from 'react-dom/client'
import type { AxiosAdapter } from 'axios'
import { expect, it, vi } from 'vitest'
import api from 'src/lib/axios'

vi.mock('react-dom/client', { spy: true })

it('keeps a submitted Practice answer in place when the service worker takes control during the save', async () => {
  const practicePath = '/api/v1/sources/1/practice'
  const recallPath = '/api/v1/sources/1/terms/7/recall'
  const card = { id: 7, phrase: 'harbor', meaning: 'гавань', content_version: 0, learning_score: 1, learning_threshold: 3 }
  const nextCard = { ...card, id: 8, phrase: 'shore', meaning: 'берег' }
  const recall = vi.fn<(body: unknown) => void>()
  let finishAnswer!: () => void
  const answer = new Promise<void>((resolve) => { finishAnswer = resolve })
  const adapter: AxiosAdapter = async (config) => {
    const response = (data: unknown) => ({ config, data, status: 200, statusText: 'OK', headers: {} })
    switch (config.url) {
      case '/api/v1/current_user': return response({ id: 17, username: 'Reader' })
      case practicePath: {
        const answered = JSON.parse(config.data).answered_snapshot === 'first-snapshot'
        return response({
          card: answered ? nextCard : card,
          snapshot: answered ? 'next-snapshot' : 'first-snapshot',
          answered_snapshot_current: answered,
          learning_epoch: 0,
          progress: { unlearnt_count: 2 },
        })
      }
      case recallPath:
        recall(JSON.parse(config.data))
        await answer
        return response({ card: { ...card, learning_score: 2 }, newly_learnt: false })
      default: throw new Error(`Unexpected request to ${config.url}`)
    }
  }

  const register = vi.fn().mockResolvedValue({})
  const worker = Object.assign(new EventTarget(), { register })
  const container = document.createElement('div')
  container.id = 'root'
  const originalAddress = window.location.href
  const originalAdapter = api.defaults.adapter
  const navigationError = vi.fn()
  jsdom.virtualConsole.on('jsdomError', navigationError)
  vi.stubGlobal('isSecureContext', true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker })
  window.history.replaceState(null, '', '/sources/1/practice')
  document.body.append(container)
  api.defaults.adapter = adapter

  try {
    await act(async () => { await import('./main') })
    expect(register).toHaveBeenCalledOnce()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Reveal definition' }))
    const remember = screen.getByRole<HTMLButtonElement>('button', { name: 'Remember' })
    await user.click(remember)
    expect(recall).toHaveBeenCalledExactlyOnceWith({ snapshot: 'first-snapshot', answer: 'remember' })

    act(() => { worker.dispatchEvent(new Event('controllerchange')) })
    expect(screen.getByRole('heading', { name: 'harbor' })).toBeTruthy()
    expect(screen.getByText('гавань').closest('[hidden]')).toBeNull()
    expect(remember.disabled).toBe(true)
    expect(screen.getByText('0 answered')).toBeTruthy()

    await act(async () => { finishAnswer() })
    await screen.findByRole('heading', { name: 'shore' })
    expect(screen.getByText('harbor. Score after this answer: 2 / 3.')).toBeTruthy()
    expect(screen.getByText('1 answered')).toBeTruthy()
    expect(recall).toHaveBeenCalledOnce()
    expect(navigationError).not.toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('navigation') }))
  } finally {
    act(() => { vi.mocked(createRoot).mock.results[0]?.value?.unmount() })
    container.remove()
    window.history.replaceState(null, '', originalAddress)
    window.sessionStorage.clear()
    Reflect.deleteProperty(navigator, 'serviceWorker')
    jsdom.virtualConsole.off('jsdomError', navigationError)
    api.defaults.adapter = originalAdapter
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})
