import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { TranslationProviderSettings } from './TranslationProviderSettings'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

const path = '/api/v1/ai_provider_keys'
const current = { id: 1, provider: 'groq', name: 'Personal', defaultModel: 'openai/gpt-oss-20b', connected: true }
const other = { ...current, id: 2, name: 'Work', defaultModel: 'openai/gpt-oss-120b' }

function renderSettings() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TranslationProviderSettings userId={5} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.get).mockResolvedValue({ data: [current, other] })
})

it('adds a named key with its default model alongside another key from the same provider', async () => {
  vi.mocked(api.post).mockResolvedValue({ data: other })
  renderSettings()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Add translation provider' }))
  const form = within(await screen.findByRole('form', { name: 'Add provider key' }))
  await user.type(form.getByLabelText('Key name'), 'Test key')
  await user.selectOptions(form.getByLabelText('Default model'), other.defaultModel)
  const keyInput = form.getByLabelText<HTMLInputElement>('Groq API key')
  await user.type(keyInput, 'secret-key')
  await user.click(form.getByRole('button', { name: 'Verify and save key' }))

  expect(api.post).toHaveBeenCalledWith(path, {
    expectedUserId: 5, provider: 'groq', name: 'Test key', defaultModel: other.defaultModel, apiKey: 'secret-key',
  }, expect.objectContaining({ signal: expect.any(AbortSignal) }))
  expect(keyInput.value).toBe('')
  expect(await screen.findByRole('button', { name: 'Add translation provider' })).toBeTruthy()
})

it('edits model settings and removes only the selected connection ID', async () => {
  vi.mocked(api.put).mockResolvedValue({ data: current })
  vi.mocked(api.delete).mockResolvedValue({ status: 204 })
  renderSettings()
  const user = userEvent.setup()
  const editButtons = await screen.findAllByRole('button', { name: 'Edit' })
  const workSummary = editButtons[1]
  await user.click(workSummary)
  const work = within(await screen.findByRole('form', { name: 'Work #2 connection' }))
  await user.selectOptions(work.getByLabelText('Default model'), current.defaultModel)
  await user.click(work.getByRole('button', { name: 'Save key settings' }))

  expect(api.put).toHaveBeenCalledWith(`${path}/2`, {
    expectedUserId: 5, name: other.name, defaultModel: current.defaultModel,
  }, expect.objectContaining({ signal: expect.any(AbortSignal) }))
  await work.findByText('Key settings saved.')
  await user.click(work.getByRole('button', { name: 'Remove key' }))
  expect(api.delete).toHaveBeenCalledWith(`${path}/2`, expect.objectContaining({ params: { expectedUserId: 5 } }))
  expect(screen.getByText('Personal #1 · Groq')).toBeTruthy()
})

it('adds a Claude key with a Claude model', async () => {
  const claude = { ...current, id: 3, name: 'Claude key', provider: 'anthropic', defaultModel: 'claude-haiku-5-5' }
  vi.mocked(api.post).mockResolvedValue({ data: claude })
  renderSettings()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Add translation provider' }))
  const form = within(await screen.findByRole('form', { name: 'Add provider key' }))
  await user.selectOptions(form.getByLabelText('Provider'), 'Claude')
  expect(form.getByLabelText<HTMLSelectElement>('Default model').value).toBe(claude.defaultModel)
  expect(form.queryByRole('option', { name: current.defaultModel })).toBeNull()
  await user.type(form.getByLabelText('Key name'), claude.name)
  await user.type(form.getByLabelText('Claude API key'), 'test-api-key')
  await user.click(form.getByRole('button', { name: 'Verify and save key' }))

  expect(api.post).toHaveBeenCalledWith(path, {
    expectedUserId: 5, provider: 'anthropic', name: claude.name, defaultModel: claude.defaultModel, apiKey: 'test-api-key',
  }, expect.objectContaining({ signal: expect.any(AbortSignal) }))
  expect(await screen.findByRole('button', { name: 'Add translation provider' })).toBeTruthy()
})

it('distinguishes duplicate names for one provider and shows a failed creation for editing', async () => {
  const duplicate = { ...other, name: current.name }
  const suffixInName = { ...other, id: 4, name: 'Personal #1' }
  const saved = { ...current, id: 3, name: 'Rejected', connected: false }
  vi.mocked(api.get).mockResolvedValueOnce({ data: [current, duplicate, suffixInName] })
    .mockResolvedValue({ data: [current, duplicate, suffixInName, saved] })
  vi.mocked(api.post).mockRejectedValue({
    isAxiosError: true,
    response: { status: 422, data: { errors: ['The provider rejected this API key.'], retained_connection_id: saved.id } },
  })

  renderSettings()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Add translation provider' }))
  const form = within(screen.getByRole('form', { name: 'Add provider key' }))
  const name = form.getByLabelText<HTMLInputElement>('Key name')
  await user.type(name, saved.name)
  await user.type(form.getByLabelText('Groq API key'), 'invalid-key')
  await user.click(form.getByRole('button', { name: 'Verify and save key' }))

  expect((await form.findByRole('alert')).textContent).toContain('Edit the new entry')
  expect(name.value).toBe('')
    expect(await screen.findByText('Rejected #3 · Groq')).toBeTruthy()
})
