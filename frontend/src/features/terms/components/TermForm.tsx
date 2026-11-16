import React from 'react'
import { Form, Field } from 'react-final-form'
import { FORM_ERROR } from 'final-form'
import { useCreateTerm } from '../api/createTerms'
import { useUpdateTerm } from '../api/updateTerm'
import { Input, Button } from 'src/features/shared/components/ui'
import type { Term } from '../types/index'
import { useSources } from 'src/features/sources/api/getSources'
import { getApiErrorMessage } from 'src/lib/apiError'

type TermFormValues = {
  phrase?: string;
  meaning?: string | null;
  sourceId?: string | number;
}

type TermFormProps = {
  initialValues?: Partial<Term>;
  onSuccess?: () => void;
  onCancel?: () => void;
  sourceId?: number;
};

export const TermForm: React.FC<TermFormProps> = ({ initialValues, onSuccess, onCancel, sourceId }) => {
  const sourceSelectId = React.useId()
  const createMutation = useCreateTerm()
  const updateMutation = useUpdateTerm()
  const { data: sourcesResponse } = useSources({ page: 1, perPage: 100 })
  const sources = sourcesResponse?.data || []

  const isEditMode = !!initialValues?.id
  const hasLockedSource = Number.isFinite(sourceId)
  const defaultSourceId = sourceId ?? initialValues?.sourceId

  const onSubmit = async (values: TermFormValues) => {
    try {
      const parsedSourceId = Number(values.sourceId)
      const payload = {
        phrase: values.phrase?.trim() ?? '',
        meaning: values.meaning?.trim() || null,
        sourceId: parsedSourceId,
      }

      if (isEditMode) {
        await updateMutation.mutateAsync({ id: initialValues!.id!, term: payload })
      } else {
        await createMutation.mutateAsync({ term: payload })
      }
      onSuccess?.()
    } catch (error) {
      return { [FORM_ERROR]: getApiErrorMessage(error, 'Could not save the term. Please try again.') }
    }
  }

  const validate = (values: TermFormValues) => {
    const errors: Record<string, string> = {}
    if (!values.phrase?.trim() && !values.meaning?.trim()) errors.phrase = 'Enter a phrase or a definition'
    if (!Number.isSafeInteger(Number(values.sourceId)) || Number(values.sourceId) <= 0) errors.sourceId = 'Choose a source'
    return errors
  }

  return (
    <Form
      onSubmit={onSubmit}
      validate={validate}
      initialValues={{ ...initialValues, sourceId: defaultSourceId }}
      render={({ handleSubmit, submitting, invalid, submitError, dirtySinceLastSubmit }) => (
        <form onSubmit={handleSubmit} className="w-full space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Field name="phrase">
              {({ input, meta }) => (
                <Input
                  {...input}
                  label="Phrase"
                  placeholder="Enter term or phrase"
                  error={meta.touched && meta.error}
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

          {!hasLockedSource && (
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
                disabled={submitting}
              >
                Cancel
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              size="md"
              isLoading={submitting}
              disabled={invalid || submitting}
              className="min-w-[140px]"
            >
              {isEditMode ? 'Save changes' : 'Add term'}
            </Button>
          </div>

        </form>
      )}
    />
  )
}
