import React from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check } from 'lucide-react'
import { useUser } from 'src/features/auth/api/getUser'
import { BaseLayout } from 'src/features/shared/components/BaseLayout'
import { RequestState } from 'src/features/shared/components/RequestState'
import { Button, Card, Input } from 'src/features/shared/components/ui'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'
import { updateTerm } from 'src/features/terms/api/updateTerm'
import { getApiErrorMessage, getApiErrorStatus, isApiAccessError } from 'src/lib/apiError'
import {
  presentPracticeCard, saveRecallAnswer,
  type PracticeAnswer, type PracticePresentation, type RecallResult,
} from '../api/recall'
import { readSession, saveSession } from './recallSession'
import { subscribeToTranslationUpdates } from './translationUpdates'
import { TermProgress } from 'src/features/terms/components/TermProgress'
import { HiddenText } from 'src/features/shared/components/HiddenText'
import { SpeakButton } from 'src/features/shared/components/SpeakButton'
import { getLearningStage } from '../utils/learningStage'

type SessionSummary = {
  answered: number
  learnt: number
  remaining?: number
  confirmedAnswer?: { snapshot: string; learnt: boolean }
}
const unconfirmedAnswerError = 'Could not confirm your answer was saved.'
const returnedToLearningFeedback = 'Returned to learning after this answer. Reach the threshold to mark it learnt again.'

const formatAnswerFeedback = ({ card, newlyLearnt, returnedToLearning }: RecallResult, answer: PracticeAnswer) => {
  const phrase = card.phrase || 'This card'
  const translation = answer === 'forgot' && card.phrase && card.meaning ? ` — ${card.meaning}` : ''
  const status = returnedToLearning ? `${returnedToLearningFeedback} `
    : newlyLearnt ? 'Reached the learnt threshold. ' : ''
  return `${phrase}${translation}. ${status}Score after this answer: ${card.successCount} / ${card.learningThreshold}.`
}

const PracticeSession = ({ sourceId, viewerId }: { sourceId: number; viewerId: number }) => {
  const [online, setOnline] = React.useState(() => navigator.onLine)
  const client = useQueryClient()
  const sessionKey = `practice:${viewerId}:${sourceId}`
  const snapshotKey = `${sessionKey}:snapshot`
  const [summary, setSummary] = React.useState(() => {
    const saved = readSession<SessionSummary & { paused?: boolean }>(sessionKey)
    return {
      answered: saved?.answered ?? 0,
      learnt: saved?.learnt ?? 0,
      ...(saved?.remaining === undefined ? {} : { remaining: saved.remaining }),
      ...(saved?.confirmedAnswer ? { confirmedAnswer: saved.confirmedAnswer } : {}),
    }
  })
  const [connectionChecked, setConnectionChecked] = React.useState(false)
  const [presentation, setPresentation] = React.useState<PracticePresentation>()
  const [workingSet, setWorkingSet] = React.useState<NonNullable<PracticePresentation['workingSet']>>([])
  const workingSetRef = React.useRef<NonNullable<PracticePresentation['workingSet']>>([])
  const [activeIndex, setActiveIndex] = React.useState(0)
  const [revealed, setRevealed] = React.useState(false)
  const [typedWord, setTypedWord] = React.useState('')
  const [typedSubmitted, setTypedSubmitted] = React.useState(false)
  const [editing, setEditing] = React.useState(false)
  const [definition, setDefinition] = React.useState('')
  const [feedback, setFeedback] = React.useState('')
  const [error, setError] = React.useState('')
  const [unconfirmedAnswer, setUnconfirmedAnswer] = React.useState<{ snapshot: string; inFlight: boolean }>()
  const [needsCard, setNeedsCard] = React.useState(false)
  const [isSaving, setIsSaving] = React.useState(false)
  const [isReading, setIsReading] = React.useState(false)
  const isBusy = isSaving || isReading
  const blocked = isBusy || needsCard
  const card = presentation?.card
  const busyGuard = React.useRef(false)
  const mounted = React.useRef(false)
  const disconnectCount = React.useRef(0)
  const presentationRequest = React.useRef<AbortController | undefined>(undefined)
  const resumeSnapshot = React.useRef<string | undefined>(undefined)
  const lastRead = React.useRef<PracticePresentation | undefined>(undefined)
  const conflictedRead = React.useRef<PracticePresentation | undefined>(undefined)
  const translatedCards = React.useRef(new Set<number>())
  const cardHeading = React.useRef<HTMLHeadingElement>(null)
  const currentSummary = React.useRef(summary)
  const confirmedFeedback = React.useRef<{ details?: string; returnedToLearning?: boolean }>(undefined)

  const updateSummary = React.useCallback((next: SessionSummary) => {
    currentSummary.current = next
    saveSession(sessionKey, next)
    setSummary(next)
  }, [sessionKey])

  const cancelRead = React.useCallback(() => {
    const request = presentationRequest.current
    presentationRequest.current = undefined
    request?.abort()
  }, [])

  const getResumeSnapshot = React.useCallback(() => resumeSnapshot.current ?? readSession<string>(snapshotKey), [snapshotKey])
  const rememberSnapshot = React.useCallback((snapshot?: string | null) => {
    resumeSnapshot.current = snapshot ?? undefined
    saveSession(snapshotKey, snapshot ?? null)
  }, [snapshotKey])

  const loadCard = React.useCallback(async function readCard(previousSnapshot?: string, preserveDraft = false, preferredCardId?: number) {
    if (!mounted.current || !navigator.onLine) return

    const request = new AbortController()
    cancelRead()
    presentationRequest.current = request
    conflictedRead.current = undefined
    rememberSnapshot(previousSnapshot)
    const { confirmedAnswer } = currentSummary.current
    setIsReading(true)
    setNeedsCard(false)
    setError('')
    try {
      const next = await presentPracticeCard(
        sourceId, { previousSnapshot, answeredSnapshot: confirmedAnswer?.snapshot }, request.signal,
      )
      if (presentationRequest.current !== request || !navigator.onLine) return

      const serverWorkingSet = next.workingSet?.length
        ? next.workingSet
        : next.card && next.snapshot ? [{ card: next.card, snapshot: next.snapshot }] : []
      const cardsById = new Map(serverWorkingSet.map((item) => [item.card.id, item]))
      const nextWorkingSet = workingSetRef.current.flatMap(({ card: previousCard }) => {
        const refreshedCard = cardsById.get(previousCard.id)
        return refreshedCard ? [refreshedCard] : []
      })
      const existingIds = new Set(nextWorkingSet.map(({ card: item }) => item.id))
      nextWorkingSet.push(...serverWorkingSet.filter(({ card: item }) => !existingIds.has(item.id)))
      const selected = nextWorkingSet.find(({ card: item }) => item.id === preferredCardId)
        ?? nextWorkingSet.find(({ card: item }) => item.id === next.card?.id)
        ?? nextWorkingSet[0]
      const current = selected
        ? { ...next, card: selected.card, snapshot: selected.snapshot }
        : next
      // NOTE: Keep the prior signed resume context for a read-only card without an answer snapshot.
      const nextResumeSnapshot = current.snapshot ?? (current.card ? previousSnapshot : undefined)
      rememberSnapshot(nextResumeSnapshot)
      const translatedDuringRead = current.card && translatedCards.current.has(current.card.id)
      translatedCards.current.clear()
      if (nextResumeSnapshot && translatedDuringRead) {
        await readCard(nextResumeSnapshot, preserveDraft)
        return
      }

      setUnconfirmedAnswer((answer) => answer?.inFlight || answer?.snapshot === current.snapshot ? answer : undefined)
      const currentAnswer = next.answeredSnapshotCurrent ? confirmedAnswer : undefined
      updateSummary({
        answered: currentSummary.current.answered + Number(Boolean(currentAnswer)),
        learnt: currentSummary.current.learnt + Number(Boolean(currentAnswer?.learnt && current.answeredCardLearnt)),
        remaining: next.progress.unlearntCount,
      })
      if (confirmedAnswer) {
        const answerFeedback = confirmedFeedback.current
        const cardRelearnt = answerFeedback?.returnedToLearning && next.answeredCardLearnt
        const conciseMessage = answerFeedback?.returnedToLearning ? returnedToLearningFeedback : 'Answer saved.'
        const currentMessage = cardRelearnt ? 'Answer saved.' : answerFeedback?.details || conciseMessage
        setFeedback(currentAnswer ? currentMessage : 'Previous answer confirmed. Showing current progress.')
        confirmedFeedback.current = undefined
      }
      const previousCard = lastRead.current?.card
      const sameCard = previousCard?.id === current.card?.id && previousCard?.meaning === current.card?.meaning
      workingSetRef.current = nextWorkingSet
      setWorkingSet(nextWorkingSet)
      setActiveIndex(selected ? nextWorkingSet.indexOf(selected) : 0)
      lastRead.current = current
      setPresentation(current)
      setConnectionChecked(true)
      setRevealed(false)
      if (!preserveDraft || !sameCard) {
        setEditing(false)
        setDefinition('')
        setTypedWord('')
        setTypedSubmitted(false)
      }
    } catch (requestError) {
      if (presentationRequest.current !== request || !navigator.onLine) return

      translatedCards.current.clear()
      if (confirmedAnswer) setFeedback('Answer saved.')
      const accessError = isApiAccessError(requestError)
      if (accessError || (previousSnapshot && getApiErrorStatus(requestError) === 400)) {
        rememberSnapshot()
        lastRead.current = undefined
      }
      if (accessError) {
        setPresentation(undefined)
        setEditing(false)
      }
      setNeedsCard(true)
      setError(accessError ? 'Practice unavailable' : 'Could not load a card. Check your connection and try again.')
    } finally {
      if (presentationRequest.current === request) {
        presentationRequest.current = undefined
        setIsReading(false)
      }
    }
  }, [cancelRead, rememberSnapshot, sourceId, updateSummary])

  const showWorkingCard = React.useCallback((index: number) => {
    if (busyGuard.current || presentationRequest.current || !connectionChecked || editing || needsCard) return
    const item = workingSet[index]
    if (!item || item.card.id === presentation?.card?.id) return
    const next = presentation ? { ...presentation, card: item.card, snapshot: item.snapshot } : undefined
    if (!next) return
    setActiveIndex(index)
    setPresentation(next)
    lastRead.current = next
    rememberSnapshot(item.snapshot)
    setRevealed(false)
    setTypedWord('')
    setTypedSubmitted(false)
    setFeedback('')
    setError('')
    confirmedFeedback.current = undefined
  }, [connectionChecked, editing, needsCard, presentation, rememberSnapshot, workingSet])

  const refreshTranslatedCard = React.useCallback(() => {
    if (busyGuard.current || presentationRequest.current || !navigator.onLine) return

    const shown = lastRead.current ?? conflictedRead.current
    const previousSnapshot = shown?.snapshot ?? getResumeSnapshot()
    if (previousSnapshot && shown?.card && translatedCards.current.has(shown.card.id)) {
      translatedCards.current.clear()
      void loadCard(previousSnapshot, true)
    }
  }, [getResumeSnapshot, loadCard])

  const run = React.useCallback(async (request: () => Promise<void>) => {
    if (busyGuard.current || presentationRequest.current || !navigator.onLine) return
    busyGuard.current = true
    setIsSaving(true)
    try {
      await request()
    } finally {
      busyGuard.current = false
      if (mounted.current) {
        setIsSaving(false)
        refreshTranslatedCard()
      }
    }
  }, [refreshTranslatedCard])

  React.useEffect(() => {
    mounted.current = true
    const disconnect = () => {
      disconnectCount.current += 1
      cancelRead()
      translatedCards.current.clear()
      setOnline(false)
      setConnectionChecked(false)
      setIsReading(false)
      setFeedback('')
    }
    const reconnect = () => {
      setOnline(true)
      setConnectionChecked(false)
      const previousSnapshot = getResumeSnapshot() ?? lastRead.current?.snapshot ?? undefined
      void loadCard(previousSnapshot, true)
    }

    let active = true
    const unsubscribe = subscribeToTranslationUpdates((update) => {
      if (update?.viewerId !== viewerId || update.sourceId !== sourceId || !Array.isArray(update.cardIds)
        || !navigator.onLine) return

      const shown = (lastRead.current ?? conflictedRead.current)?.card
      for (const id of update.cardIds) {
        if (!Number.isSafeInteger(id) || (!presentationRequest.current && shown?.id !== id)) continue
        translatedCards.current.add(id)
      }
      refreshTranslatedCard()
    })
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', reconnect)
    queueMicrotask(() => {
      if (active && navigator.onLine && !presentationRequest.current) {
        void loadCard(getResumeSnapshot())
      }
    })
    return () => {
      active = false
      unsubscribe()
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', reconnect)
      mounted.current = false
      cancelRead()
    }
  }, [cancelRead, getResumeSnapshot, loadCard, refreshTranslatedCard, sourceId, viewerId])

  React.useLayoutEffect(() => {
    if (presentation?.card && !editing) cardHeading.current?.focus()
  }, [presentation, editing])

  const invalidatePresentation = (previousSnapshot?: string) => {
    cancelRead()
    lastRead.current = undefined
    rememberSnapshot(previousSnapshot)
    setConnectionChecked(false)
    setIsReading(false)
    setPresentation(undefined)
    setFeedback('')
    setNeedsCard(true)
  }

  const answer = (choice: PracticeAnswer) => {
    const snapshot = presentation?.snapshot
    if (!card || !snapshot || needsCard || editing || !connectionChecked) return

    const wasUnconfirmed = unconfirmedAnswer?.snapshot === snapshot
    void run(async () => {
      const disconnectsBeforeAnswer = disconnectCount.current
      setError('')
      setUnconfirmedAnswer({ snapshot, inFlight: true })
      try {
        const result = await saveRecallAnswer(sourceId, { termId: card.id, snapshot, answer: choice })
        void invalidateVocabulary(client)
        if (!mounted.current) return

        setUnconfirmedAnswer(undefined)
        const canShowDetails = !wasUnconfirmed && lastRead.current?.snapshot === snapshot
        confirmedFeedback.current = {
          details: canShowDetails ? formatAnswerFeedback(result, choice) : undefined,
          returnedToLearning: result.returnedToLearning,
        }
        updateSummary({
          ...currentSummary.current,
          confirmedAnswer: { snapshot, learnt: Boolean(result.newlyLearnt) },
        })
        rememberSnapshot()
        const nextCard = workingSet.length > 1 ? workingSet[(activeIndex + 1) % workingSet.length] : undefined
        await loadCard(undefined, false, nextCard?.card.id)
      } catch (requestError) {
        if (!mounted.current) return

        const status = getApiErrorStatus(requestError)
        const accessError = isApiAccessError(requestError)
        if (status === 400 || status === 409 || accessError) {
          setUnconfirmedAnswer(undefined)
          const conflictedPresentation = status === 409 ? lastRead.current : undefined
          if (conflictedPresentation && conflictedPresentation.snapshot !== snapshot) return

          // NOTE: A blank card may have been translated while the answer was in flight.
          const previousSnapshot = conflictedPresentation && !card.meaning ? snapshot : undefined
          const connectionInterrupted = !navigator.onLine || disconnectCount.current !== disconnectsBeforeAnswer
          if (previousSnapshot && connectionInterrupted) {
            setConnectionChecked(false)
            await loadCard(previousSnapshot, true)
            return
          }
          conflictedRead.current = conflictedPresentation
          invalidatePresentation(previousSnapshot)
          setError(accessError ? 'Practice unavailable' : getApiErrorMessage(
            requestError, 'This card or learning cycle changed. Load the current card to continue.',
          ))
        } else {
          const samePresentation = lastRead.current?.snapshot === snapshot
          setUnconfirmedAnswer(samePresentation || !navigator.onLine ? { snapshot, inFlight: false } : undefined)
          if (samePresentation && !presentationRequest.current && navigator.onLine) {
            setError((currentError) => currentError || unconfirmedAnswerError)
          }
        }
      }
    })
  }

  React.useEffect(() => {
    const navigate = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
      if (event.altKey || event.ctrlKey || event.metaKey) return

      if (event.code === 'Space' && !(target instanceof HTMLButtonElement) && card?.phrase && card.meaning && !editing && !blocked) {
        event.preventDefault()
        setRevealed((current) => !current)
      } else if (event.key === 'Enter' && !(target instanceof HTMLButtonElement) && !(target instanceof HTMLAnchorElement) && card && !editing && !blocked) {
        event.preventDefault()
        answer('remember')
      } else if (event.key === 'Escape' && card && !editing && !blocked) {
        event.preventDefault()
        answer('forgot')
      } else if (event.key === 'ArrowRight' && workingSet.length > 1) {
        event.preventDefault()
        showWorkingCard((activeIndex + 1) % workingSet.length)
      } else if (event.key === 'ArrowLeft' && workingSet.length > 1) {
        event.preventDefault()
        showWorkingCard((activeIndex - 1 + workingSet.length) % workingSet.length)
      }
    }
    window.addEventListener('keydown', navigate)
    return () => window.removeEventListener('keydown', navigate)
  }, [activeIndex, answer, blocked, card, editing, showWorkingCard, workingSet.length])

  const saveDefinition = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const meaning = definition.trim()
    if (!card || !meaning || needsCard || !connectionChecked) return
    void run(async () => {
      setError('')
      try {
        await updateTerm({ id: card.id, term: { meaning } })
        void invalidateVocabulary(client)
        if (!mounted.current) return

        await loadCard(presentation?.snapshot ?? undefined)
      } catch (requestError) {
        if (!mounted.current) return
        if (getApiErrorStatus(requestError) === 409) setNeedsCard(true)
        if (isApiAccessError(requestError)) {
          invalidatePresentation()
          setEditing(false)
        }
        setError(getApiErrorMessage(requestError, 'Could not save the definition. Try again.'))
      }
    })
  }

  const hideCard = !online || !connectionChecked
  const learningStage = card ? getLearningStage(card.successCount ?? 0, card.learningThreshold ?? 3) : 1
  const reverseStage = learningStage === 2 && Boolean(card?.phrase && card?.meaning)
  const typingStage = learningStage === 3 && Boolean(card?.phrase && card?.meaning)
  const retryCard = () => {
    void loadCard(getResumeSnapshot())
  }

  return (
    <BaseLayout title="Practice">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to={`/sources/${sourceId}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />Back to source
          </Link>
        </div>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums text-slate-600 dark:text-slate-300">
          <span>{summary.answered} answered</span>
          <span>{summary.learnt} learnt this session</span>
          {connectionChecked && summary.remaining !== undefined && <span>{summary.remaining} left in source</span>}
        </p>
        {!online ? (
          <RequestState
            title="You’re offline"
            message={unconfirmedAnswer ? `${unconfirmedAnswerError} Reconnect to continue practice.` : 'Reconnect to continue practice.'}
          />
        ) : (
          <>
            <div role="status" aria-live="polite" className="text-sm text-slate-700 dark:text-slate-300 [overflow-wrap:anywhere]">{feedback}</div>
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
            {needsCard && <Button variant="outline" onClick={retryCard} disabled={isBusy}>Load current card</Button>}
            {isReading && (!card || !connectionChecked) && <RequestState title="Loading practice…" />}
            {presentation && !card && connectionChecked && !isBusy && <RequestState title="No cards in this source" message="Add words to the source to start practising." />}
          </>
        )}

        {!hideCard && card && (
          <>
          <Card padding="lg" className="space-y-6" aria-busy={isBusy}>
            <div className="flex items-center justify-between gap-3">
              <TermProgress term={card} />
              <SpeakButton text={card.phrase} />
            </div>
            {reverseStage || typingStage ? (
              <h2 ref={cardHeading} tabIndex={-1} className="text-3xl font-black tracking-tight sm:text-5xl [overflow-wrap:anywhere]">
                {card.meaning}
              </h2>
            ) : (
              <h2 ref={cardHeading} tabIndex={-1} className="text-3xl font-black tracking-tight sm:text-5xl [overflow-wrap:anywhere]">{card.phrase || card.meaning}</h2>
            )}

            {presentation?.snapshot === null ? (
              <div className="space-y-4">
                <p className="text-lg [overflow-wrap:anywhere]">{card.meaning}</p>
                <p className="text-sm text-slate-700 dark:text-slate-300">This card will return when there’s room in the practice set.</p>
                <Button disabled={blocked} onClick={() => { void loadCard() }}>Continue practice</Button>
              </div>
            ) : editing ? (
              <form className="space-y-4" onSubmit={saveDefinition}>
                <Input label="Definition" value={definition} onChange={(event) => setDefinition(event.target.value)} autoFocus disabled={isBusy} readOnly={needsCard} />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={blocked || !definition.trim()}>Save definition</Button>
                  <Button variant="outline" disabled={isBusy} onClick={() => { setEditing(false); setDefinition(''); setError('') }}>Cancel</Button>
                </div>
              </form>
            ) : typingStage ? (
              <>
                <form
                  className="space-y-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (!blocked && typedWord.trim()) {
                      setTypedSubmitted(true)
                      setRevealed(true)
                    }
                  }}
                >
                  <HiddenText
                    text={card.phrase}
                    label="word"
                    revealed={revealed}
                    onToggle={setRevealed}
                    disabled={blocked}
                  />
                  <div className="flex items-end gap-3">
                    <Input
                      label="Word"
                      value={typedWord}
                      onChange={(event) => setTypedWord(event.target.value)}
                      autoComplete="off"
                      disabled={blocked}
                      autoFocus
                      containerClassName="flex-1"
                      style={typedSubmitted
                        ? { borderColor: typedWord.trim().toLocaleLowerCase() === card.phrase.trim().toLocaleLowerCase()
                          ? '#10b981'
                          : '#ef4444' }
                        : undefined}
                      className={typedSubmitted
                        ? typedWord.trim().toLocaleLowerCase() === card.phrase.trim().toLocaleLowerCase()
                          ? 'border-emerald-500 focus:border-emerald-500 dark:border-emerald-500'
                          : 'border-red-500 focus:border-red-500 dark:border-red-500'
                        : ''}
                    />
                    <Button
                      type="submit"
                      disabled={blocked || !typedWord.trim()}
                      size="md"
                      aria-label="Check word"
                      title="Check word"
                      className="size-12 shrink-0 px-0"
                    >
                      <Check className="h-5 w-5" aria-hidden="true" />
                    </Button>
                  </div>
                </form>
                <div className="grid gap-3 grid-cols-2">
                  <Button variant="outline" disabled={blocked} onClick={() => answer('forgot')} className="max-sm:px-3">Forgot</Button>
                  <Button disabled={blocked} onClick={() => answer('remember')} className="max-sm:px-3">Remember</Button>
                </div>
              </>
            ) : (
              <>
                <div className="min-h-16 text-lg [overflow-wrap:anywhere]">
                  {reverseStage ? (
                    <HiddenText
                      text={card.phrase}
                      label="word"
                      revealed={revealed}
                      onToggle={setRevealed}
                      disabled={blocked}
                    />
                  ) : card.meaning && card.phrase ? (
                    <HiddenText
                      text={card.meaning}
                      label="definition"
                      revealed={revealed}
                      onToggle={setRevealed}
                      disabled={blocked}
                    />
                  ) : !card.meaning && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-slate-600 dark:text-slate-300">No definition yet.</span>
                      <Button variant="ghost" disabled={blocked} onClick={() => setEditing(true)}>Add definition</Button>
                      {!blocked && (
                        <Link to={`/sources/${sourceId}?term_id=${card.id}`} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">
                          Open in dictionary
                        </Link>
                      )}
                    </div>
                  )}
                </div>
                <div className="grid gap-3 grid-cols-2">
                  <Button variant="outline" disabled={blocked} onClick={() => answer('forgot')} className="max-sm:px-3">Forgot</Button>
                  <Button disabled={blocked} onClick={() => answer('remember')} className="max-sm:px-3">Remember</Button>
                </div>
              </>
            )}
          </Card>
          {workingSet.length > 1 && (
            <div className="flex items-center justify-center gap-2 pt-2" role="group" aria-label="Practice cards">
              <span className="mr-1 text-sm tabular-nums text-slate-600 dark:text-slate-300">{activeIndex + 1} / {workingSet.length}</span>
              {workingSet.map((item, index) => {
                const score = item.card.successCount ?? 0
                const threshold = item.card.learningThreshold ?? 3
                const stage = getLearningStage(score, threshold)
                const color = stage === 3
                  ? 'bg-emerald-500 border-emerald-600'
                  : stage === 2
                    ? 'bg-amber-400 border-amber-500'
                    : 'bg-white border-slate-400 dark:border-white/60'
                return (
                  <button
                    key={item.card.id}
                    type="button"
                    aria-label={`Word ${index + 1}: ${item.card.phrase || item.card.meaning}`}
                    aria-current={index === activeIndex ? 'step' : undefined}
                    title={`${item.card.phrase || item.card.meaning}: ${score} / ${threshold}`}
                    onClick={() => showWorkingCard(index)}
                    className={`size-3 rounded-full border ${color} ${index === activeIndex ? 'ring-2 ring-primary-500 ring-offset-2 dark:ring-offset-slate-900' : ''}`}
                  />
                )
              })}
            </div>
          )}
          <div className="mx-auto w-fit space-y-1 text-left text-sm text-slate-600 dark:text-slate-300">
            <p><kbd className="rounded border px-1">←</kbd> Previous word; from the first, go to the last.</p>
            <p><kbd className="rounded border px-1">→</kbd> Next word; from the last, go to the first.</p>
            <p><kbd className="rounded border px-1">Space</kbd> Show or hide {reverseStage || typingStage ? 'the word' : 'the definition'}.</p>
            <p><kbd className="rounded border px-1">Enter</kbd> Remember.</p>
            <p><kbd className="rounded border px-1">Esc</kbd> Forgot.</p>
          </div>
          </>
        )}
      </div>
    </BaseLayout>
  )
}

const PracticePage = () => {
  const sourceId = Number(useParams().id)
  const { data: user } = useUser()
  if (!Number.isSafeInteger(sourceId) || sourceId <= 0) {
    return <BaseLayout title="Practice"><RequestState isError title="Source not found" message="Choose a source from My Sources to start practising." /></BaseLayout>
  }

  if (!user) return null
  return <PracticeSession key={`${user.id}:${sourceId}`} sourceId={sourceId} viewerId={user.id} />
}

export default PracticePage
