import React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Form, Field } from 'react-final-form'
import { FORM_ERROR, type FormApi } from 'final-form'
import { useCreateTerm } from '../api/createTerms'
import { getTerm } from '../api/getTerms'
import { invalidateVocabulary } from '../api/invalidateVocabulary'
import { useUpdateTerm } from '../api/updateTerm'
import { Input, Button, IconButton } from 'src/features/shared/components/ui'
import { ArrowLeftRight } from 'lucide-react'
import { RequestState } from 'src/features/shared/components/RequestState'
import type { Term } from '../types/index'
import { useSources } from 'src/features/sources/api/getSources'
import { getApiErrorMessage, isApiAccessError } from 'src/lib/apiError'

type TermFormValues = {
  phrase?: string;
  meaning?: string | null;
  sourceId?: string | number;
  priority?: string | number;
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
  const phraseInput = React.useRef<HTMLInputElement>(null)
  const [card, setCard] = React.useState(initialValues)
  const [reloadError, setReloadError] = React.useState<string>()
  const [isReloading, setIsReloading] = React.useState(false)
  const [accessLost, setAccessLost] = React.useState(false)
  const [isRefreshingVocabulary, setIsRefreshingVocabulary] = React.useState(false)
  const termId = card?.id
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

  const onSubmit = async (values: TermFormValues, form: FormApi<TermFormValues>) => {
    try {
      const payload = {
        phrase: values.phrase?.trim() ?? '',
        meaning: values.meaning?.trim() || null,
      }

      if (card) {
        await updateMutation.mutateAsync({ id: card.id, term: payload })
      } else {
        await createMutation.mutateAsync({
          term: {
            ...payload,
            sourceId: Number(values.sourceId),
            ...(values.priority !== '' && values.priority != null ? { priority: Number(values.priority) } : {}),
          },
        })
        form.restart({ sourceId: values.sourceId, priority: 1 })
        phraseInput.current?.focus()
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

  const swapPhraseAndMeaning = (form: FormApi<TermFormValues>) => {
    const { phrase, meaning } = form.getState().values
    form.change('phrase', meaning ?? '')
    form.change('meaning', phrase ?? '')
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
      key={JSON.stringify([card?.id, card?.phrase, card?.meaning])}
      onSubmit={onSubmit}
      validate={validate}
      initialValues={{ phrase: card?.phrase, meaning: card?.meaning, sourceId: defaultSourceId, priority: card?.priority ?? 1 }}
      render={({ handleSubmit, submitting, hasValidationErrors, submitError, dirtySinceLastSubmit, form }) => (
        <form onSubmit={handleSubmit} className="w-full space-y-6" autoComplete="off">
          <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-[1fr_auto_1fr] md:gap-6">
            <Field name="phrase">
              {({ input, meta }) => (
                <Input
                  {...input}
                  ref={phraseInput}
                  label="Phrase"
                  placeholder="Enter term or phrase"
                  autoComplete="off"
                  error={meta.touched && meta.error}
                  autoFocus={!!termId}
                  fullWidth
                />
              )}
            </Field>
            <IconButton
              type="button"
              onClick={() => swapPhraseAndMeaning(form)}
              variant="glass"
              color="primary"
              title="Swap phrase and definition"
              aria-label="Swap phrase and definition"
              className="justify-self-center md:justify-self-auto"
            >
              <ArrowLeftRight className="h-5 w-5" aria-hidden="true" />
            </IconButton>
            <Field name="meaning">
              {({ input, meta }) => (
                <Input
                  {...input}
                  label="Definition"
                  placeholder="What does it mean?"
                  autoComplete="off"
                  error={meta.touched && meta.error}
                  fullWidth
                />
              )}
            </Field>
          </div>

          {!termId && (
            <Field name="priority">
              {({ input, meta }) => (
                <div className="space-y-2 sm:max-w-xs">
                  <Input
                    {...input}
                    type="number"
                    min={1}
                    step={1}
                    label="Priority"
                    helperText="Higher priority words appear earlier in practice. Default: 1."
                    error={meta.touched && meta.error}
                  />
                </div>
              )}
            </Field>
          )}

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

          {submitError && !dirtySinceLastSubmit && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{submitError}</p>}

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
              disabled={hasValidationErrors || submitting || isReloading}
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
