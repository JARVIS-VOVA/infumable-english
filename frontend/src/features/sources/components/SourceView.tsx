import React from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import {
  onlineManager, useMutation, useQueryClient, type QueryClient, type QueryFilters, type QueryKey,
} from '@tanstack/react-query'
import { useDropzone } from 'react-dropzone'
import { BaseLayout } from 'src/features/shared/components/BaseLayout'
import { Button, Card, IconButton, Input, Textarea } from 'src/features/shared/components/ui'
import { PaginationControls } from 'src/features/shared/components/PaginationControls'
import ROUTES from 'src/constants/routes'
import api from 'src/lib/axios'
import { sourceKey, useSource } from '../api/getSource'
import { sourceTermKey, sourceTermsKey, useSourceTerm, useSourceTerms } from '../api/getSourceTerms'
import { TermForm } from 'src/features/terms/components/TermForm'
import { useUser } from 'src/features/auth/api/getUser'
import { useUpdateSource } from '../api/updateSource'
import { useDeleteSource } from '../api/deleteSource'
import type { SourceDetails } from '../types'
import { createTermsBulk, type BulkCreateTermInput } from 'src/features/terms/api/createTermsBulk'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'
import type { Term } from 'src/features/terms/types'
import { getApiErrorMessage, isApiAccessError } from 'src/lib/apiError'
import { isOnline } from 'src/lib/connection'
import { RequestState } from 'src/features/shared/components/RequestState'
import { SourceDuplicates } from './SourceDuplicates'
import { TextImportForm } from './TextImportForm'
import { TermProgress } from 'src/features/terms/components/TermProgress'
import { SpeakButton } from 'src/features/shared/components/SpeakButton'
import { HiddenText } from 'src/features/shared/components/HiddenText'
import { TermRecallButtons } from 'src/features/shared/components/TermRecallButtons'
import { DeleteButton, EditButton } from 'src/features/shared/components/ActionIconButtons'
import { useDictionaryLearning } from './useDictionaryLearning'
import { useSourceTranslation } from './useSourceTranslation'
import { ArrowLeft, Languages, Loader2, RotateCcw } from 'lucide-react'
import { MAX_TRANSLATION_CARDS } from '../api/translateSourceSelection'
import { SourceProgressSummary } from './SourceProgressSummary'
import { useDebouncedValue } from 'src/features/shared/hooks/useDebouncedValue'

type TermsTab = 'unlearned' | 'learnt' | 'duplicates'
type SourceSettings = { title: string; description: string }

const isCurrentRead = (queryClient: QueryClient, key: QueryKey, renderedData: unknown) => {
  const read = queryClient.getQueryState(key)
  return read?.status === 'success' && read.fetchStatus === 'idle' && !read.isInvalidated && read.data === renderedData
}

const SourcePage = ({ sourceId, viewerId, termParam, translationLanguage }: {
  sourceId: number; viewerId: number; termParam: string | null; translationLanguage?: string | null
}) => {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const cardHeading = React.useRef<HTMLHeadingElement>(null)
  const showFocusedTerm = termParam !== null
  const parsedTermId = Number(termParam)
  const focusedTermId = termParam && /^[1-9]\d*$/.test(termParam) && Number.isSafeInteger(parsedTermId) ? parsedTermId : null
  const { data: source, isFetchedAfterMount, error, refetch, isFetching } = useSource(sourceId, viewerId)
  const updateSourceMutation = useUpdateSource()
  const deleteSourceMutation = useDeleteSource()
  const [activeTermsTab, setActiveTermsTab] = React.useState<TermsTab>('unlearned')
  const [activeAddTab, setActiveAddTab] = React.useState<'manual' | 'analyze' | 'xlsx' | null>(null)
  const [editSource, setEditSource] = React.useState<{ original: SourceSettings; draft: SourceSettings } | null>(null)
  const [editingTerm, setEditingTerm] = React.useState<Term | null>(null)
  const [importFileName, setImportFileName] = React.useState('')
  const [importTerms, setImportTerms] = React.useState<BulkCreateTermInput[]>([])
  const [importError, setImportError] = React.useState('')
  const [isParsingImportFile, setIsParsingImportFile] = React.useState(false)
  const [termsPage, setTermsPage] = React.useState(1)
  const [termsSearch, setTermsSearch] = React.useState('')
  const [termsAccessBlocked, setTermsAccessBlocked] = React.useState(false)
  const isLoading = !isFetchedAfterMount && !error
  const learntCount = source?.learntCount
  const isOwner = source?.userId === viewerId && learntCount !== undefined
  const isTextImportOpen = activeAddTab === 'analyze'
  const sourceEditor = isOwner ? editSource : null
  const isSavingSource = updateSourceMutation.isPending
  const sourceAccessLost = isApiAccessError(error)
  const canLoadTerms = !isLoading && !sourceAccessLost && (isOwner || (!error && !!source))
  const checkingPublishedSource = canLoadTerms && !isOwner && !isCurrentRead(queryClient, sourceKey(sourceId, viewerId), source)
  const showDuplicates = isOwner && activeTermsTab === 'duplicates'
  const learntFilter = isOwner ? activeTermsTab === 'learnt' : undefined
  const searchFilter = termsSearch.trim() || undefined
  const debouncedSearchFilter = useDebouncedValue(searchFilter, 2000)
  const isSearchPending = !showFocusedTerm && searchFilter !== debouncedSearchFilter
  const {
    data: termsResult,
    error: termsError,
    isSuccess: termsReadSucceeded,
    isFetching: isFetchingTerms,
    refetch: refetchTerms,
  } = useSourceTerms(sourceId, viewerId, termsPage, learntFilter, debouncedSearchFilter, canLoadTerms && !showDuplicates && !showFocusedTerm && searchFilter === debouncedSearchFilter)
  const isSearchingTerms = !showFocusedTerm && (searchFilter !== debouncedSearchFilter || isFetchingTerms)
  const focusedRead = useSourceTerm(sourceId, viewerId, focusedTermId, canLoadTerms && isOwner)
  const termsAreCurrent = isOwner || isCurrentRead(queryClient, sourceTermsKey(sourceId, viewerId, termsPage, learntFilter, debouncedSearchFilter), termsResult)
  const termsResponse = termsAreCurrent ? termsResult?.page : undefined
  const termsMeta = termsResponse?.meta
  const fallbackPage = termsResult?.fallbackPage
  const termsAccessDenied = !showFocusedTerm && isApiAccessError(termsError)
  const termsAccessLost = !showDuplicates && (termsAccessDenied || termsAccessBlocked)
  const accessLost = sourceAccessLost || termsAccessLost
  const canReadSource = canLoadTerms && !accessLost
  const cardUnavailable = showFocusedTerm && (
    !isOwner || focusedTermId === null || isApiAccessError(focusedRead.error) ||
    (focusedRead.isFetchedAfterMount && focusedRead.data?.card === null)
  )
  const focusedTerm = focusedRead.isFetchedAfterMount && !cardUnavailable ? focusedRead.data?.card : undefined
  const isRefreshingTerms = showFocusedTerm ? focusedRead.isFetching && !!focusedTerm : isFetchingTerms && !!termsResponse
  const translation = useSourceTranslation(sourceId, viewerId, isOwner && canReadSource && (!showFocusedTerm || !!focusedTerm))
  const translationResults = translation.feedback && 'results' in translation.feedback ? translation.feedback.results : []
  const translatedCount = translationResults.filter(({ outcome }) => outcome === 'applied').length
  const skippedCount = translationResults.filter(({ outcome }) => outcome === 'skipped').length
  const failedCount = translationResults.filter(({ outcome }) => outcome === 'failed').length
  const activeEditor = isOwner && !cardUnavailable ? editingTerm : null
  const listedTerms = showFocusedTerm ? (focusedTerm ? [focusedTerm] : []) : (termsError || isSearchPending ? [] : (termsResponse?.data ?? []))
  const displayedTerms = activeEditor && !listedTerms.some((term) => term.id === activeEditor.id)
    ? [activeEditor, ...listedTerms]
    : listedTerms
  const selectableDisplayedTerms = displayedTerms.flatMap((term) => term.phrase ? [{ id: term.id, phrase: term.phrase }] : [])
  const selectedDisplayedCount = selectableDisplayedTerms.filter((card) =>
    translation.selected.some(({ id, phrase }) => id === card.id && phrase === card.phrase)).length
  const allDisplayedSelected = selectableDisplayedTerms.length > 0 && selectedDisplayedCount === selectableDisplayedTerms.length
  const someDisplayedSelected = selectedDisplayedCount > 0 && !allDisplayedSelected
  const selectAllRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someDisplayedSelected
  }, [someDisplayedSelected])

  if (termsAccessDenied && !termsAccessBlocked) setTermsAccessBlocked(true)
  if (termsReadSucceeded && termsAccessBlocked) setTermsAccessBlocked(false)
  if ((accessLost || cardUnavailable) && editingTerm) setEditingTerm(null)

  if (!showFocusedTerm && !showDuplicates && fallbackPage !== undefined && !accessLost && !termsError && !isFetchingTerms) {
    setTermsPage(fallbackPage)
  }

  React.useEffect(() => {
    if (showFocusedTerm && canReadSource) cardHeading.current?.focus()
  }, [showFocusedTerm, canReadSource])

  const clearImportState = React.useCallback(() => {
    setImportFileName('')
    setImportTerms([])
    setImportError('')
  }, [])

  const parseExcelFile = React.useCallback(
    async (file: File) => {
      clearImportState()
      setImportFileName(file.name)
      setIsParsingImportFile(true)
      try {
        const XLSX = await import('xlsx')
        const buffer = await file.arrayBuffer()
        const workbook = XLSX.read(buffer, { type: 'array' })
        const firstSheetName = workbook.SheetNames[0]

        if (!firstSheetName) {
          setImportError('The selected file has no worksheet.')
          return
        }

        const firstSheet = workbook.Sheets[firstSheetName]
        const rows = XLSX.utils.sheet_to_json<{ A?: string; B?: string; __rowNum__: number }>(firstSheet, {
          header: 'A',
          raw: false,
          blankrows: false,
        })

        const parsedTerms = rows
          .map((row) => ({
            phrase: (row.A ?? '').replaceAll('\u0000', '').trim(),
            meaning: (row.B ?? '').replaceAll('\u0000', '').trim() || null,
            sourceId,
            rowNumber: row.__rowNum__ + 1,
          }))
          .filter(({ phrase, meaning }) => phrase || meaning)

        const missingPhrases = parsedTerms.filter(({ phrase }) => !phrase).map(({ rowNumber }) => rowNumber)
        if (missingPhrases.length > 0) {
          const label = missingPhrases.length === 1 ? 'row' : 'rows'
          setImportError(`Add a word or phrase in column A on Excel ${label} ${missingPhrases.join(', ')}.`)
          return
        }

        if (parsedTerms.length === 0) {
          setImportError('No importable rows found. Add a word or phrase in column A.')
          return
        }

        setImportTerms(parsedTerms)
      } catch (err) {
        setImportError(getApiErrorMessage(err, 'Could not parse the Excel file.'))
      } finally {
        setIsParsingImportFile(false)
      }
    },
    [clearImportState, sourceId]
  )

  React.useEffect(() => {
    if (!isOwner) return

    const prefix = sourceKey(sourceId, viewerId)
    const ownerReads: QueryFilters = {
      queryKey: prefix,
      predicate: ({ queryKey }) => queryKey.length === prefix.length || queryKey[prefix.length] === 'terms',
    }
    const invalidateOnDisconnect = (connected: boolean) => {
      if (connected) return

      // NOTE: Cancel pre-disconnect replies before marking every cached tab and page stale.
      void queryClient.cancelQueries(ownerReads)
      void queryClient.invalidateQueries({ ...ownerReads, refetchType: 'none' })
    }
    if (!onlineManager.isOnline()) invalidateOnDisconnect(false)

    return onlineManager.subscribe(invalidateOnDisconnect)
  }, [isOwner, queryClient, sourceId, viewerId])

  const hasCurrentLearningReads = () => {
    if (!isOwner || accessLost || !isOnline() || !isCurrentRead(queryClient, sourceKey(sourceId, viewerId), source)) return false
    if (showDuplicates) return true
    if (showFocusedTerm) return !!focusedTerm && isCurrentRead(queryClient, sourceTermKey(sourceId, viewerId, focusedTermId), focusedRead.data)
    return !!termsResponse && isCurrentRead(queryClient, sourceTermsKey(sourceId, viewerId, termsPage, learntFilter, debouncedSearchFilter), termsResult)
  }
  const learning = useDictionaryLearning(sourceId, viewerId, hasCurrentLearningReads)

  const reloadTerms = async () => {
    const sourceResult = await refetch()
    if (!sourceResult.isSuccess) return
    if (showFocusedTerm && (!focusedTermId || sourceResult.data.userId !== viewerId || sourceResult.data.learntCount === undefined)) return
    const retryTerms = showFocusedTerm ? focusedRead.refetch : refetchTerms
    if (showDuplicates || (await retryTerms()).isSuccess) learning.clearConflict()
  }

  const retrySourceAccess = async () => {
    const result = await refetch()
    if (result.isSuccess) await refetchTerms()
  }

  const deleteTermMutation = useMutation({
    mutationFn: (termId: number) => api.delete(`/api/v1/terms/${termId}`),
    onSuccess: async () => {
      await invalidateVocabulary(queryClient)
      toast.success('Term deleted')
    },
    onError: () => {
      toast.error('Could not delete term')
    },
  })

  const importTermsMutation = useMutation({
    mutationFn: createTermsBulk,
    onMutate: () => setImportError(''),
    onSuccess: async (savedTerms) => {
      await invalidateVocabulary(queryClient)
      const count = savedTerms.length
      toast.success(count === 0
        ? 'No cards changed. This source already covers the imported rows.'
        : `${count} ${count === 1 ? 'card' : 'cards'} added or updated from Excel.`)
      clearImportState()
    },
    onError: (err) => {
      setImportError(getApiErrorMessage(err, 'Could not import terms from Excel'))
    },
  })

  const onDropExcelFile = React.useCallback(
    async (acceptedFiles: File[]) => {
      const selectedFile = acceptedFiles[0]
      if (!selectedFile) return
      await parseExcelFile(selectedFile)
    },
    [parseExcelFile]
  )

  const { getRootProps, getInputProps, isDragActive, fileRejections, open } = useDropzone({
    accept: {
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
      'application/vnd.ms-excel': ['.xls'],
    },
    multiple: false,
    noClick: true,
    disabled: isParsingImportFile || importTermsMutation.isPending,
    onDrop: onDropExcelFile,
  })

  React.useEffect(() => {
    if (fileRejections.length === 0) return
    toast.error('Only .xlsx and .xls files are supported.')
  }, [fileRejections])

  const updateSourceDraft = (changes: Partial<SourceSettings>) => {
    setEditSource((editor) => editor && { ...editor, draft: { ...editor.draft, ...changes } })
  }

  const openSourceEditor = () => {
    const read = queryClient.getQueryState<SourceDetails>(sourceKey(sourceId, viewerId))
    const latest = read?.data
    if (latest?.userId !== viewerId || latest.learntCount === undefined || isApiAccessError(read?.error)) return

    const settings = { title: latest.title, description: latest.description ?? '' }
    setEditSource({ original: settings, draft: settings })
  }

  const handleSaveSource = async () => {
    if (!source || !sourceEditor || isSavingSource) return

    const { original, draft } = sourceEditor
    const title = draft.title.trim()
    const description = draft.description.trim()
    if (!title) return

    const changes: { title?: string; description?: string | null } = {}
    if (title !== original.title.trim()) changes.title = title
    if (description !== original.description.trim()) changes.description = description || null
    if (Object.keys(changes).length === 0) {
      setEditSource(null)
      return
    }

    try {
      await updateSourceMutation.mutateAsync({ id: source.id, source: changes })
      toast.success('Source updated')
      setEditSource(null)
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not update source'))
    }
  }

  const handleDeleteSource = async () => {
    if (!source) return

    const confirmed = window.confirm(`Delete source "${source.title}"? This action cannot be undone.`)
    if (!confirmed) return

    try {
      await deleteSourceMutation.mutateAsync(source.id)
      toast.success('Source deleted')
      navigate(ROUTES.mySources)
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not delete source'))
    }
  }

  const handleImportTerms = async () => {
    if (importTerms.length === 0 || importTermsMutation.isPending) return
    try {
      await importTermsMutation.mutateAsync(importTerms)
    } catch {
      // NOTE: The mutation reports the error and keeps the parsed file ready to retry.
    }
  }

  const ownerEmptyMessage = activeTermsTab === 'unlearned' ? 'No unlearned terms.' : 'No learnt terms yet.'

  const changeTermsPage = (page: number) => {
    setEditingTerm(null)
    setTermsPage(page)
  }

  const changeTermsSearch = (value: string) => {
    setEditingTerm(null)
    setTermsPage(1)
    setTermsSearch(value)
  }

  const selectTermsTab = (tab: TermsTab) => {
    if (tab === activeTermsTab) return

    setActiveTermsTab(tab)
    changeTermsPage(1)
  }

  const toggleAddTab = (tab: 'manual' | 'analyze' | 'xlsx') => {
    setActiveAddTab((current) => (current === tab ? null : tab))
  }

  return (
    <BaseLayout title="Source" isLoading={isLoading || checkingPublishedSource}>
      {(isLoading || checkingPublishedSource) && <RequestState title="Loading source…" />}
      {error && !termsAccessLost && (
        <RequestState isError title="Could not load source" message={sourceAccessLost ? 'This source may be unavailable.' : 'The app server could not load this source.'} action="Try again" onAction={() => { void refetch() }} isLoading={isFetching} />
      )}
      {termsAccessLost && (
        <RequestState isError title="Could not load terms" message="This source may be unavailable. Try again to check your access." action="Try again" onAction={() => { void retrySourceAccess() }} isLoading={isFetching || isFetchingTerms} />
      )}

      {source && canReadSource && !checkingPublishedSource && (
        <div className="space-y-8">
          <Card padding="lg">
            {sourceEditor ? (
              <div className="space-y-4">
                <Input
                  label="Title"
                  value={sourceEditor.draft.title}
                  onChange={(event) => updateSourceDraft({ title: event.target.value })}
                  disabled={isSavingSource}
                  autoFocus
                  fullWidth
                />
                <Textarea
                  label="Description (optional)"
                  placeholder="Short description or a link to the original material, for example a YouTube video URL"
                  value={sourceEditor.draft.description}
                  onChange={(event) => updateSourceDraft({ description: event.target.value })}
                  disabled={isSavingSource}
                  fullWidth
                />
              </div>
            ) : (
              <>
                <h2 className="text-2xl sm:text-3xl font-black italic uppercase tracking-tight [overflow-wrap:anywhere]">{source.title}</h2>
                {source.description && (
                  <p className="mt-2 text-slate-600 dark:text-slate-300 whitespace-pre-line [overflow-wrap:anywhere]">{source.description}</p>
                )}
              </>
            )}
            <div className="flex flex-wrap gap-2 mt-4">
              <span className="text-[10px] uppercase font-black tracking-widest px-2 py-1 rounded-full border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300">
                {source.termsCount} terms
              </span>
            </div>
            {isOwner && (
              <div className="mt-4">
                <SourceProgressSummary progress={source} />
              </div>
            )}
            {isOwner && (
              <div className="flex flex-wrap gap-2 mt-5">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => navigate(ROUTES.sourcePractice(source.id))}
                >
                  Practice
                </Button>
                {sourceEditor ? (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      isLoading={isSavingSource}
                      disabled={!sourceEditor.draft.title.trim()}
                      onClick={handleSaveSource}
                    >
                      Save
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isSavingSource}
                      onClick={() => setEditSource(null)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <EditButton label="Edit source" onClick={openSourceEditor} />
                )}
                <DeleteButton
                  label="Delete source"
                  isLoading={deleteSourceMutation.isPending}
                  onClick={handleDeleteSource}
                />
                {source.resetProgressSnapshot && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={learning.disabled}
                    onClick={() => learning.reset(source.title, source.resetProgressSnapshot!)}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    Reset progress
                  </Button>
                )}
                <div className="basis-full flex flex-wrap gap-2 pt-2">
                  <Button
                    size="sm"
                    variant={activeAddTab === 'manual' ? 'primary' : 'outline'}
                    onClick={() => toggleAddTab('manual')}
                  >
                    Add Term Manually
                  </Button>
                  <Button
                    size="sm"
                    variant={isTextImportOpen ? 'primary' : 'outline'}
                    aria-expanded={isTextImportOpen}
                    aria-controls={`text-import-${source.id}`}
                    onClick={() => toggleAddTab('analyze')}
                  >
                    Analyze Text
                  </Button>
                  <Button
                    size="sm"
                    variant={activeAddTab === 'xlsx' ? 'primary' : 'outline'}
                    onClick={() => toggleAddTab('xlsx')}
                  >
                    Import from Excel
                  </Button>
                </div>
              </div>
            )}
            {isOwner && !learning.online && <p role="status" className="mt-4 text-sm">Reconnect to update progress.</p>}
            {isOwner && learning.online && (isFetching || isRefreshingTerms) && (
              <p role="status" className="mt-4 text-sm">Refreshing learning progress…</p>
            )}
            {isOwner && learning.needsRetry && (
              <div role="alert" className="mt-4 flex flex-wrap items-center gap-3">
                <p className="text-sm text-red-700 dark:text-red-300">Could not confirm the progress update.</p>
                <Button variant="outline" size="sm" disabled={!learning.online || learning.isBusy} onClick={learning.retry}>Retry update</Button>
              </div>
            )}
            {isOwner && learning.hasConflict && (
              <div className="mt-4">
                <RequestState isError title="Learning progress changed" message="Reload the source before updating your progress." action="Reload terms" onAction={() => { void reloadTerms() }} isLoading={isFetching || (showFocusedTerm ? focusedRead.isFetching : isFetchingTerms)} />
              </div>
            )}
          </Card>

          {isOwner && !showFocusedTerm && (activeAddTab !== null || isTextImportOpen) && (
            <Card padding="lg">
              {activeAddTab === 'manual' && (
                <div className="mt-6">
                  <TermForm
                    sourceId={source.id}
                    onSuccess={() => { toast.success('Term created') }}
                  />
                </div>
              )}

              <div id={`text-import-${source.id}`} hidden={!isTextImportOpen} className="mt-6">
                <TextImportForm open={isTextImportOpen} sourceId={source.id} onSaved={() => { toast.success('Text import saved') }} />
              </div>

              {activeAddTab === 'xlsx' && (
                <div className="mt-6 space-y-4">
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Put the word or phrase in column A and the optional translation in column B. Blank rows are skipped.
                  </p>
                  <div
                    {...getRootProps()}
                    className={`rounded-2xl border border-dashed p-4 transition-colors sm:p-6 ${isDragActive
                      ? 'border-primary-500 bg-primary-500/5'
                      : 'border-slate-300 dark:border-white/15'
                      }`}
                  >
                    <input {...getInputProps()} />
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      Drag and drop an Excel file here, or use the button to choose a file.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={open}
                        disabled={isParsingImportFile || importTermsMutation.isPending}
                      >
                        Choose .xlsx / .xls file
                      </Button>
                      {importFileName && (
                        <span className="text-xs font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
                          {importFileName}
                        </span>
                      )}
                    </div>
                  </div>
                  {(isParsingImportFile || importTermsMutation.isPending) && (
                    <p className="text-xs font-black uppercase tracking-widest text-primary-500">
                      {isParsingImportFile ? 'Parsing file...' : 'Uploading terms...'}
                    </p>
                  )}
                  {importTerms.length > 0 && (
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
                      {importTerms.length} {importTerms.length === 1 ? 'row' : 'rows'} ready to upload
                    </p>
                  )}
                  {importError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{importError}</p>}
                  <Button
                    type="button"
                    variant="primary"
                    isLoading={importTermsMutation.isPending}
                    disabled={importTerms.length === 0 || isParsingImportFile || importTermsMutation.isPending}
                    onClick={handleImportTerms}
                  >
                    Upload terms
                  </Button>
                </div>
              )}
            </Card>
          )}

          <Card padding="lg">
            {isOwner && !showFocusedTerm && (
              <div className="flex flex-wrap gap-3 mb-4" role="group" aria-label="Term views">
                <Button
                  size="sm"
                  variant={activeTermsTab === 'unlearned' ? 'primary' : 'outline'}
                  aria-pressed={activeTermsTab === 'unlearned'}
                  onClick={() => selectTermsTab('unlearned')}
                >
                  Unlearned ({source.unlearntCount})
                </Button>
                <Button
                  size="sm"
                  variant={activeTermsTab === 'learnt' ? 'primary' : 'outline'}
                  aria-pressed={activeTermsTab === 'learnt'}
                  onClick={() => selectTermsTab('learnt')}
                >
                  Learnt ({learntCount})
                </Button>
                <Button
                  size="sm"
                  variant={showDuplicates ? 'primary' : 'outline'}
                  aria-pressed={showDuplicates}
                  onClick={() => selectTermsTab('duplicates')}
                >
                  Duplicates
                </Button>
              </div>
            )}

            {showDuplicates ? (
              <SourceDuplicates sourceId={sourceId} viewerId={viewerId} />
            ) : (
              <>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h4 ref={cardHeading} tabIndex={showFocusedTerm ? -1 : undefined} className="text-2xl font-black italic uppercase tracking-tighter">
                    {showFocusedTerm ? 'Card details' : 'Terms'}
                  </h4>
                  {showFocusedTerm && (
                    <Link to={`/sources/${sourceId}`} replace className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">
                      <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                      Back to all terms
                    </Link>
                  )}
                </div>
                {!showFocusedTerm && (
                  <div className="relative mb-4 w-full sm:max-w-sm">
                    <Input
                      type="search"
                      aria-label="Search terms"
                      placeholder="Search word or definition"
                      value={termsSearch}
                      onChange={(event) => changeTermsSearch(event.target.value)}
                      className="pr-16"
                      containerClassName="w-full"
                    />
                    {isSearchingTerms && (
                      <span role="status" aria-label="Searching terms" className="pointer-events-none absolute right-10 top-1/2 -translate-y-1/2">
                        <Loader2 className="h-4 w-4 animate-spin text-slate-400" aria-hidden />
                      </span>
                    )}
                  </div>
                )}
                {isOwner && !cardUnavailable && (displayedTerms.length > 0 || translation.selected.length > 0) && (
                  <div className={`space-y-2 text-sm ${showFocusedTerm ? '' : 'mb-4 border-b border-slate-200 pb-4 dark:border-white/10'}`}>
                    {!showFocusedTerm && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <label className="flex items-center gap-2">
                          <input
                            ref={selectAllRef}
                            type="checkbox"
                            className="size-4"
                            aria-label="Select all words"
                            checked={allDisplayedSelected}
                            disabled={!selectableDisplayedTerms.length || (!allDisplayedSelected && translation.selected.length >= MAX_TRANSLATION_CARDS)}
                            onChange={() => translation.toggleMany(selectableDisplayedTerms, !allDisplayedSelected)}
                          />
                          <span className="tabular-nums text-slate-600 dark:text-slate-300">
                            {translation.selected.length} / {MAX_TRANSLATION_CARDS} selected
                          </span>
                        </label>
                        {translation.selected.length > 0 && (
                          <>
                            <IconButton
                              size="sm"
                              variant="glass"
                              title={!translation.online ? 'Reconnect to translate.' : !translation.key ? 'Connect or verify a translation key in Settings.' : !translationLanguage ? 'Choose a translation language in Settings.' : 'Translate'}
                              aria-label={!translation.online ? 'Translate (reconnect to translate)' : !translation.key ? 'Translate (connect or verify a translation key in Settings)' : !translationLanguage ? 'Translate (choose a translation language in Settings)' : 'Translate'}
                              disabled={!translation.online || !translation.key || !translationLanguage}
                              onClick={() => { void translation.submit() }}
                            >
                              <Languages className="h-5 w-5" aria-hidden />
                            </IconButton>
                            <Button size="sm" variant="outline" onClick={translation.clear}>Clear selection</Button>
                          </>
                        )}
                      </div>
                    )}
                    <div className="space-y-1 text-slate-600 dark:text-slate-300">
                      {!translation.online && <p role="status">Reconnect to translate.</p>}
                      {translation.online && !translationLanguage && <p>Choose a translation language in <Link className="underline" to={ROUTES.settings}>Settings</Link>.</p>}
                      {translation.online && translation.connections.isError && (
                        <p role="alert">
                          Could not check connected providers.{' '}
                          <button type="button" className="underline" onClick={() => { void translation.connections.refetch() }}>Try again</button>
                        </p>
                      )}
                      {translation.online && translation.connections.isFetching && !translation.key && <p>Checking connected providers…</p>}
                      {translation.online && translation.connections.isSuccess && translation.keys.length === 0 && <p>Add or verify a translation key in Settings.</p>}
                    </div>
                    {translation.pending > 0 && (
                      <p role="status">{translation.pending === 1 ? 'Translating…' : `${translation.pending} translation requests in progress…`}</p>
                    )}
                    {translation.feedback && 'error' in translation.feedback && (
                      <p role="alert" className="text-red-700 dark:text-red-300">{translation.feedback.error}</p>
                    )}
                    {!!translationResults.length && (
                      <p role="status">
                        {translatedCount} translated
                        {skippedCount > 0 && `, ${skippedCount} skipped (already translated or changed)`}
                        {failedCount > 0 && `, ${failedCount} without a usable result`}.
                      </p>
                    )}
                  </div>
                )}
                {cardUnavailable && <RequestState isError title="Card unavailable" message="This card could not be found in this source." />}
                {showFocusedTerm && !cardUnavailable && (focusedRead.error ? (
                  <RequestState isError title="Could not load card" action="Try again" onAction={() => { void focusedRead.refetch() }} isLoading={focusedRead.isFetching} />
                ) : !focusedTerm && <RequestState title="Loading card…" />)}
                {!showFocusedTerm && termsError && (
                  <RequestState isError title="Could not load terms" action="Try again" onAction={() => { void refetchTerms() }} isLoading={isFetchingTerms} />
                )}
                {!showFocusedTerm && !termsError && (isSearchPending || !termsResponse) && <RequestState title="Loading terms…" />}
                {!showFocusedTerm && !termsError && !isSearchPending && termsResponse?.data.length === 0 && (
                  <p className="text-slate-500">
                    {debouncedSearchFilter
                      ? 'No terms match your search.'
                      : (isOwner ? ownerEmptyMessage : 'This source has no terms.')}
                  </p>
                )}
                <div className="space-y-3">
                  {displayedTerms.map((term) => {
                    const selectedCard = translation.selected.find(({ id }) => id === term.id)
                    return (
                      <div key={term.id} className={`border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-3 ${
                        activeEditor?.id === term.id ? '' : 'relative cursor-pointer'
                      }`}>
                        {activeEditor?.id === term.id ? (
                          <TermForm
                            sourceId={source.id}
                            initialValues={activeEditor}
                            onSuccess={() => {
                              setEditingTerm(null)
                              toast.success('Term updated')
                            }}
                            onCancel={() => setEditingTerm(null)}
                          />
                        ) : (
                          <>
                            {!showFocusedTerm && (
                              <Link
                                to={`/sources/${sourceId}?term_id=${term.id}`}
                                aria-label={`Open ${term.phrase || term.meaning || 'term'}`}
                                className="absolute inset-0 z-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
                              />
                            )}
                            <div className="pointer-events-none relative z-10 flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start gap-2">
                                  {isOwner && !showFocusedTerm && term.phrase && (
                                    <label className="pointer-events-auto -my-1 -ml-1 grid size-8 shrink-0 cursor-pointer place-items-center pointer-coarse:-my-2 pointer-coarse:-ml-2 pointer-coarse:size-11">
                                      <input
                                        type="checkbox"
                                        className="size-4"
                                        aria-label={`Select for translation: ${term.phrase}`}
                                        checked={selectedCard?.phrase === term.phrase}
                                        disabled={!selectedCard && translation.selected.length >= MAX_TRANSLATION_CARDS}
                                        onChange={() => translation.toggle({ id: term.id, phrase: term.phrase })}
                                      />
                                    </label>
                                  )}
                                  <p className="font-semibold text-base text-slate-900 dark:text-white [overflow-wrap:anywhere]">{term.phrase || term.meaning}</p>
                                </div>
                                {term.phrase && term.meaning && (
                                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 [overflow-wrap:anywhere]">
                                    <HiddenText text={term.meaning} label={`meaning of ${term.phrase}`} />
                                  </p>
                                )}
                                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                                  {term.observedFrequency == null
                                    ? 'Priority unknown'
                                    : `Priority: ${term.observedFrequency}`}
                                </p>
                                {isOwner && <div className="mt-2"><TermProgress term={term} /></div>}
                              </div>
                              {isOwner && (
                                <div className="pointer-events-auto flex flex-wrap gap-2 shrink-0">
                                  <SpeakButton text={term.phrase} />
                                  {!showFocusedTerm && term.learningSnapshot && (
                                    <TermRecallButtons
                                      learnt={!!term.learnt}
                                      disabled={learning.disabled}
                                      onRemember={() => learning.answer(term, 'remember')}
                                      onAlreadyKnow={() => learning.answer(term, 'already_know')}
                                      onLearnAgain={() => learning.answer(term, 'learn_again')}
                                    />
                                  )}
                                  {term.phrase && (
                                    <IconButton
                                      variant="glass"
                                      aria-label={`Translate ${term.phrase}`}
                                      title={!translation.online ? 'Reconnect to translate.' : !translation.key ? 'Connect or verify a translation key in Settings.' : !translationLanguage ? 'Choose a translation language in Settings.' : 'Translate'}
                                      disabled={!translation.online || !translation.key || !translationLanguage}
                                      onClick={() => { void translation.submit([{ id: term.id, phrase: term.phrase }]) }}>
                                      <Languages className="h-5 w-5" aria-hidden />
                                    </IconButton>
                                  )}
                                  <EditButton label="Edit" onClick={() => setEditingTerm(term)} />
                                  <DeleteButton
                                    label="Delete"
                                    isLoading={deleteTermMutation.isPending}
                                    onClick={() => deleteTermMutation.mutate(term.id)}
                                  />
                                </div>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
                {!showFocusedTerm && !termsError && termsMeta && (
                  <PaginationControls
                    currentPage={termsMeta.currentPage}
                    totalPages={termsMeta.totalPages}
                    onPageChange={changeTermsPage}
                    className="mt-6"
                  />
                )}
              </>
            )}
          </Card>
        </div>
      )}
    </BaseLayout>
  )
}

const SourceView = () => {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const { data: currentUser } = useUser()
  const sourceId = Number(id)
  const termParam = searchParams.get('term_id')

  if (!currentUser) return null

  return <SourcePage key={JSON.stringify([currentUser.id, sourceId, termParam])} sourceId={sourceId} viewerId={currentUser.id} termParam={termParam} translationLanguage={currentUser.translationLanguage} />
}

export default SourceView
