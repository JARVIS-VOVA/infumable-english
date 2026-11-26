import React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Form, Field } from 'react-final-form'
import { FORM_ERROR } from 'final-form'
import { useCreateTerm } from '../api/createTerms'
import { getTerm } from '../api/getTerms'
import { invalidateVocabulary } from '../api/invalidateVocabulary'
import { isTermContentConflict, useUpdateTerm } from '../api/updateTerm'
import { Input, Button } from 'src/features/shared/components/ui'
import { RequestState } from 'src/features/shared/components/RequestState'
import type { Term } from '../types/index'
import { useSources } from 'src/features/sources/api/getSources'
import { getApiErrorMessage, isApiAccessError } from 'src/lib/apiError'

type TermFormValues = {
  phrase?: string;
  meaning?: string | null;
  sourceId?: string | number;
}

type TermFormProps = {
  initialValues?: Term;
  onSuccess?: () => void;
  onCancel?: () => void;
  sourceId?: number;
};

export const TermForm: React.FC<TermFormProps> = ({ initialValues, onSuccess, onCancel, sourceId }) => {
  const sourceSelectId = React.useId()
  const queryClient = useQueryClient()
  const createMutation = useCreateTerm()
  const updateMutation = useUpdateTerm()
  const [card, setCard] = React.useState(initialValues)
  const [reloadError, setReloadError] = React.useState<string>()
  const [isReloading, setIsReloading] = React.useState(false)
  const [accessLost, setAccessLost] = React.useState(false)
  const [isRefreshingVocabulary, setIsRefreshingVocabulary] = React.useState(false)
  const termId = card?.id
  const hasConflict = isTermContentConflict(updateMutation.error)
  const showSourceSelect = !termId && !Number.isFinite(sourceId)
  const { data: sourcesResponse } = useSources({ page: 1, perPage: 100 }, { enabled: showSourceSelect })
  const sources = sourcesResponse?.data ?? []
  const defaultSourceId = sourceId ?? card?.sourceId

  const markUnavailable = () => {
    if (accessLost) return
    setAccessLost(true)
    setIsRefreshingVocabulary(true)
    void invalidateVocabulary(queryClient).finally(() => setIsRefreshingVocabulary(false))
  }

  const onSubmit = async (values: TermFormValues) => {
    try {
      const payload = {
        phrase: values.phrase?.trim() ?? '',
        meaning: values.meaning?.trim() || null,
      }

      if (card) {
        if (hasConflict) return
        await updateMutation.mutateAsync({ id: card.id, term: payload, expectedContentVersion: card.contentVersion })
      } else {
        await createMutation.mutateAsync({ term: { ...payload, sourceId: Number(values.sourceId) } })
      }
      onSuccess?.()
    } catch (error) {
      if (card && isApiAccessError(error)) markUnavailable()
      return { [FORM_ERROR]: getApiErrorMessage(error, 'Could not save the term. Please try again.') }
    }
  }

  const reloadCard = async () => {
    if (!termId || isReloading) return
    setIsReloading(true)
    setReloadError(undefined)
    try {
      setCard(await getTerm(termId))
      setAccessLost(false)
      updateMutation.reset()
    } catch (error) {
      if (isApiAccessError(error)) markUnavailable()
      setReloadError(getApiErrorMessage(error, 'Could not reload the card. Please try again.'))
    } finally {
      setIsReloading(false)
    }
  }

  if (accessLost) {
    return (
      <div className="space-y-2">
        <RequestState isError title="Card unavailable" message={reloadError ?? 'You may have lost access to this card.'} action="Try again" onAction={() => { void reloadCard() }} isLoading={isReloading} />
        {onCancel && <Button type="button" variant="ghost" size="sm" onClick={onCancel} isLoading={isRefreshingVocabulary} disabled={isReloading}>Close editor</Button>}
      </div>
    )
  }

  const validate = (values: TermFormValues) => {
    const errors: Record<string, string> = {}
    if (!values.phrase?.trim() && !values.meaning?.trim()) errors.phrase = 'Enter a phrase or a definition'
    const selectedSourceId = Number(values.sourceId)
    if (!termId && (!Number.isSafeInteger(selectedSourceId) || selectedSourceId <= 0)) errors.sourceId = 'Choose a source'
    return errors
  }

  return (
    <Form
      key={card?.contentVersion}
      onSubmit={onSubmit}
      validate={validate}
      initialValues={{ phrase: card?.phrase, meaning: card?.meaning, sourceId: defaultSourceId }}
      render={({ handleSubmit, submitting, hasValidationErrors, submitError, dirtySinceLastSubmit }) => (
        <form onSubmit={handleSubmit} className="w-full space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Field name="phrase">
              {({ input, meta }) => (
                <Input
                  {...input}
                  label="Phrase"
                  placeholder="Enter term or phrase"
                  error={meta.touched && meta.error}
                  autoFocus={!!termId}
                  fullWidth
                />
              )}
            </Field>
            <Field name="meaning">
              {({ input, meta }) => (
                <Input
                  {...input}
                  label="Definition"
                  placeholder="What does it mean?"
                  error={meta.touched && meta.error}
                  fullWidth
                />
              )}
            </Field>
          </div>

          {showSourceSelect && (
            <Field name="sourceId">
              {({ input, meta }) => (
                <div className="flex flex-col gap-2">
                  <label htmlFor={sourceSelectId} className="text-xs font-black uppercase italic tracking-widest text-slate-500 dark:text-slate-400 ml-1">
                    Source
                  </label>
                  <select
                    {...input}
                    id={sourceSelectId}
                    aria-invalid={!!(meta.touched && meta.error)}
                    aria-describedby={meta.touched && meta.error ? `${sourceSelectId}-error` : undefined}
                    className={`
                      h-12 w-full rounded-xl border bg-white dark:bg-slate-950 px-4 py-2 text-base
                      dark:text-slate-100 focus:outline-none transition-all duration-300
                      ${meta.touched && meta.error
                        ? 'border-red-500 focus:ring-4 focus:ring-red-500/10'
                        : 'border-slate-200 dark:border-white/10 focus:border-primary-500 focus:ring-4 focus:ring-primary-500/10 dark:focus:border-primary-500/50'}
                    `}
                  >
                    <option value="">Select source</option>
                    {sources.map((source) => (
                      <option key={source.id} value={source.id}>
                        {source.title}
                      </option>
                    ))}
                  </select>
                  {meta.touched && meta.error && (
                    <p id={`${sourceSelectId}-error`} role="alert" className="text-sm text-red-600 dark:text-red-400">{meta.error}</p>
                  )}
                </div>
              )}
            </Field>
          )}

          {hasConflict ? (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">This card changed. Reload it to continue. Reloading discards your draft.</p>
              {reloadError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{reloadError}</p>}
              <Button type="button" variant="outline" size="sm" isLoading={isReloading} onClick={() => { void reloadCard() }}>
                Reload card
              </Button>
            </div>
          ) : (submitError && !dirtySinceLastSubmit && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{submitError}</p>)}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            {onCancel && (
              <Button
                type="button"
                variant="ghost"
                size="md"
                onClick={onCancel}
                disabled={submitting || isReloading}
              >
                Cancel
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              size="md"
              isLoading={submitting}
              disabled={hasValidationErrors || submitting || hasConflict || isReloading}
              className="min-w-[140px]"
            >
              {termId ? 'Save changes' : 'Add term'}
            </Button>
          </div>

        </form>
      )}
    />
  )
}
