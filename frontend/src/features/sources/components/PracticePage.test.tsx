import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from 'src/lib/axios'
import type { Term } from 'src/features/terms/types'
import PracticePage from './PracticePage'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn() } }))
vi.mock('src/features/shared/components/BaseLayout', () => ({ BaseLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }))

let terms: Term[]

const renderPractice = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/sources/1/practice']}><Routes><Route path="/sources/:id/practice" element={<PracticePage />} /></Routes></MemoryRouter></QueryClientProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  terms = [{ id: 1, phrase: 'first word', meaning: 'first definition', learnt: false }, { id: 2, phrase: 'second word', meaning: 'second definition', learnt: false }]
  vi.mocked(api.get).mockImplementation(async () => ({ data: { data: terms.filter((term) => !term.learnt), meta: {} } }))
  vi.mocked(api.patch).mockImplementation(async (url, data) => {
    const id = Number(url.split('/').pop())
    terms = terms.map((term) => term.id === id ? { ...term, ...(data as { term: Partial<Term> }).term } : term)
    return { data: terms.find((term) => term.id === id) }
  })
})

describe('practice sessions', () => {
  it('keeps the active card and session size after cache refresh removes learnt words', async () => {
    renderPractice()
    await screen.findByRole('heading', { name: 'first word' })
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Next' }))
    await actions.click(screen.getByRole('button', { name: 'Mark learnt' }))

    await screen.findByText('Learnt')
    expect(screen.getByRole('heading', { name: 'second word' })).toBeTruthy()
    expect(screen.getByText('Card 2 of 2')).toBeTruthy()
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('keeps the word unlearnt after a failed save and allows retry', async () => {
    vi.mocked(api.patch).mockRejectedValue(new Error('offline'))
    renderPractice()
    await screen.findByRole('heading', { name: 'first word' })
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Mark learnt' }))

    await waitFor(() => expect((screen.getByRole('button', { name: 'Mark learnt' }) as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByText('Still learning')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'first word' })).toBeTruthy()
  })

  it('does not intercept Enter or Space on a focused control', async () => {
    renderPractice()
    await screen.findByRole('heading', { name: 'first word' })
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Reveal definition' }))
    await screen.findByText('first definition')
    await actions.keyboard('{Enter}')

    expect(screen.queryByText('first definition')).toBeNull()
    expect(api.patch).not.toHaveBeenCalled()
  })

  it('disables navigation until the progress save finishes', async () => {
    vi.mocked(api.patch).mockReturnValue(new Promise(() => {}))
    renderPractice()
    await screen.findByRole('heading', { name: 'first word' })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Mark learnt' }))

    await waitFor(() => expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true))
  })
})
