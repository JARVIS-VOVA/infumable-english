import React, { useState } from 'react'

type HiddenTextProps = {
  text: string | null | undefined
  label?: string
  revealed?: boolean
  onToggle?: (revealed: boolean) => void
  disabled?: boolean
  className?: string
  emptyFallback?: React.ReactNode
}

export const HiddenText: React.FC<HiddenTextProps> = ({
  text,
  label = 'meaning',
  revealed,
  onToggle,
  disabled = false,
  className = '',
  emptyFallback = null,
}) => {
  const [internalRevealed, setInternalRevealed] = useState(false)
  const value = typeof text === 'string' ? text : ''

  if (!value) return <>{emptyFallback}</>

  const isControlled = revealed !== undefined
  const isRevealed = isControlled ? revealed : internalRevealed
  const actionLabel = `${isRevealed ? 'Hide' : 'Reveal'} ${label}`
  const stars = '*'.repeat(Array.from(value).length)

  const toggle = () => {
    const next = !isRevealed
    if (!isControlled) setInternalRevealed(next)
    onToggle?.(next)
  }

  return (
    <button
      type="button"
      aria-expanded={isRevealed}
      aria-label={actionLabel}
      title={actionLabel}
      disabled={disabled}
      onClick={toggle}
      className={`pointer-events-auto inline max-w-full cursor-pointer rounded-md border-0 bg-transparent p-0 text-left font-[inherit] leading-[inherit] text-inherit transition-colors hover:text-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-inherit dark:focus-visible:ring-offset-slate-950 ${className}`}
    >
      {isRevealed ? value : <span aria-hidden="true">{stars}</span>}
    </button>
  )
}
