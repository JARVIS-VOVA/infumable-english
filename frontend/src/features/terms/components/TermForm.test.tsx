import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import { TermForm } from './TermForm'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }))

const renderForm = (props: ComponentProps<typeof TermForm> = { sourceId: 1 }) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TermForm {...props} />
  </QueryClientProvider>
)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.get).mockResolvedValue({ data: { data: [] } })
  vi.mocked(api.post).mockResolvedValue({ data: [] })
  vi.mocked(api.patch).mockResolvedValue({ data: {} })
})

it('accepts a definition-only word and trims its value', async () => {
  renderForm()
  expect(screen.queryByRole('combobox', { name: 'Source' })).toBeNull()
  const actions = userEvent.setup()
  await actions.type(screen.getByLabelText('Definition'), '  meaning only  ')
  await actions.click(screen.getByRole('button', { name: 'Add term' }))

  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/v1/terms', { term: { phrase: '', meaning: 'meaning only', sourceId: 1 } }))
})

it('lets the user choose a source when creating a term without a preset source', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: { data: [{ id: 2, title: 'My words' }] } })
  renderForm({})

  const actions = userEvent.setup()
  const sourceSelect = screen.getByRole('combobox', { name: 'Source' })
  const sourceOption = await screen.findByRole('option', { name: 'My words' })
  await actions.type(screen.getByLabelText('Phrase'), 'hello')
  await actions.selectOptions(sourceSelect, sourceOption)
  await actions.click(screen.getByRole('button', { name: 'Add term' }))

  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/v1/terms', { term: { phrase: 'hello', meaning: null, sourceId: 2 } }))
})

it('edits the loaded term version without offering or sending a source change', async () => {
  renderForm({ initialValues: { id: 7, phrase: 'hello', meaning: null, sourceId: 2, contentVersion: 3 } })

  expect(screen.queryByRole('combobox', { name: 'Source' })).toBeNull()
  const actions = userEvent.setup()
  await actions.type(screen.getByLabelText('Definition'), 'привіт')
  await actions.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/v1/terms/7', {
    term: { phrase: 'hello', meaning: 'привіт' }, expectedContentVersion: 3,
  }))
})

it('keeps the draft after a conflict and after a failed reload', async () => {
  vi.mocked(api.patch).mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
  vi.mocked(api.get).mockRejectedValueOnce({ response: { status: 503 } })
  renderForm({ initialValues: { id: 7, phrase: 'hello', meaning: null, contentVersion: 3 } })
  const actions = userEvent.setup()
  const definition = screen.getByLabelText<HTMLInputElement>('Definition')
  await actions.type(definition, 'my draft')
  await actions.click(screen.getByRole('button', { name: 'Save changes' }))
  const reload = await screen.findByRole('button', { name: 'Reload card' })
  expect(definition.value).toBe('my draft')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(true)

  await actions.click(reload)
  await screen.findByText('Could not reload the card. Please try again.')
  expect(definition.value).toBe('my draft')

  vi.mocked(api.get).mockResolvedValueOnce({ data: { id: 7, phrase: 'hello', meaning: null, contentVersion: 5 } })
  await actions.click(reload)
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Definition').value).toBe(''))
  await actions.type(screen.getByLabelText('Definition'), 'fresh draft')
  await actions.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/api/v1/terms/7', {
    term: { phrase: 'hello', meaning: 'fresh draft' }, expectedContentVersion: 5,
  }))
})

it.each([401, 403, 404])('hides editor inputs after a reload returns %s and requires a fresh card to reopen', async (status) => {
  vi.mocked(api.patch).mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
  vi.mocked(api.get).mockRejectedValueOnce({ response: { status } })
  const onCancel = vi.fn()
  renderForm({ initialValues: { id: 7, phrase: 'stale phrase', meaning: null, contentVersion: 3 }, onCancel })
  const actions = userEvent.setup()
  await actions.type(screen.getByLabelText('Definition'), 'my draft')
  await actions.click(screen.getByRole('button', { name: 'Save changes' }))
  await actions.click(await screen.findByRole('button', { name: 'Reload card' }))

  await screen.findByRole('heading', { name: 'Card unavailable' })
  expect(screen.queryByLabelText('Phrase')).toBeNull()
  expect(screen.queryByLabelText('Definition')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Close editor' })).toBeTruthy()

  vi.mocked(api.get).mockResolvedValueOnce({ data: { id: 7, phrase: 'fresh phrase', meaning: 'fresh definition', contentVersion: 4 } })
  await actions.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByDisplayValue('fresh definition')).toBeTruthy()
  expect(screen.queryByDisplayValue('my draft')).toBeNull()
})

it('closes the unavailable editor after a denied save', async () => {
  vi.mocked(api.patch).mockRejectedValueOnce({ response: { status: 404 } })
  const onCancel = vi.fn()
  renderForm({ initialValues: { id: 7, phrase: 'old phrase', meaning: null, contentVersion: 3 }, onCancel })
  const actions = userEvent.setup()
  await actions.type(screen.getByLabelText('Definition'), 'my draft')
  await actions.click(screen.getByRole('button', { name: 'Save changes' }))

  await screen.findByRole('heading', { name: 'Card unavailable' })
  expect(screen.queryByLabelText('Definition')).toBeNull()
  await actions.click(screen.getByRole('button', { name: 'Close editor' }))
  expect(onCancel).toHaveBeenCalledOnce()
})

it('shows save errors and preserves the entered phrase', async () => {
  vi.mocked(api.post).mockRejectedValue({ response: { data: { errors: ['Source is unavailable'] } } })
  renderForm()
  const actions = userEvent.setup()
  await actions.type(screen.getByLabelText('Phrase'), 'keep this word')
  await actions.click(screen.getByRole('button', { name: 'Add term' }))

  await screen.findByRole('alert')
  expect(screen.getByText('Source is unavailable')).toBeTruthy()
  expect((screen.getByLabelText('Phrase') as HTMLInputElement).value).toBe('keep this word')
})
