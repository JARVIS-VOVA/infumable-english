import React from 'react'
import { IconButton } from './ui'

type SpeakButtonProps = {
  text: string | null | undefined
  className?: string
}

const speakText = (text: string) => {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = 'en-US'
  window.speechSynthesis.speak(utterance)
}

export const SpeakButton: React.FC<SpeakButtonProps> = ({ text, className }) => {
  const trimmed = text?.trim()
  if (!trimmed) return null

  return (
    <IconButton
      type="button"
      onClick={() => speakText(trimmed)}
      variant="glass"
      color="primary"
      title="Pronounce"
      aria-label={`Pronounce ${trimmed}`}
      className={className}
    >
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M11 5L6 9H2v6h4l5 4V5z" />
      </svg>
    </IconButton>
  )
}
