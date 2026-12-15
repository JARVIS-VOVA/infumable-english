import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { TermRecallButtons } from './TermRecallButtons'

const handlers = () => ({
  onRemember: vi.fn(),
  onAlreadyKnow: vi.fn(),
  onLearnAgain: vi.fn(),
})

describe('TermRecallButtons', () => {
  it('offers a single point and a full learn action for an unlearnt word', () => {
    const calls = handlers()
    render(<TermRecallButtons learnt={false} {...calls} />)

    fireEvent.click(screen.getByRole('button', { name: 'Remember once' }))
    fireEvent.click(screen.getByRole('button', { name: 'Already know' }))

    expect(calls.onRemember).toHaveBeenCalledTimes(1)
    expect(calls.onAlreadyKnow).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Learn again' })).toBeNull()
  })

  it('offers a learn again action for a learnt word', () => {
    const calls = handlers()
    render(<TermRecallButtons learnt {...calls} />)

    fireEvent.click(screen.getByRole('button', { name: 'Learn again' }))

    expect(calls.onLearnAgain).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Remember once' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Already know' })).toBeNull()
  })

  it('disables the actions when requested', () => {
    render(<TermRecallButtons learnt={false} disabled {...handlers()} />)

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remember once' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Already know' }).disabled).toBe(true)
  })
})
