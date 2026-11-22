import { onlineManager, useQueryClient } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { useEffect } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prepareTextImport } from 'src/features/sources/textImport'
import type { TextImportWorkerRequest, TextImportWorkerResponse } from 'src/features/sources/textImport.worker'
import api from 'src/lib/axios'
import { AppProviders } from 'src/providers/AppProviders'
import App from './App'

const authPath = '/api/v1/current_user'
const sourcesPath = '/api/v1/sources'
const importsPath = '/api/v1/text_imports'
const account = { id: 1, username: 'Reader' }
const response = (config: InternalAxiosRequestConfig, data: unknown, status = 200) =>
  ({ config, data, status, statusText: '', headers: {} })

const preserveAdapter = api.defaults.adapter
let online: boolean

beforeEach(() => {
  online = true
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
})

afterEach(() => {
  api.defaults.adapter = preserveAdapter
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

const renderApp = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <AppProviders>
      <App />
      <ClearQueryClientOnUnmount />
    </AppProviders>
  </MemoryRouter>,
)

it('waits offline on a cold authenticated route and retries the original route', async () => {
  online = false
  onlineManager.setOnline(false)
  const adapter = vi.fn<AxiosAdapter>(async (config) => response(config, config.url === authPath
    ? account
    : { id: 7, phrase: 'shore', meaning: 'берег' }))
  api.defaults.adapter = adapter
  renderApp('/terms?term_id=7')
  const user = userEvent.setup()

  const alert = screen.getByRole('alert')
  expect(within(alert).getByRole('heading', { name: 'No internet connection' })).toBeTruthy()
  expect(document.activeElement).toBe(alert.closest('main'))
  const retry = within(alert).getByRole('button', { name: 'Try again' })
  await user.click(retry)
  expect(within(alert).getByText(/Still offline/)).toBeTruthy()
  expect(adapter).not.toHaveBeenCalled()

  online = true
  await user.click(retry)
  await screen.findByRole('heading', { name: 'shore' })
  expect(adapter.mock.calls.map(([config]) => config.url)).toEqual([authPath, '/api/v1/terms/7'])
  expect(screen.queryByRole('heading', { name: 'No internet connection' })).toBeNull()
})

it('reports an online session failure separately and offers to retry the session', async () => {
  const adapter = vi.fn<AxiosAdapter>(async (config) => {
    throw new AxiosError('Service unavailable', 'ERR_BAD_RESPONSE', config, undefined, response(config, {}, 503))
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
})

it('preserves a mounted editor and never queues a save attempted offline', async () => {
  let meaning = 'берег'
  const adapter = vi.fn<AxiosAdapter>(async (config) => {
    if (config.url === authPath) return response(config, account)
    if (config.method === 'patch') meaning = JSON.parse(config.data).term.meaning
    return response(config, { id: 7, phrase: 'shore', meaning, content_version: 1 })
  })
  api.defaults.adapter = adapter
  renderApp('/terms?term_id=7')
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Edit term' }))
  const field = screen.getByLabelText<HTMLInputElement>('Definition')
  await user.clear(field)
  await user.type(field, 'draft definition')
  const writes = () => adapter.mock.calls.filter(([config]) => config.method === 'patch')

  await changeConnection(false)
  expect(screen.getByRole('heading', { name: 'No internet connection' })).toBeTruthy()
  expect(field.closest('[inert]')).toBeTruthy()
  // NOTE: Simulate a submit already dispatched before the offline screen took focus.
  await act(async () => { fireEvent.submit(field.form!) })
  await screen.findByText(/Could not save/)
  expect(writes()).toHaveLength(0)

  await changeConnection(true)
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'No internet connection' })).toBeNull())
  expect(screen.getByLabelText('Definition')).toBe(field)
  expect(field.value).toBe('draft definition')
  expect(writes()).toHaveLength(0)
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await screen.findByText('draft definition')
  expect(writes()).toHaveLength(1)
})

it('keeps an interrupted import unconfirmed and reloads saved sources without reposting it', async () => {
  class ImportWorker {
    onmessage?: (event: MessageEvent<TextImportWorkerResponse>) => void
    terminate = vi.fn()
    postMessage = async ({ text, files }: TextImportWorkerRequest) => {
      const { frequencies } = await prepareTextImport(text, files)
      this.onmessage?.(new MessageEvent('message', { data: { type: 'complete', frequencies } }))
    }
  }

  vi.stubGlobal('Worker', ImportWorker)
  let failConfirmation!: (reason: Error) => void
  const confirmation = new Promise<never>((_, reject) => { failConfirmation = reject })
  let savedOnServer = false
  const adapter = vi.fn<AxiosAdapter>(async (config) => {
    switch (config.url) {
      case authPath: return response(config, account)
      case sourcesPath: return response(config, { data: savedOnServer ? [{ id: 17, title: 'Imported source' }] : [] })
      case importsPath: return response(config, {
        id: 'preview',
        words: [{ key: 'shore', phrase: 'shore', existing: false, added_occurrences: 2, total_occurrences: 2 }],
      })
      case `${importsPath}/preview/confirm`: return confirmation
      default: throw new Error(`Unexpected request to ${config.url}`)
    }
  })
  api.defaults.adapter = adapter
  renderApp('/sources/my')
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Create from text' }))
  await user.type(screen.getByLabelText('Title'), 'Imported source')
  await user.type(screen.getByLabelText('Text to analyze'), 'shore shore')
  await user.click(screen.getByRole('button', { name: 'Preview import' }))
  await user.click(await screen.findByRole('button', { name: 'Create source' }))
  const confirmations = () => adapter.mock.calls.filter(([config]) => config.url === `${importsPath}/preview/confirm`)
  await waitFor(() => expect(confirmations()).toHaveLength(1))

  await changeConnection(false)
  expect(screen.getByText(/If you were saving/)).toBeTruthy()
  await act(async () => {
    savedOnServer = true
    failConfirmation(new AxiosError('Connection interrupted', 'ERR_NETWORK'))
  })
  expect(screen.queryByText('Source created')).toBeNull()

  await changeConnection(true)
  await screen.findByRole('button', { name: 'Retry save' })
  await screen.findByRole('button', { name: 'Open' })
  expect(screen.getByText('Imported source', { exact: true })).toBeTruthy()
  expect(screen.getByText(/Could not confirm the import/)).toBeTruthy()
  expect(confirmations()).toHaveLength(1)
})
