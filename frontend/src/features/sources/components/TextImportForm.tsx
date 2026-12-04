import { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { UNSAFE_NavigationContext, useLocation, type Location } from 'react-router-dom'
import { Button, Input } from 'src/features/shared/components/ui'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'
import { getApiErrorMessage } from 'src/lib/apiError'
import { isOnline } from 'src/lib/connection'
import { saveTextImport, type ImportFrequency } from '../api/textImports'
import type { ImportFileResult } from '../textImport'
import type { TextImportWorkerRequest, TextImportWorkerResponse } from '../textImport.worker'
import type { Source } from '../types'

const controlClass = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500'
const focusPreviewHeading = (node: HTMLHeadingElement | null) => { node?.focus() }

type TextImportFormProps = { open: boolean; sourceId?: number; onSaved: (source: Source) => void }

export const TextImportForm = ({ open, ...props }: TextImportFormProps) => open ? <TextImportAttempt {...props} /> : null

const TextImportAttempt = ({ sourceId, onSaved }: Omit<TextImportFormProps, 'open'>) => {
  const queryClient = useQueryClient()
  const location = useLocation()
  const { navigator } = useContext(UNSAFE_NavigationContext)
  const fieldId = useId()
  const saveButton = useRef<HTMLButtonElement>(null)
  const mounted = useRef(false)
  const preparationWorker = useRef<Worker | null>(null)
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [restoredFiles, setRestoredFiles] = useState(false)
  const [inputResults, setInputResults] = useState<ImportFileResult[]>([])
  const [frequencies, setFrequencies] = useState<ImportFrequency[]>()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [action, setAction] = useState<'prepare' | 'save' | null>(null)
  const [error, setError] = useState('')
  const pending = action !== null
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

  const prepare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!isCurrentEntry() || pending || preparationWorker.current || (newSource && !title.trim()) || !inputCount) return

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
          setSelected(new Set(data.frequencies.map(({ key }) => key)))
          setAction(null)
        } else {
          fail()
        }
      }
      worker.postMessage({ text, files } satisfies TextImportWorkerRequest)
    } catch {
      fail()
    }
  }

  const cancel = () => {
    setFrequencies(undefined)
    setInputResults([])
    setRestoredFiles(files.length > 0)
    setError('')
  }

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!isOnline() || !isCurrentEntry() || !frequencies?.length || !selected.size || pending) return

    const destination = sourceId === undefined ? { source: { title: title.trim() } } : { sourceId }
    setAction('save')
    setError('')
    try {
      const source = await saveTextImport({
        ...destination,
        frequencies: frequencies.filter(({ key }) => selected.has(key)),
      })
      await invalidateVocabulary(queryClient)
      if (isCurrentEntry()) {
        setText('')
        setFiles([])
        setRestoredFiles(false)
        setFrequencies(undefined)
        setInputResults([])
        onSaved(source)
      }
    } catch (failure) {
      if (isCurrentEntry()) setError(getApiErrorMessage(failure, 'Could not save the import. Try again.'))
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
    const visibleWords = frequencies.filter(({ key }) => selected.has(key))
      .sort((left, right) => right.occurrences - left.occurrences || left.key.localeCompare(right.key))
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
          {newSource && <p className="text-sm text-slate-700 dark:text-slate-300">{title.trim()}</p>}
        </div>
        {fileResults}
        <p className="text-sm text-slate-700 dark:text-slate-300">
          Remove any words you don’t want to save. Saving adds the occurrences shown here to the dictionary.
        </p>
        <p role="status" className="text-sm font-medium">{selected.size} {selected.size === 1 ? 'word' : 'words'} selected</p>
        {errorMessage}
        <div className="flex flex-wrap gap-2">
          <Button ref={saveButton} type="submit" isLoading={action === 'save'} disabled={pending || !selected.size}>
            {newSource ? 'Create source' : 'Save import'}
          </Button>
          <Button type="button" variant="outline" disabled={pending} onClick={cancel}>
            Cancel preview
          </Button>
        </div>
        <div role="region" aria-label="Word frequencies" tabIndex={0} className={`max-h-[min(20rem,55dvh)] overflow-y-auto scroll-pt-10 scroll-pb-2 rounded-xl border border-slate-200 dark:border-white/15 ${controlClass}`}>
          <table className="w-full table-fixed text-left text-sm">
            <thead className="sticky top-0 bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-300">
              <tr>
                <th scope="col" className="px-2 py-2 font-semibold sm:px-3">Word</th>
                <th scope="col" className="w-[22%] px-2 py-2 text-right font-semibold sm:px-3 lg:w-28">Added</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-white/10">
              {visibleWords.length === 0 && (
                <tr>
                  <td colSpan={2} className="px-3 py-3 text-slate-700 dark:text-slate-300">
                    No words left in the preview.
                  </td>
                </tr>
              )}
              {visibleWords.map((word) => (
                <tr key={word.key}>
                  <td className="px-2 py-2 sm:px-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-2">
                      <span className="min-w-0">{word.key}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${word.key} from preview`}
                        disabled={pending}
                        onClick={(event) => removeWord(word.key, event.currentTarget)}
                      >
                        Remove
                      </Button>
                    </div>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums sm:px-3">{word.occurrences}</td>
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
