import React from 'react'

export const Button = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'glass';
    size?: 'sm' | 'md' | 'lg';
    fullWidth?: boolean;
    isLoading?: boolean;
  }
>(({ className = '', variant = 'primary', size = 'md', fullWidth = false, isLoading = false, children, disabled, type = 'button', ...props }, ref) => {
  const baseStyles = "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 disabled:opacity-50 disabled:cursor-not-allowed"

  const variants = {
    primary: "bg-primary-600 text-white enabled:hover:bg-primary-700 focus-visible:ring-primary-600",
    secondary: "bg-accent-600 text-white enabled:hover:bg-violet-700 focus-visible:ring-accent-600",
    outline: "border-2 border-slate-200 bg-transparent hover:bg-slate-50 text-slate-900 focus:ring-slate-500 dark:border-slate-800 dark:hover:bg-slate-900 dark:text-white",
    ghost: "bg-transparent hover:bg-slate-100 text-slate-700 dark:text-slate-300 dark:hover:bg-slate-800/50",
    danger: "bg-red-600 text-white enabled:hover:bg-red-700 focus-visible:ring-red-600",
    glass: "bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-900 dark:text-white",
  }

  const sizes = {
    sm: "min-h-11 px-4 py-2 text-sm",
    md: "min-h-12 px-6 py-3 text-sm",
    lg: "h-14 px-8 text-base",
  }

  const widthClass = fullWidth ? "w-full" : ""
  const loadingClass = isLoading ? "opacity-80 pointer-events-none" : ""

  return (
    <button
      ref={ref}
      type={type}
      aria-busy={isLoading || undefined}
      className={`${baseStyles} ${variants[variant]} ${sizes[size]} ${widthClass} ${loadingClass} ${className}`}
      disabled={disabled || isLoading}
      {...props}
    >
      {isLoading && (
        <svg aria-hidden="true" className="animate-spin h-4 w-4 shrink-0 text-current" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
      )}
      {children}
    </button>
  )
})

export const IconButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    size?: 'sm' | 'md' | 'lg';
    variant?: 'ghost' | 'outline' | 'filled' | 'glass';
    color?: 'default' | 'primary' | 'danger' | 'success' | 'accent';
  }
>(({ className = '', size = 'md', variant = 'ghost', color = 'default', children, type = 'button', ...props }, ref) => {
  const baseStyles = "rounded-xl flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 disabled:opacity-50 disabled:cursor-not-allowed"

  const sizes = {
    sm: "h-11 w-11 p-2.5",
    md: "h-11 w-11 p-2.5",
    lg: "h-14 w-14 p-3.5",
  }

  const variants = {
    ghost: "hover:bg-slate-100 dark:hover:bg-slate-800/50",
    outline: "border-2 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/50",
    filled: "bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700",
    glass: "glass hover:bg-white/20 dark:hover:bg-white/10 border-white/20",
  }

  const colors = {
    default: "text-slate-500 dark:text-slate-400",
    primary: "text-primary-500 hover:bg-primary-50 dark:hover:bg-primary-950/30",
    accent: "text-accent-500 hover:bg-accent-50 dark:hover:bg-accent-950/30",
    danger: "text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30",
    success: "text-green-500 hover:bg-green-50 dark:hover:bg-green-950/30"
  }

  const colorClass = color !== 'default' && variant === 'ghost' ? colors[color] : colors['default']

  return (
    <button
      ref={ref}
      type={type}
      aria-label={props['aria-label'] ?? props.title}
      className={`${baseStyles} ${sizes[size]} ${variants[variant]} ${colorClass} ${className}`}
      {...props}
    >
      {children}
    </button>
  )
})

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & {
    label?: string;
    error?: string | boolean;
    helperText?: React.ReactNode;
    fullWidth?: boolean;
    containerClassName?: string;
  }
>(({ className = '', label, error, helperText, fullWidth = false, containerClassName = '', id, ...props }, ref) => {
  const generatedId = React.useId()
  const inputId = id ?? generatedId
  const hasError = !!error
  const feedback = typeof error === 'string' ? error : helperText
  const feedbackId = feedback ? `${inputId}-feedback` : undefined

  return (
    <div className={`flex flex-col gap-2 ${fullWidth ? 'w-full' : ''} ${containerClassName}`}>
      {label && (
        <label htmlFor={inputId} className="text-xs font-black uppercase italic tracking-widest text-slate-500 dark:text-slate-400 ml-1">
          {label}
        </label>
      )}
      <input
        {...props}
        ref={ref}
        id={inputId}
        aria-invalid={hasError || undefined}
        aria-describedby={[props['aria-describedby'], feedbackId].filter(Boolean).join(' ') || undefined}
        className={`
          flex h-12 w-full rounded-xl border bg-white dark:bg-slate-950 px-4 py-2 text-base
          placeholder:text-slate-500 transition-colors
          dark:text-slate-100
          ${hasError
            ? 'border-red-500 focus:ring-4 focus:ring-red-500/10'
            : 'border-slate-200 dark:border-white/10 focus:border-primary-500 focus:ring-4 focus:ring-primary-500/10 dark:focus:border-primary-500/50'}
          ${className}
        `}
      />
      {feedback && (
        <p id={feedbackId} role={hasError ? 'alert' : undefined} className={`text-sm ml-1 ${hasError ? 'text-red-600 dark:text-red-400' : 'text-slate-600 dark:text-slate-400'}`}>
          {feedback}
        </p>
      )}
    </div>
  )
})

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
    label?: string;
    error?: string | boolean;
    helperText?: React.ReactNode;
    fullWidth?: boolean;
    containerClassName?: string;
  }
>(({ className = '', label, error, helperText, fullWidth = false, containerClassName = '', id, ...props }, ref) => {
  const generatedId = React.useId()
  const textareaId = id ?? generatedId
  const hasError = !!error
  const feedback = typeof error === 'string' ? error : helperText
  const feedbackId = feedback ? `${textareaId}-feedback` : undefined

  return (
    <div className={`flex flex-col gap-2 ${fullWidth ? 'w-full' : ''} ${containerClassName}`}>
      {label && (
        <label htmlFor={textareaId} className="text-xs font-black uppercase italic tracking-widest text-slate-500 dark:text-slate-400 ml-1">
          {label}
        </label>
      )}
      <textarea
        {...props}
        ref={ref}
        id={textareaId}
        aria-invalid={hasError || undefined}
        aria-describedby={[props['aria-describedby'], feedbackId].filter(Boolean).join(' ') || undefined}
        className={`
          flex min-h-24 w-full rounded-xl border bg-white dark:bg-slate-950 px-4 py-3 text-base
          placeholder:text-slate-500 transition-colors resize-y
          dark:text-slate-100
          ${hasError
            ? 'border-red-500 focus:ring-4 focus:ring-red-500/10'
            : 'border-slate-200 dark:border-white/10 focus:border-primary-500 focus:ring-4 focus:ring-primary-500/10 dark:focus:border-primary-500/50'}
          ${className}
        `}
      />
      {feedback && (
        <p id={feedbackId} role={hasError ? 'alert' : undefined} className={`text-sm ml-1 ${hasError ? 'text-red-600 dark:text-red-400' : 'text-slate-600 dark:text-slate-400'}`}>
          {feedback}
        </p>
      )}
    </div>
  )
})

export const Card = ({ children, className = '', padding = 'md' }: { children: React.ReactNode; className?: string; padding?: 'none' | 'sm' | 'md' | 'lg' }) => {
  const paddings = {
    none: 'p-0',
    sm: 'p-4',
    md: 'p-6 md:p-8',
    lg: 'p-5 sm:p-8',
  }

  return (
    <div className={`rounded-2xl bg-white dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 ${paddings[padding]} ${className}`}>
      {children}
    </div>
  )
}
