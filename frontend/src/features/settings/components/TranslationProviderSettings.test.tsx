import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranslationProviderConnection } from 'src/features/translation/api/translationProviderKeys'
import { translationProviderKeysQuery } from 'src/features/translation/api/translationProviderKeys'
import api from 'src/lib/axios'
import { TranslationProviderSettings } from './TranslationProviderSettings'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

const path = '/api/v1/translation_provider_keys'
const originalConnections: TranslationProviderConnection[] = [
  { provider: 'groq', connected: false },
  { provider: 'openrouter', connected: true },
]

const renderSettings = (initialUserId = 23) => {
  const client = new QueryClient()
  const settings = (userId: number) => (
    <QueryClientProvider client={client}>
      <TranslationProviderSettings key={userId} userId={userId} />
    </QueryClientProvider>
  )
  const { rerender } = render(settings(initialUserId))
  return { client, switchAccount: (userId: number) => rerender(settings(userId)) }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.get).mockResolvedValue({ data: originalConnections })
})

describe('translation provider settings', () => {
  it('verifies a key and updates connection status without storing the submitted key in the query client', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { provider: 'groq', connected: true } })
    vi.mocked(api.get).mockResolvedValueOnce({ data: originalConnections }).mockResolvedValueOnce({
      data: [{ provider: 'groq', connected: true }, { provider: 'openrouter', connected: true }],
    })
    const { client } = renderSettings()
    const actions = userEvent.setup()
    const groq = within(await screen.findByRole('form', { name: 'Groq connection' }))
    const input = groq.getByLabelText('Groq API key') as HTMLInputElement
    expect(input.type).toBe('password')
    expect(groq.getByText('Not connected')).toBeTruthy()

    await actions.type(input, 'test-groq-key')
    await actions.click(groq.getByRole('button', { name: 'Verify and save key' }))

    expect(await groq.findByText('Key verified and saved.')).toBeTruthy()
    expect(input.value).toBe('')
    expect(groq.getByText('Connected')).toBeTruthy()
    expect(api.get).toHaveBeenCalledWith(path, { params: { expectedUserId: 23 }, signal: expect.any(AbortSignal) })
    expect(api.put).toHaveBeenCalledWith(`${path}/groq`, { expectedUserId: 23, apiKey: 'test-groq-key' }, {
      signal: expect.any(AbortSignal),
    })
    expect(client.getMutationCache().getAll()).toEqual([])
    expect(client.getQueryData(translationProviderKeysQuery(23).queryKey)).toEqual([
      { provider: 'groq', connected: true }, { provider: 'openrouter', connected: true },
    ])
  })

  it('keeps a connection after failed verification and removes it separately', async () => {
    vi.mocked(api.put).mockRejectedValue({ response: { status: 422, data: { errors: ['The provider rejected this API key.'] } } })
    vi.mocked(api.delete).mockResolvedValue({ data: { provider: 'openrouter', connected: false } })
    vi.mocked(api.get).mockResolvedValueOnce({ data: originalConnections }).mockResolvedValueOnce({
      data: [{ provider: 'groq', connected: false }, { provider: 'openrouter', connected: false }],
    })
    renderSettings()
    const actions = userEvent.setup()
    const openRouter = within(await screen.findByRole('form', { name: 'OpenRouter connection' }))
    const input = openRouter.getByLabelText('OpenRouter API key') as HTMLInputElement
    expect(input.value).toBe('')

    await actions.type(input, 'bad-replacement')
    await actions.click(openRouter.getByRole('button', { name: 'Verify and replace key' }))

    expect((await openRouter.findByRole('alert')).textContent).toBe('The provider rejected this API key.')
    expect(openRouter.getByText('Connected')).toBeTruthy()
    expect(input.value).toBe('')

    await actions.click(openRouter.getByRole('button', { name: 'Remove key' }))

    expect(await openRouter.findByText('Key removed.')).toBeTruthy()
    expect(openRouter.getByText('Not connected')).toBeTruthy()
    expect(openRouter.queryByRole('button', { name: 'Remove key' })).toBeNull()
    expect(api.delete).toHaveBeenCalledWith(`${path}/openrouter`, {
      params: { expectedUserId: 23 }, signal: expect.any(AbortSignal),
    })
  })

  it('drops a pending form request when another account opens Settings', async () => {
    let finishSave!: (response: { data: TranslationProviderConnection }) => void
    vi.mocked(api.put).mockReturnValue(new Promise((resolve) => { finishSave = resolve }))
    vi.mocked(api.get).mockResolvedValueOnce({ data: originalConnections }).mockResolvedValueOnce({
      data: [{ provider: 'groq', connected: false }, { provider: 'openrouter', connected: false }],
    })
    const { switchAccount } = renderSettings()
    const actions = userEvent.setup()
    const oldGroq = within(await screen.findByRole('form', { name: 'Groq connection' }))

    await actions.type(oldGroq.getByLabelText('Groq API key'), 'test-groq-key')
    await actions.click(oldGroq.getByRole('button', { name: 'Verify and save key' }))
    expect((oldGroq.getByRole('button', { name: 'Verifying…' }) as HTMLButtonElement).disabled).toBe(true)
    const signal = vi.mocked(api.put).mock.calls[0][2]?.signal

    switchAccount(42)
    await act(async () => { finishSave({ data: { provider: 'groq', connected: true } }) })

    expect(signal?.aborted).toBe(true)
    const newGroq = within(await screen.findByRole('form', { name: 'Groq connection' }))
    expect(newGroq.getByText('Not connected')).toBeTruthy()
    expect(newGroq.queryByText('Key verified and saved.')).toBeNull()
  })

  it('refreshes the connection status when a newer key change wins', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: originalConnections }).mockResolvedValueOnce({
      data: [{ provider: 'groq', connected: false }, { provider: 'openrouter', connected: false }],
    })
    const message = 'This verification was superseded by another key change.'
    vi.mocked(api.put).mockRejectedValue({ response: { status: 409, data: { errors: [message] } } })
    renderSettings()
    const actions = userEvent.setup()
    const openRouter = within(await screen.findByRole('form', { name: 'OpenRouter connection' }))

    await actions.type(openRouter.getByLabelText('OpenRouter API key'), 'test-replacement')
    await actions.click(openRouter.getByRole('button', { name: 'Verify and replace key' }))

    expect((await openRouter.findByRole('alert')).textContent).toBe(message)
    expect(await openRouter.findByText('Not connected')).toBeTruthy()
  })

  it('preserves a deletion already observed when an earlier save response arrives late', async () => {
    let finishSave!: (response: { data: TranslationProviderConnection }) => void
    let finishRead!: (response: { data: TranslationProviderConnection[] }) => void
    vi.mocked(api.put).mockReturnValue(new Promise((resolve) => { finishSave = resolve }))
    const connected: TranslationProviderConnection = { provider: 'groq', connected: true }
    const disconnected = { data: [{ ...connected, connected: false }] }
    vi.mocked(api.get).mockResolvedValueOnce({ data: [connected] }).mockResolvedValueOnce(disconnected)
      .mockReturnValueOnce(new Promise((resolve) => { finishRead = resolve }))
    const { client } = renderSettings()
    const actions = userEvent.setup()
    const groq = within(await screen.findByRole('form', { name: 'Groq connection' }))

    await actions.type(groq.getByLabelText('Groq API key'), 'key-from-earlier-save')
    await actions.click(groq.getByRole('button', { name: 'Verify and replace key' }))

    await act(async () => { await client.refetchQueries(translationProviderKeysQuery(23)) })
    expect(await groq.findByText('Not connected')).toBeTruthy()

    await act(async () => { finishSave({ data: connected }) })
    expect(api.get).toHaveBeenCalledTimes(3)
    expect(client.getQueryData(translationProviderKeysQuery(23).queryKey)).toEqual(disconnected.data)
    expect(groq.getByText('Not connected')).toBeTruthy()
    expect(groq.queryByText('Connected')).toBeNull()

    await act(async () => { finishRead(disconnected) })
    expect(await groq.findByText('Key verified and saved.')).toBeTruthy()
    expect(groq.getByText('Not connected')).toBeTruthy()
  })

  it('blocks forms if the server reports a changed account', async () => {
    vi.mocked(api.get).mockRejectedValue({ response: { status: 409 } })
    renderSettings()

    expect((await screen.findByRole('alert')).textContent).toBe('The signed-in account changed. Reload the page to continue.')
    expect(screen.queryAllByRole('form')).toEqual([])
  })
})
