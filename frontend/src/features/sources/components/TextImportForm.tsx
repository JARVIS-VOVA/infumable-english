import { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { UNSAFE_NavigationContext, useLocation, type Location } from 'react-router-dom'
import { Button, Input } from 'src/features/shared/components/ui'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'
import { getApiErrorMessage, getApiErrorStatus } from 'src/lib/apiError'
import { isOnline } from 'src/lib/connection'
import { cancelTextImport, confirmTextImport, previewTextImport, type ImportFrequency, type TextImportPreview } from '../api/textImports'
import type { ImportFileResult } from '../textImport'
import type { TextImportWorkerRequest, TextImportWorkerResponse } from '../textImport.worker'
import type { Source } from '../types'

const controlClass = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500'
const focusPreviewHeading = (node: HTMLHeadingElement | null) => { node?.focus() }

type TextImportFormProps = { open: boolean; sourceId?: number; onSaved: (source: Source) => void }

export const TextImportForm = ({ open, ...props }: TextImportFormProps) => {
  const [retainAttempt, setRetainAttempt] = useState(false)
  return open || retainAttempt
    ? <TextImportAttempt {...props} hasAttemptedConfirmation={retainAttempt} onRetainAttemptChange={setRetainAttempt} />
    : null
}

const TextImportAttempt = ({ sourceId, onSaved, hasAttemptedConfirmation, onRetainAttemptChange }: Omit<TextImportFormProps, 'open'> & {
  hasAttemptedConfirmation: boolean;
  onRetainAttemptChange: (retain: boolean) => void;
}) => {
  const queryClient = useQueryClient()
  const location = useLocation()
  const { navigator } = useContext(UNSAFE_NavigationContext)
  const fieldId = useId()
  const saveButton = useRef<HTMLButtonElement>(null)
  const mounted = useRef(false)
  const preparationWorker = useRef<Worker | null>(null)
  const [title, setTitle] = useState('')
  const [isPublic, setIsPublic] = useState(false)
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [restoredFiles, setRestoredFiles] = useState(false)
  const [inputResults, setInputResults] = useState<ImportFileResult[]>([])
  const [frequencies, setFrequencies] = useState<ImportFrequency[]>()
  const [preview, setPreview] = useState<TextImportPreview>()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [submitted, setSubmitted] = useState<string[] | null>(null)
  const [action, setAction] = useState<'prepare' | 'preview' | 'save' | 'cancel' | null>(null)
  const [error, setError] = useState('')
  const pending = action !== null
  const draftId = preview?.id
  const newSource = sourceId === undefined
  const hasText = useMemo(() => Boolean(text.trim()), [text])
  const inputCount = files.length + Number(hasText)

  const stopPreparation = useCallback(() => {
    const worker = preparationWorker.current
    preparationWorker.current = null
    worker?.terminate()
  }, [])

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stopPreparation()
    }
  }, [stopPreparation])

  const isCurrentEntry = () => {
    if (!mounted.current) return false

    // NOTE: The router's history moves before the lazy route commits. Its browser and memory histories both expose the live entry here.
    const live = (navigator as typeof navigator & { location?: Location }).location
    return !live || (
      live.key === location.key &&
      live.pathname === location.pathname &&
      live.search === location.search &&
      live.hash === location.hash
    )
  }

  const loadDraft = async (frequencies: ImportFrequency[]) => {
    if (!isCurrentEntry()) return

    setAction('preview')
    setError('')
    try {
      const destination = sourceId === undefined ? { source: { title: title.trim(), isPublic } } : { sourceId }
      const result = await previewTextImport({ ...destination, frequencies })
      if (!isCurrentEntry()) return

      setPreview(result)
      setSelected(new Set(result.words.filter((word) => !word.existing).map((word) => word.key)))
      setText('')
      setFiles([])
      setRestoredFiles(false)
    } catch (failure) {
      if (isCurrentEntry()) setError(getApiErrorMessage(failure, 'Could not prepare a preview. Try again.'))
    } finally {
      if (mounted.current) setAction(null)
    }
  }

  const prepare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!isOnline() || !isCurrentEntry() || pending || preparationWorker.current || (newSource && !title.trim()) || !inputCount) return

    setAction('prepare')
    setError('')
    setInputResults([])
    setFrequencies(undefined)

    const fail = () => {
      stopPreparation()
      setError('Could not process the text locally. Try again.')
      setAction(null)
    }

    try {
      const worker = new Worker(new URL('../textImport.worker.ts', import.meta.url), { type: 'module' })
      preparationWorker.current = worker
      const isCurrentPreparation = () => {
        if (preparationWorker.current !== worker) return false
        if (isCurrentEntry()) return true

        stopPreparation()
        setAction(null)
        return false
      }
      const failCurrentPreparation = () => { if (isCurrentPreparation()) fail() }
      worker.onerror = failCurrentPreparation
      worker.onmessageerror = failCurrentPreparation
      worker.onmessage = ({ data }: MessageEvent<TextImportWorkerResponse>) => {
        if (!isCurrentPreparation()) return
        if (data.type === 'input') {
          setInputResults((results) => [...results, data.result])
        } else if (data.type === 'complete') {
          stopPreparation()
          setFrequencies(data.frequencies)
          if (data.frequencies.length) void loadDraft(data.frequencies)
          else setAction(null)
        } else {
          fail()
        }
      }
      worker.postMessage({ text, files } satisfies TextImportWorkerRequest)
    } catch {
      fail()
    }
  }

  const clearSubmission = () => {
    setSubmitted(null)
    onRetainAttemptChange(false)
  }

  const clearPreview = () => {
    setPreview(undefined)
    setFrequencies(undefined)
    setInputResults([])
  }

  const cancel = async () => {
    if (!draftId || pending) return

    setAction('cancel')
    setError('')
    try {
      await cancelTextImport(draftId)
      clearPreview()
      if (hasAttemptedConfirmation) clearSubmission()
    } catch (failure) {
      const status = getApiErrorStatus(failure)
      if (status === 404) {
        clearPreview()
        if (hasAttemptedConfirmation) clearSubmission()
      } else if (status === 409) {
        setError('This import was saved. Retry save to finish.')
      } else {
        setError('Could not cancel this preview. Try again.')
      }
    } finally {
      setAction(null)
    }
  }

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!isCurrentEntry() || !draftId || pending) return

    const selection = submitted ?? [...selected]
    setSubmitted(selection)
    onRetainAttemptChange(true)
    setAction('save')
    setError('')
    try {
      const source = await confirmTextImport(draftId, selection)
      await invalidateVocabulary(queryClient)
      if (!mounted.current) return

      clearPreview()
      clearSubmission()
      if (isCurrentEntry()) onSaved(source)
    } catch (failure) {
      if (!isCurrentEntry()) return

      if (getApiErrorStatus(failure) === 404) {
        clearPreview()
        clearSubmission()
        setError('This preview is no longer available. Prepare a new preview.')
      } else {
        if (getApiErrorStatus(failure) === 422) setSubmitted(null)
        setError(getApiErrorMessage(failure, 'Could not confirm the import. Try saving again.'))
      }
    } finally {
      if (mounted.current) setAction(null)
    }
  }

  const removeWord = (key: string, button: HTMLButtonElement) => {
    const buttons = Array.from(button.closest('tbody')?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
    const index = buttons.indexOf(button)
    const nextFocus = buttons[index + 1] ?? buttons[index - 1] ?? saveButton.current
    nextFocus?.focus()
    setSelected((current) => {
      const next = new Set(current)
      next.delete(key)
      return next
    })
  }

  const fileResults = inputResults.length > 0 && (
    <ul aria-label="Import files" className="space-y-2 text-sm">
      {inputResults.map((file, index) => (
        <li key={index} className="flex flex-wrap gap-x-2 text-slate-700 dark:text-slate-300">
          <span className="font-semibold [overflow-wrap:anywhere]">{file.name}</span>
          {'error' in file
            ? <span className="text-red-700 dark:text-red-300">{file.error}</span>
            : <span>{file.wordCount} unique words · {file.occurrences} occurrences</span>}
        </li>
      ))}
    </ul>
  )
  const errorMessage = error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>

  if (frequencies?.length) {
    const skippedWords = preview ? frequencies.length - preview.words.length : 0
    const visibleWords = preview?.words.filter((word) => word.existing || selected.has(word.key))
      ?? frequencies.map(({ key, occurrences }) => ({
        key, phrase: key, existing: false, addedOccurrences: occurrences, totalOccurrences: null,
      })).sort((left, right) => right.addedOccurrences - left.addedOccurrences || left.key.localeCompare(right.key))
    return (
      <form onSubmit={save} className="space-y-4">
        <div>
          <h4
            ref={focusPreviewHeading}
            tabIndex={-1}
            className="text-lg font-bold text-slate-900 dark:text-white"
          >
            Review import
          </h4>
          {newSource && <p className="text-sm text-slate-700 dark:text-slate-300">{title.trim()} · {isPublic ? 'Public' : 'Private'}</p>}
        </div>
        {fileResults}
        {draftId && <p className="text-sm text-slate-700 dark:text-slate-300">
          Remove any new cards you don’t want to add. Frequencies include every word in the confirmed files and text that the server recognizes.
          {skippedWords > 0 && ` ${skippedWords} ${skippedWords === 1 ? 'word form was' : 'word forms were'} skipped because the server does not recognize the characters.`}
        </p>}
        {draftId && <p role="status" className="text-sm font-medium">{selected.size} {selected.size === 1 ? 'new card' : 'new cards'} selected</p>}
        {action === 'preview' && <p role="status" className="text-sm">Checking the Source for existing words…</p>}
        {errorMessage}
        {draftId ? <div className="flex flex-wrap gap-2">
          <Button ref={saveButton} type="submit" isLoading={action === 'save'} disabled={pending}>
            {hasAttemptedConfirmation ? 'Retry save' : newSource ? 'Create source' : 'Save import'}
          </Button>
          <Button type="button" variant="outline" isLoading={action === 'cancel'} disabled={pending} onClick={cancel}>
            Cancel preview
          </Button>
        </div> : !pending && <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => { void loadDraft(frequencies) }}>Retry preview</Button>
          <Button type="button" variant="outline" onClick={() => {
            setError('')
            setFrequencies(undefined)
            setInputResults([])
            setRestoredFiles(files.length > 0)
          }}>Back</Button>
        </div>}
        <div role="region" aria-label="Word frequencies" tabIndex={0} className={`max-h-[min(20rem,55dvh)] overflow-y-auto scroll-pt-10 scroll-pb-2 rounded-xl border border-slate-200 dark:border-white/15 ${controlClass}`}>
          <table className="w-full table-fixed text-left text-sm">
            <thead className="sticky top-0 bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-300">
              <tr>
                <th scope="col" className="px-2 py-2 font-semibold sm:px-3">Word</th>
                <th scope="col" className="w-[22%] px-2 py-2 text-right font-semibold sm:px-3 lg:w-28">Added</th>
                <th scope="col" className="w-[22%] px-2 py-2 text-right font-semibold sm:px-3 lg:w-28">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-white/10">
              {visibleWords.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-3 py-3 text-slate-700 dark:text-slate-300">
                    No words left in the preview. You can still save the frequencies.
                  </td>
                </tr>
              )}
              {visibleWords.map((word) => (
                <tr key={word.key}>
                  <td className="px-2 py-2 sm:px-3">
                    {word.existing ? (
                      <span>
                        {word.phrase}{' '}
                        <span className="ml-2 text-xs text-slate-600 dark:text-slate-400">In dictionary</span>
                      </span>
                    ) : draftId ? (
                      <div className="flex flex-wrap items-center justify-between gap-x-2">
                        <span className="min-w-0">{word.phrase}</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove ${word.phrase} from preview`}
                          disabled={pending || submitted !== null}
                          onClick={(event) => removeWord(word.key, event.currentTarget)}
                        >
                          Remove
                        </Button>
                      </div>
                    ) : word.phrase}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums sm:px-3">{word.addedOccurrences}</td>
                  <td className="px-2 py-2 text-right tabular-nums sm:px-3">{word.totalOccurrences ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </form>
    )
  }

  return (
    <form onSubmit={prepare} className="space-y-4">
      {newSource && (
        <Input label="Title" value={title} onChange={(event) => setTitle(event.target.value)} disabled={pending} required fullWidth />
      )}
      <div className="space-y-2">
        <label htmlFor={`${fieldId}-text`} className="block text-sm font-semibold">Text to analyze</label>
        <textarea
          id={`${fieldId}-text`}
          className="min-h-40 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-base focus:border-primary-500 focus:outline-2 focus:outline-primary-500 dark:border-white/15 dark:bg-slate-950"
          value={text}
          disabled={pending}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <div className="space-y-2">
        <label htmlFor={`${fieldId}-files`} className="block text-sm font-semibold">Upload TXT, SRT, VTT, or EPUB files</label>
        <input
          id={`${fieldId}-files`}
          type="file"
          accept=".txt,.srt,.vtt,.epub"
          multiple
          disabled={pending}
          className={`block max-w-full rounded-lg text-sm text-slate-700 file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:font-semibold dark:text-slate-300 dark:file:bg-slate-800 dark:file:text-slate-100 ${controlClass}`}
          onChange={(event) => {
            setFiles(Array.from(event.target.files ?? []))
            setRestoredFiles(false)
          }}
        />
        {restoredFiles && <p className="text-sm [overflow-wrap:anywhere]">Selected files {files.map((file) => file.name).join(', ')}</p>}
      </div>
      {newSource && (
        <label className="flex min-h-11 w-fit cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" className={controlClass} checked={isPublic} disabled={pending} onChange={(event) => setIsPublic(event.target.checked)} />
          Make source public
        </label>
      )}
      <div role="status" className="text-sm font-semibold empty:sr-only">
        {action === 'prepare' && `Processing locally… ${inputResults.length} of ${inputCount} processed.`}
        {frequencies?.length === 0 && 'No text could be imported.'}
      </div>
      {fileResults}
      {errorMessage}
      <Button type="submit" isLoading={action === 'prepare'} disabled={pending || (newSource && !title.trim()) || !inputCount}>
        Preview import
      </Button>
    </form>
  )
}
