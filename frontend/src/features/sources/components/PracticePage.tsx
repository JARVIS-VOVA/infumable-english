import React from 'react'
import { Link, useParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { ArrowLeft, ArrowRight, Check, RotateCcw } from 'lucide-react'
import { BaseLayout } from 'src/features/shared/components/BaseLayout'
import { RequestState } from 'src/features/shared/components/RequestState'
import { Button, Card } from 'src/features/shared/components/ui'
import { useTerms } from 'src/features/terms/api/getTerms'
import { useUpdateTerm } from 'src/features/terms/api/updateTerm'
import type { Term } from 'src/features/terms/types'

const PRACTICE_SIZE = 20
const EMPTY_WORDS: Term[] = []

const PracticeSession = ({ sourceId }: { sourceId: number }) => {
  const { data: response, isLoading, error, refetch, isFetching } = useTerms({ sourceId, learnt: false, perPage: PRACTICE_SIZE, page: 1 })
  // Freeze this set once practice begins; background cache refreshes must not
  // remove learnt cards or reset the user's position in the active session.
  const [sessionWords, setSessionWords] = React.useState<Term[] | null>(null)
  const words = sessionWords ?? response?.data ?? EMPTY_WORDS
  const [index, setIndex] = React.useState(0)
  const [isFlipped, setIsFlipped] = React.useState(false)
  const [isRestarting, setIsRestarting] = React.useState(false)
  const { mutateAsync: saveTerm, isPending: isSaving } = useUpdateTerm()
  const word = words[index]
  const isComplete = words.length > 0 && index >= words.length
  const isBusy = isSaving || isRestarting

  const flip = React.useCallback(() => {
    setSessionWords(words)
    setIsFlipped((flipped) => !flipped)
  }, [words])

  const move = React.useCallback((direction: number) => {
    setSessionWords(words)
    setIndex((current) => Math.min(words.length, Math.max(0, current + direction)))
    setIsFlipped(false)
  }, [words])

  const toggleLearnt = React.useCallback(async () => {
    if (!word || isBusy) return
    setSessionWords(words)
    try {
      await saveTerm({ id: word.id, term: { learnt: !word.learnt } })
      setSessionWords((current) => (current ?? words).map((item) => item.id === word.id ? { ...item, learnt: !word.learnt } : item))
    } catch {
      toast.error('Could not save your progress. Please try again.')
    }
  }, [word, words, isBusy, saveTerm])

  const restart = async () => {
    setIsRestarting(true)
    try {
      const result = await refetch({ throwOnError: true })
      setSessionWords(result.data?.data ?? [])
      setIndex(0)
      setIsFlipped(false)
    } catch {
      toast.error('Could not load the next set. Please try again.')
    } finally {
      setIsRestarting(false)
    }
  }

  React.useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!word || isLoading || isBusy || event.repeat || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, button, a, [contenteditable]')) return
      const action = { Space: flip, Enter: () => { void toggleLearnt() }, ArrowLeft: () => move(-1), ArrowRight: () => move(1) }[event.code]
      if (action) { event.preventDefault(); action() }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [word, isLoading, isBusy, flip, move, toggleLearnt])

  const learntCount = words.filter((item) => item.learnt).length

  return (
    <BaseLayout title="Practice" isLoading={isLoading}>
      <div className="max-w-3xl mx-auto space-y-6">
        <Link to={`/sources/${sourceId}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-700 dark:text-primary-300 hover:underline"><ArrowLeft aria-hidden="true" className="h-4 w-4" />Back to source</Link>
        {isLoading && <RequestState title="Loading your practice set…" />}
        {error && sessionWords === null && <RequestState isError title="Could not load practice" message="Check your connection and try again." action="Try again" onAction={() => { void refetch() }} isLoading={isFetching} />}
        {!isLoading && !(error && sessionWords === null) && (
          <>
            {words.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-600 dark:text-slate-400">
                  <span aria-live="polite">{isComplete ? 'Session complete' : `Card ${index + 1} of ${words.length}`}</span>
                  <span>{learntCount} learnt this session</span>
                </div>
                <progress aria-label="Practice progress" value={Math.min(index, words.length)} max={words.length} className="h-1.5 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-value]:bg-primary-600 [&::-moz-progress-bar]:bg-primary-600 dark:[&::-webkit-progress-bar]:bg-slate-800" />
              </div>
            )}
            <Card padding="lg" className="min-h-80 sm:min-h-96 flex flex-col items-center justify-center text-center">
              {words.length === 0 || isComplete ? (
                <div className="space-y-4 max-w-md">
                  <Check aria-hidden="true" className="mx-auto h-9 w-9 text-primary-600 dark:text-primary-400" />
                  <h2 className="text-3xl font-black italic uppercase tracking-tight">{isComplete ? 'Session complete' : 'All caught up'}</h2>
                  <p className="text-slate-600 dark:text-slate-300">{isComplete ? `You reviewed ${words.length} cards and marked ${learntCount} as learnt.` : 'There are no unlearned words in this source. Add more words or return to the source to review learnt ones.'}</p>
                  {isComplete && <Button onClick={() => { void restart() }} isLoading={isRestarting}><RotateCcw aria-hidden="true" className="h-4 w-4" />Practise remaining words</Button>}
                </div>
              ) : (
                <div className="w-full space-y-6 sm:space-y-8 py-3">
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${word?.learnt ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300'}`}>
                    {word?.learnt && <Check aria-hidden="true" className="h-3.5 w-3.5" />}{word?.learnt ? 'Learnt' : 'Still learning'}
                  </span>
                  <h2 className="text-3xl sm:text-5xl font-black italic uppercase tracking-tight leading-tight [overflow-wrap:anywhere]">{word?.phrase || word?.meaning}</h2>
                  <div className="min-h-20 flex items-center justify-center" aria-live="polite">
                    {isFlipped ? <p className="text-xl sm:text-2xl font-medium leading-relaxed text-slate-700 dark:text-slate-200 [overflow-wrap:anywhere]">{word?.meaning || 'No definition yet. You can add one in the source.'}</p> : <p className="text-sm text-slate-600 dark:text-slate-400">Reveal the definition when you are ready.</p>}
                  </div>
                </div>
              )}
            </Card>
            {word && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <Button variant="outline" onClick={flip} disabled={isBusy}>{isFlipped ? 'Hide definition' : 'Reveal definition'}</Button>
                  <Button variant={word.learnt ? 'outline' : 'primary'} onClick={() => { void toggleLearnt() }} isLoading={isSaving}>{word.learnt ? 'Learn again' : 'Mark learnt'}</Button>
                </div>
                <div className="flex justify-between gap-3">
                  <Button variant="ghost" onClick={() => move(-1)} disabled={index === 0 || isBusy}><ArrowLeft aria-hidden="true" className="h-4 w-4" />Previous</Button>
                  <Button variant="ghost" onClick={() => move(1)} disabled={isBusy}>{index === words.length - 1 ? 'Finish session' : 'Next'}<ArrowRight aria-hidden="true" className="h-4 w-4" /></Button>
                </div>
                <p className="hidden sm:block text-center text-xs text-slate-600 dark:text-slate-400">Space to reveal · Enter to mark learnt · Arrow keys to move</p>
              </div>
            )}
          </>
        )}
      </div>
    </BaseLayout>
  )
}

const PracticePage = () => {
  const sourceId = Number(useParams().id)
  if (!Number.isSafeInteger(sourceId) || sourceId <= 0) {
    return <BaseLayout title="Practice"><RequestState isError title="Source not found" message="Choose a source from your list to start practising." /></BaseLayout>
  }
  return <PracticeSession key={sourceId} sourceId={sourceId} />
}

export default PracticePage
