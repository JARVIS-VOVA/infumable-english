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

  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/v1/terms', { term: { phrase: '', meaning: 'meaning only', sourceId: 1, priority: 1 } }))
})

it('clears the phrase and definition after saving and focuses the next entry', async () => {
  const onSuccess = vi.fn()
  renderForm({ sourceId: 1, onSuccess })
  const actions = userEvent.setup()
  const phrase = screen.getByLabelText<HTMLInputElement>('Phrase')
  const definition = screen.getByLabelText<HTMLInputElement>('Definition')
  const add = screen.getByRole('button', { name: 'Add term' })

  await actions.type(phrase, 'hello')
  await actions.type(definition, 'привіт')
  await actions.click(add)

  await waitFor(() => {
    expect(phrase.value).toBe('')
    expect(definition.value).toBe('')
    expect(document.activeElement).toBe(phrase)
  })
  await actions.keyboard('goodbye')
  await actions.click(add)

  await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2))
  expect(api.post).toHaveBeenNthCalledWith(2, '/api/v1/terms', { term: { phrase: 'goodbye', meaning: null, sourceId: 1, priority: 1 } })
})

it('uses the default priority and lets the user set a custom priority', async () => {
  renderForm()
  const actions = userEvent.setup()
  const priority = screen.getByLabelText<HTMLInputElement>('Priority')
  expect(priority.value).toBe('1')
  await actions.type(screen.getByLabelText('Phrase'), 'important word')
  await actions.clear(priority)
  await actions.type(priority, '8')
  await actions.click(screen.getByRole('button', { name: 'Add term' }))

  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/v1/terms', {
    term: { phrase: 'important word', meaning: null, sourceId: 1, priority: 8 },
  }))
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

  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/v1/terms', { term: { phrase: 'hello', meaning: null, sourceId: 2, priority: 1 } }))
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Phrase').value).toBe(''))
  expect((sourceSelect as HTMLSelectElement).value).toBe('2')
})

it('edits the loaded term without offering or sending a source change', async () => {
  renderForm({ initialValues: { id: 7, phrase: 'hello', meaning: null, sourceId: 2} })

  expect(screen.queryByRole('combobox', { name: 'Source' })).toBeNull()
  const actions = userEvent.setup()
  await actions.type(screen.getByLabelText('Definition'), 'привіт')
  await actions.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/v1/terms/7', {
    term: { phrase: 'hello', meaning: 'привіт' },
  }))
})

it('swaps the phrase and definition before saving', async () => {
  renderForm({ initialValues: { id: 7, phrase: 'hello', meaning: 'привіт', sourceId: 2 } })
  const actions = userEvent.setup()

  await actions.click(screen.getByRole('button', { name: 'Swap phrase and definition' }))

  expect(screen.getByLabelText<HTMLInputElement>('Phrase').value).toBe('привіт')
  expect(screen.getByLabelText<HTMLInputElement>('Definition').value).toBe('hello')

  await actions.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/v1/terms/7', {
    term: { phrase: 'привіт', meaning: 'hello' },
  }))
})

it.each([401, 403, 404])('hides editor inputs after a reload returns %s and requires a fresh card to reopen', async (status) => {
  vi.mocked(api.patch).mockRejectedValueOnce({ response: { status } })
  const onCancel = vi.fn()
  renderForm({ initialValues: { id: 7, phrase: 'stale phrase', meaning: null}, onCancel })
  const actions = userEvent.setup()
  await actions.type(screen.getByLabelText('Definition'), 'my draft')
  await actions.click(screen.getByRole('button', { name: 'Save changes' }))

  await screen.findByRole('heading', { name: 'Card unavailable' })
  expect(screen.queryByLabelText('Phrase')).toBeNull()
  expect(screen.queryByLabelText('Definition')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Close editor' })).toBeTruthy()

  vi.mocked(api.get).mockResolvedValueOnce({ data: { id: 7, phrase: 'fresh phrase', meaning: 'fresh definition'} })
  await actions.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByDisplayValue('fresh definition')).toBeTruthy()
  expect(screen.queryByDisplayValue('my draft')).toBeNull()
})

it('closes the unavailable editor after a denied save', async () => {
  vi.mocked(api.patch).mockRejectedValueOnce({ response: { status: 404 } })
  const onCancel = vi.fn()
  renderForm({ initialValues: { id: 7, phrase: 'old phrase', meaning: null}, onCancel })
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
