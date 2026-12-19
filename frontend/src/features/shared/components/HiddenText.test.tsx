import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { HiddenText } from './HiddenText'

describe('HiddenText', () => {
  it('shows one star per character and toggles the text on click and keyboard', async () => {
    const user = userEvent.setup()
    render(<HiddenText text="привіт" label="translation" />)

    const reveal = screen.getByRole('button', { name: 'Reveal translation' })
    expect(reveal.textContent).toBe('*'.repeat(6))
    expect(reveal.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('привіт')).toBeNull()

    await user.click(reveal)
    expect(screen.getByText('привіт')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Hide translation' }).getAttribute('aria-expanded')).toBe('true')

    await user.click(screen.getByRole('button', { name: 'Hide translation' }))
    expect(screen.queryByText('привіт')).toBeNull()
    expect(screen.getByRole('button', { name: 'Reveal translation' }).textContent).toBe('*'.repeat(6))

    const button = screen.getByRole('button', { name: 'Reveal translation' })
    button.focus()
    await user.keyboard(' ')
    expect(screen.getByText('привіт')).toBeTruthy()
    await user.keyboard('{Enter}')
    expect(screen.queryByText('привіт')).toBeNull()
  })

  it('renders nothing or an optional fallback for null and empty text', () => {
    const { container, rerender } = render(<HiddenText text={null} />)
    expect(container.innerHTML).toBe('')

    rerender(<HiddenText text="" emptyFallback={<span>No translation</span>} />)
    expect(screen.getByText('No translation')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()

    rerender(<HiddenText text={undefined} />)
    expect(container.innerHTML).toBe('')
  })

  it('does not toggle when disabled', async () => {
    const user = userEvent.setup()
    render(<HiddenText text="meaning" disabled />)

    const button = screen.getByRole('button', { name: 'Reveal meaning' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
    await user.click(button)
    expect(screen.queryByText('meaning')).toBeNull()
  })

  it('supports controlled reveal state', async () => {
    const user = userEvent.setup()
    const Controlled = () => {
      const [revealed, setRevealed] = useState(false)
      return (
        <>
          <HiddenText text="meaning" revealed={revealed} onToggle={setRevealed} />
          <button type="button" onClick={() => setRevealed((current) => !current)}>External toggle</button>
        </>
      )
    }
    render(<Controlled />)

    expect(screen.queryByText('meaning')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'External toggle' }))
    expect(screen.getByText('meaning')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Hide meaning' }))
    expect(screen.queryByText('meaning')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Reveal meaning' }))
    expect(screen.getByText('meaning')).toBeTruthy()
  })
})
