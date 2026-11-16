import { Button } from './ui'

type RequestStateProps = {
  title: string
  message?: string
  action?: string
  onAction?: () => void
  isLoading?: boolean
  isError?: boolean
}

export const RequestState = ({ title, message, action, onAction, isLoading, isError }: RequestStateProps) => (
  <div role={isError ? 'alert' : 'status'} className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-white/10 dark:bg-white/[0.04]">
    <h2 className="text-xl font-bold text-slate-900 dark:text-white">{title}</h2>
    {message && <p className="mt-2 max-w-prose text-sm leading-relaxed text-slate-600 dark:text-slate-300">{message}</p>}
    {action && onAction && <Button variant="outline" className="mt-5" onClick={onAction} isLoading={isLoading}>{action}</Button>}
  </div>
)
