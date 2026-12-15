import React from 'react'
import { IconButton } from './ui'

type TermRecallButtonsProps = {
  learnt: boolean
  disabled?: boolean
  onRemember: () => void
  onAlreadyKnow: () => void
  onLearnAgain: () => void
}

export const TermRecallButtons: React.FC<TermRecallButtonsProps> = ({
  learnt, disabled, onRemember, onAlreadyKnow, onLearnAgain,
}) => {
  if (learnt) {
    return (
      <IconButton
        onClick={onLearnAgain}
        disabled={disabled}
        variant="glass"
        color="primary"
        title="Learn again"
        aria-label="Learn again"
      >
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3v5h5" />
        </svg>
      </IconButton>
    )
  }

  return (
    <>
      <IconButton
        onClick={onRemember}
        disabled={disabled}
        variant="glass"
        color="success"
        title="Remember once (+1 score)"
        aria-label="Remember once"
      >
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="m5 13 4 4L19 7" />
        </svg>
      </IconButton>
      <IconButton
        onClick={onAlreadyKnow}
        disabled={disabled}
        variant="glass"
        color="success"
        title="Already know"
        aria-label="Already know"
      >
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18 6 7 17l-5-5" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="m22 10-7.5 7.5L13 16" />
        </svg>
      </IconButton>
    </>
  )
}
