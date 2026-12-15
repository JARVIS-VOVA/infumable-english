import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { SpeakButton } from './SpeakButton'

describe('SpeakButton', () => {
  const speak = vi.fn()
  const cancel = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak, cancel },
      configurable: true,
    })
    globalThis.SpeechSynthesisUtterance = class {
      text: string
      lang = ''
      constructor(text: string) {
        this.text = text
      }
    } as unknown as typeof SpeechSynthesisUtterance
  })

  it('speaks the phrase in en-US when clicked', () => {
    render(<SpeakButton text="break a leg" />)

    fireEvent.click(screen.getByRole('button', { name: 'Pronounce break a leg' }))

    expect(cancel).toHaveBeenCalledTimes(1)
    expect(speak).toHaveBeenCalledTimes(1)
    expect(speak.mock.calls[0][0]).toMatchObject({ text: 'break a leg', lang: 'en-US' })
  })

  it('renders nothing when text is empty', () => {
    const { container } = render(<SpeakButton text="   " />)
    expect(container.firstChild).toBeNull()
  })
})
