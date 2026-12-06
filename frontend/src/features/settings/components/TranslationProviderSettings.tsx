import { isAxiosError } from 'axios'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from 'src/features/shared/components/ui'
import {
  deleteAiProviderKey, saveAiProviderKey, aiProviderKeysQuery, useAiProviderKeys,
} from 'src/features/translation/api/aiProviderKeys'
import { PROVIDER_NAMES, providerKeyLabel, TRANSLATION_MODELS, type TranslationProvider, type TranslationProviderConnection } from 'src/features/translation/api/aiProviderKeys'
import { getApiErrorMessage, getApiErrorStatus } from 'src/lib/apiError'

const providerNames = PROVIDER_NAMES
const fieldClass = 'w-full rounded-2xl border border-slate-200 bg-slate-100 px-4 py-3 text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-white'

type KeyFormProps = { connection?: TranslationProviderConnection; keyLabel?: string; userId: number }

const ProviderKeyForm = ({ connection, keyLabel, userId }: KeyFormProps) => {
  const [provider, setProvider] = useState<TranslationProvider>(connection?.provider ?? 'groq')
  const connected = connection?.connected
  const providerName = providerNames[provider]
  const inputId = useId()
  const queryClient = useQueryClient()
  const request = useRef<AbortController | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const [pending, setPending] = useState<'save' | 'delete' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => () => request.current?.abort(), [])

  const updateConnection = async (operation: 'save' | 'delete', details?: { name: string; defaultModel: string; apiKey?: string }) => {
    if (request.current) return

    const controller = new AbortController()
    request.current = controller
    setPending(operation)
    setError('')
    setNotice('')

    const query = aiProviderKeysQuery(userId)
    try {
      if (operation === 'save' && details) {
        await saveAiProviderKey(provider, userId, details, controller.signal, connection?.id)
      } else if (connection) {
        await deleteAiProviderKey(connection.id, userId, controller.signal)
      }
      if (controller.signal.aborted) return
      // NOTE: The server may have recorded a newer change before this response reached the tab.
      await queryClient.invalidateQueries(query)
      if (controller.signal.aborted) return
      if (!connection) form.current?.reset()
      setNotice(operation === 'save' ? (details?.apiKey ? 'Key verified and saved.' : 'Key settings saved.') : 'Key removed.')
    } catch (error) {
      if (controller.signal.aborted) return
      const status = getApiErrorStatus(error)
      void queryClient.invalidateQueries(query)
      if (status === 401 || status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['user'], exact: true })
      }
      const retainedKeyId = isAxiosError<{ retained_connection_id?: number }>(error)
        ? error.response?.data?.retained_connection_id
        : undefined
      if (!connection && typeof retainedKeyId === 'number') form.current?.reset()
      const fallback = operation === 'save' ? 'Could not save the API key.' : 'Could not remove the API key.'
      const message = getApiErrorMessage(error, fallback)
      setError(!connection && typeof retainedKeyId === 'number' ? `${message} Edit the new entry to try another key.` : message)
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setPending(null)
      }
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const apiKey = String(form.get('apiKey') ?? '').trim()
    const input = event.currentTarget.elements.namedItem('apiKey')
    if (input instanceof HTMLInputElement) input.value = ''
    void updateConnection('save', {
      name: String(form.get('name') ?? ''),
      defaultModel: String(form.get('defaultModel') ?? ''),
      ...(apiKey ? { apiKey } : {}),
    })
  }

  return (
    <form ref={form} method="post" onSubmit={submit} aria-label={keyLabel ? `${keyLabel} connection` : 'Add provider key'} className="space-y-3">
      {keyLabel && <h4 className="font-semibold">{keyLabel} · {providerName}</h4>}
      {!connection && (
        <label className="block space-y-1">
          <span>Provider</span>
          <select className={fieldClass} value={provider} disabled={pending !== null}
            onChange={(event) => setProvider(event.target.value as TranslationProvider)}>
            {Object.entries(providerNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      )}
      <label className="block space-y-1">
        <span>Key name</span>
        <input name="name" className={fieldClass} required maxLength={80} defaultValue={connection?.name} disabled={pending !== null} />
      </label>
      <label className="block space-y-1">
        <span>Default model</span>
        <select key={provider} name="defaultModel" className={fieldClass} defaultValue={connection?.defaultModel} disabled={pending !== null}>
          {TRANSLATION_MODELS[provider].map((model) => <option key={model} value={model}>{model}</option>)}
        </select>
      </label>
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
        required={!connected}
        disabled={pending !== null}
        className={fieldClass}
      />
      {connection?.lastCheckedAt && (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Last check: {connection.connectionStatus ?? 'Unknown'} · {new Date(connection.lastCheckedAt).toLocaleString()}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending !== null}>
          {pending === 'save' ? 'Verifying…' : connected ? 'Save key settings' : 'Verify and save key'}
        </Button>
        {connection && (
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
  const { data: connections, isPending, isError, error, refetch } = useAiProviderKeys(userId)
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
            <div key={connection.id} className="pb-5 last:pb-0">
              <ProviderKeyForm connection={connection} keyLabel={providerKeyLabel(connection)} userId={userId} />
            </div>
          ))}
          <ProviderKeyForm userId={userId} />
        </div>
      )}
    </section>
  )
}
