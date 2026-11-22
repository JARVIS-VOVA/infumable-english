import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { PaginationControls } from 'src/features/shared/components/PaginationControls'
import { RequestState } from 'src/features/shared/components/RequestState'
import { Button } from 'src/features/shared/components/ui'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'
import { AutomaticTranslationLabel } from 'src/features/terms/components/AutomaticTranslationLabel'
import { getApiErrorMessage, getApiErrorStatus } from 'src/lib/apiError'
import { applyDuplicateAction, sourceDuplicatesKey, useSourceDuplicates, type DuplicateAction, type SourceDuplicateGroup } from '../api/sourceDuplicates'

const translationLabel = (meaning: string | null) => meaning?.trim() ? meaning : 'No translation'
const selectStyle = 'min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-primary-600 dark:border-white/10 dark:bg-slate-950 dark:text-slate-100'
const subscribeToConnection = (listener: () => void) => onlineManager.subscribe(listener)
const isOnline = () => onlineManager.isOnline()

const MergeCardsForm = ({ id, group, disabled, onMerge, onCancel }: {
  id: string
  group: SourceDuplicateGroup
  disabled: boolean
  onMerge: (action: DuplicateAction) => void
  onCancel: () => void
}) => {
  const [keepId, setKeepId] = useState<number>()
  const [removeId, setRemoveId] = useState<number>()
  const [translationId, setTranslationId] = useState<number>()
  const keep = group.terms.find((term) => term.id === keepId)
  const removable = group.terms.filter((term) => term.id !== keepId)
  const remove = removable.length === 1 ? removable[0] : removable.find((term) => term.id === removeId)
  const translation = [keep, remove].find((term) => term?.id === translationId)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (disabled || !keep || !remove || !translation) return

    if (window.confirm(`Keep card #${keep.id} and delete card #${remove.id}?`)) {
      onMerge({ kind: 'merge', keep, remove, translationId: translation.id })
    }
  }

  return (
    <form id={id} onSubmit={submit} className="mt-4 border-t border-slate-200 pt-4 dark:border-white/10">
      <fieldset disabled={disabled} className="min-w-0 space-y-4 disabled:opacity-60">
        <legend className="sr-only">Merge cards for {group.phrase}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid min-w-0 gap-2 text-sm font-semibold">
            Card to keep
            <select className={selectStyle} value={keepId ?? ''} onChange={(event) => {
              setKeepId(Number(event.target.value) || undefined)
              setRemoveId(undefined)
              setTranslationId(undefined)
            }}>
              <option value="">Choose a card</option>
              {group.terms.map((term) => (
                <option key={term.id} value={term.id}>#{term.id} · {translationLabel(term.meaning)}</option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-2 text-sm font-semibold">
            Card to delete
            <select
              className={selectStyle}
              disabled={!keep || removable.length === 1}
              value={keep ? remove?.id ?? '' : ''}
              onChange={(event) => {
                setRemoveId(Number(event.target.value) || undefined)
                setTranslationId(undefined)
              }}
            >
              <option value="">Choose a card</option>
              {removable.map((term) => (
                <option key={term.id} value={term.id}>#{term.id} · {translationLabel(term.meaning)}</option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-2 text-sm font-semibold sm:col-span-2">
            Translation to keep
            <select
              className={selectStyle}
              disabled={!keep || !remove}
              value={translationId ?? ''}
              onChange={(event) => { setTranslationId(Number(event.target.value) || undefined) }}
            >
              <option value="">Choose a translation</option>
              {keep && remove && [keep, remove].map((term) => (
                <option key={term.id} value={term.id}>{translationLabel(term.meaning)} · #{term.id}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-sm text-slate-700 dark:text-slate-300">Changing the translation resets learning progress on the card you keep.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="danger" type="submit" disabled={!keep || !remove || !translation}>Merge and delete</Button>
          <Button size="sm" variant="outline" onClick={onCancel}>Keep cards separate</Button>
        </div>
      </fieldset>
    </form>
  )
}

const DuplicateGroup = ({ group, isOpen, onToggle, disabled, busy, onAction }: {
  group: SourceDuplicateGroup
  isOpen: boolean
  onToggle: () => void
  disabled: boolean
  busy: boolean
  onAction: (action: DuplicateAction) => void
}) => {
  const formId = useId()
  const mergeTrigger = useRef<HTMLButtonElement>(null)

  return (
    <section className="rounded-2xl border border-slate-200 px-4 py-4 dark:border-white/10" aria-labelledby={`${formId}-title`}>
      <h4 id={`${formId}-title`} className="text-lg font-bold text-slate-900 [overflow-wrap:anywhere] dark:text-white">{group.phrase}</h4>
      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
        {group.observedFrequency == null ? 'Frequency unknown' : `Observed occurrences: ${group.observedFrequency}`}
      </p>
      <ul className="mt-3 divide-y divide-slate-200 border-y border-slate-200 dark:divide-white/10 dark:border-white/10">
        {group.terms.map((term) => (
          <li key={term.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
            <div className="min-w-0 flex-[1_1_12rem] [overflow-wrap:anywhere]">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{translationLabel(term.meaning)}</p>
              {term.automaticTranslation && <AutomaticTranslationLabel />}
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{term.phrase} · {term.learnt ? 'Learnt' : 'Unlearned'} · #{term.id}</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              aria-label={`Delete card ${term.id}`}
              disabled={disabled}
              onClick={() => {
                if (window.confirm(`Delete card #${term.id} (${term.phrase} · ${translationLabel(term.meaning)})?`)) {
                  onAction({ kind: 'delete', term })
                }
              }}
            >
              Delete
            </Button>
          </li>
        ))}
      </ul>
      <Button
        ref={mergeTrigger}
        size="sm"
        variant="outline"
        className="mt-4"
        aria-expanded={isOpen}
        aria-controls={isOpen ? formId : undefined}
        onClick={onToggle}
        disabled={disabled}
      >
        Merge cards
      </Button>
      {isOpen && (
        <MergeCardsForm
          key={group.terms.map((term) => `${term.id}:${term.contentVersion}`).join(',')}
          id={formId}
          group={group}
          disabled={disabled}
          onMerge={onAction}
          onCancel={() => {
            onToggle()
            mergeTrigger.current?.focus()
          }}
        />
      )}
      {busy && <p className="mt-3 text-sm text-slate-600 dark:text-slate-400" role="status">Saving changes…</p>}
    </section>
  )
}

export const SourceDuplicates = ({ sourceId, viewerId }: { sourceId: number; viewerId: number }) => {
  const [page, setPage] = useState(1)
  const [mergeKey, setMergeKey] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const query = useSourceDuplicates(sourceId, viewerId, page)
  const online = useSyncExternalStore(subscribeToConnection, isOnline)
  const response = query.data?.page
  const fallbackPage = query.data?.fallbackPage
  useEffect(() => onlineManager.subscribe((connected) => {
    if (connected) return

    const duplicates = { queryKey: sourceDuplicatesKey(sourceId, viewerId) }
    // NOTE: Cancel before marking the read stale so neither rollback nor a late response clears invalidation.
    void queryClient.cancelQueries(duplicates)
    void queryClient.invalidateQueries({ ...duplicates, refetchType: 'none' })
  }), [queryClient, sourceId, viewerId])

  const mutation = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: ({ action }: { action: DuplicateAction; groupKey: string }) => {
      if (!isOnline()) throw new Error('Reconnect and reload duplicates before making changes.')

      return applyDuplicateAction(sourceId, action)
    },
    onSuccess: async (_, { action }) => {
      setMergeKey(null)
      await invalidateVocabulary(queryClient)
      toast.success(action.kind === 'merge' ? 'Cards merged' : 'Card deleted')
    },
  })
  const errorStatus = getApiErrorStatus(mutation.error)
  const stale = errorStatus === 409 || errorStatus === 404
  const loading = !response || (query.isFetching && response.data.length === 0)
  const hasCurrentRead = () => {
    const current = queryClient.getQueryState([...sourceDuplicatesKey(sourceId, viewerId), page])
    return current?.status === 'success' && current.fetchStatus === 'idle' && !current.isInvalidated && current.data === query.data
  }
  const disabled = !online || mutation.isPending || stale || query.fetchStatus !== 'idle' || !hasCurrentRead()

  const submitAction = (action: DuplicateAction, groupKey: string) => {
    if (disabled || !isOnline() || !hasCurrentRead()) return

    mutation.mutate({ action, groupKey })
  }

  if (!query.error && !query.isFetching && fallbackPage !== undefined && fallbackPage !== page) {
    setPage(fallbackPage)
    setMergeKey(null)
  }

  const reload = async () => {
    const result = await query.refetch()
    if (!result.isSuccess) return

    setMergeKey(null)
    mutation.reset()
  }

  return (
    <>
      <h3 className="mb-4 text-2xl font-black italic uppercase tracking-tight">Duplicates</h3>
      {!online && <p className="mb-4 text-sm text-slate-600 dark:text-slate-400" role="status">Reconnect to make changes to duplicate cards.</p>}
      {query.error && (
        <RequestState isError title="Could not load duplicates" action="Try again" onAction={() => { void reload() }} isLoading={query.isFetching} />
      )}
      {stale && !query.error && (
        <RequestState isError title="These cards changed" message="Reload duplicates before making another change." action="Reload duplicates" onAction={() => { void reload() }} isLoading={query.isFetching} />
      )}
      {mutation.error && !stale && (
        <p role="alert" className="mb-4 text-sm text-red-700 dark:text-red-300">
          {getApiErrorMessage(mutation.error, 'Could not save changes to these cards.')}
        </p>
      )}
      {loading && !query.error && <RequestState title="Loading duplicates…" />}
      {!query.error && response && !loading && (
        <>
          {response.data.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">No duplicate phrases in this source.</p>}
          <div className="space-y-4">
            {response.data.map((group) => (
              <DuplicateGroup
                key={group.phraseKey}
                group={group}
                isOpen={mergeKey === group.phraseKey}
                onToggle={() => {
                  setMergeKey(mergeKey === group.phraseKey ? null : group.phraseKey)
                  mutation.reset()
                }}
                disabled={disabled}
                busy={mutation.isPending && mutation.variables.groupKey === group.phraseKey}
                onAction={(action) => submitAction(action, group.phraseKey)}
              />
            ))}
          </div>
          <PaginationControls
            currentPage={response.meta.currentPage}
            totalPages={response.meta.totalPages}
            onPageChange={(nextPage) => {
              setPage(nextPage)
              setMergeKey(null)
              if (!disabled) mutation.reset()
            }}
            className="mt-6"
          />
        </>
      )}
    </>
  )
}
