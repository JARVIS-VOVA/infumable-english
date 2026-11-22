import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from 'src/features/shared/components/ui'
import {
  deleteTranslationProviderKey, saveTranslationProviderKey, translationProviderKeysQuery, useTranslationProviderKeys,
} from 'src/features/translation/api/translationProviderKeys'
import type { TranslationProviderConnection } from 'src/features/translation/api/translationProviderKeys'
import { getApiErrorMessage, getApiErrorStatus } from 'src/lib/apiError'

const providerNames = { groq: 'Groq', openrouter: 'OpenRouter' }

const ProviderKeyForm = ({ connection, userId }: { connection: TranslationProviderConnection; userId: number }) => {
  const { provider, connected } = connection
  const providerName = providerNames[provider]
  const inputId = useId()
  const queryClient = useQueryClient()
  const request = useRef<AbortController | null>(null)
  const [pending, setPending] = useState<'save' | 'delete' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => () => request.current?.abort(), [])

  const updateConnection = async (operation: 'save' | 'delete', apiKey: string = '') => {
    if (request.current) return

    const controller = new AbortController()
    request.current = controller
    setPending(operation)
    setError('')
    setNotice('')

    const query = translationProviderKeysQuery(userId)
    try {
      if (operation === 'save') {
        await saveTranslationProviderKey(provider, userId, apiKey, controller.signal)
      } else {
        await deleteTranslationProviderKey(provider, userId, controller.signal)
      }
      if (controller.signal.aborted) return
      // NOTE: The server may have recorded a newer change before this response reached the tab.
      await queryClient.invalidateQueries(query)
      if (controller.signal.aborted) return
      setNotice(operation === 'save' ? 'Key verified and saved.' : 'Key removed.')
    } catch (error) {
      if (controller.signal.aborted) return
      const status = getApiErrorStatus(error)
      if (status === 409) void queryClient.invalidateQueries(query)
      if (status === 401 || status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['user'], exact: true })
      }
      const fallback = operation === 'save' ? 'Could not save the API key.' : 'Could not remove the API key.'
      setError(getApiErrorMessage(error, fallback))
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setPending(null)
      }
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const apiKey = String(new FormData(event.currentTarget).get('apiKey') ?? '')
    event.currentTarget.reset()
    void updateConnection('save', apiKey)
  }

  return (
    <form method="post" onSubmit={submit} aria-label={`${providerName} connection`} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <label htmlFor={inputId} className="text-sm font-bold text-slate-900 dark:text-white">{providerName} API key</label>
        <p className="text-sm text-slate-600 dark:text-slate-300">{connected ? 'Connected' : 'Not connected'}</p>
      </div>
      <input
        id={inputId}
        name="apiKey"
        type="password"
        autoComplete="off"
        spellCheck={false}
        required
        disabled={pending !== null}
        className="w-full rounded-2xl border border-slate-200 bg-slate-100 px-4 py-3 text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-white"
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending !== null}>
          {pending === 'save' ? 'Verifying…' : connected ? 'Verify and replace key' : 'Verify and save key'}
        </Button>
        {connected && (
          <Button type="button" size="sm" variant="ghost" onClick={() => { void updateConnection('delete') }} disabled={pending !== null}>
            {pending === 'delete' ? 'Removing…' : 'Remove key'}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-slate-600 dark:text-slate-300">{notice}</p>}
    </form>
  )
}

export const TranslationProviderSettings = ({ userId }: { userId: number }) => {
  const { data: connections, isPending, isError, error, refetch } = useTranslationProviderKeys(userId)
  const accountChanged = getApiErrorStatus(error) === 409 || getApiErrorStatus(error) === 401

  return (
    <section className="glass-card space-y-5 rounded-3xl p-6 sm:p-8">
      <h3 className="text-2xl font-black italic uppercase tracking-tighter text-slate-900 dark:text-white">Translation providers</h3>
      {isPending && <p role="status" className="text-sm text-slate-600 dark:text-slate-300">Loading provider settings…</p>}
      {isError && (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {accountChanged ? 'The signed-in account changed. Reload the page to continue.' : 'Could not load provider settings.'}
          </p>
          {!accountChanged && <Button type="button" size="sm" variant="outline" onClick={() => { void refetch() }}>Try again</Button>}
        </div>
      )}
      {!accountChanged && connections && (
        <div className="space-y-5 divide-y divide-slate-200 dark:divide-white/10">
          {connections.map((connection) => (
            <div key={connection.provider} className="pb-5 last:pb-0">
              <ProviderKeyForm connection={connection} userId={userId} />
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
