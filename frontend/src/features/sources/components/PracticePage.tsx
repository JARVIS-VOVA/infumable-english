import React from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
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

type SessionSummary = {
  answered: number
  learnt: number
  paused: boolean
  epoch?: number
  remaining?: number
  confirmedAnswer?: { snapshot: string; learnt: boolean }
}
const unconfirmedAnswerError = 'Could not confirm your answer was saved.'
const returnedToLearningFeedback = 'Returned to learning after this answer. Reach the threshold to mark it learnt again.'

const hasNewTranslation = (card: PracticePresentation['card'] | undefined, versions: Map<number, number>) =>
  card && (versions.get(card.id) ?? -1) > card.contentVersion

const formatAnswerFeedback = ({ card, newlyLearnt, returnedToLearning }: RecallResult, answer: PracticeAnswer) => {
  const phrase = card.phrase || 'This card'
  const translation = answer === 'forgot' && card.phrase && card.meaning ? ` — ${card.meaning}` : ''
  const status = returnedToLearning ? `${returnedToLearningFeedback} `
    : newlyLearnt ? 'Reached the learnt threshold. ' : ''
  return `${phrase}${translation}. ${status}Score after this answer: ${card.learningScore} / ${card.learningThreshold}.`
}

const PracticeSession = ({ sourceId, viewerId }: { sourceId: number; viewerId: number }) => {
  const [online, setOnline] = React.useState(() => navigator.onLine)
  const answerHintId = React.useId()
  const client = useQueryClient()
  const sessionKey = `practice:${viewerId}:${sourceId}`
  const snapshotKey = `${sessionKey}:snapshot`
  const [summary, setSummary] = React.useState(() => readSession<SessionSummary>(sessionKey) ?? { answered: 0, learnt: 0, paused: false })
  const [connectionChecked, setConnectionChecked] = React.useState(online && summary.paused)
  const [presentation, setPresentation] = React.useState<PracticePresentation>()
  const [revealed, setRevealed] = React.useState(false)
  const [editing, setEditing] = React.useState(false)
  const [definition, setDefinition] = React.useState('')
  const [feedback, setFeedback] = React.useState('')
  const [error, setError] = React.useState('')
  const [unconfirmedAnswer, setUnconfirmedAnswer] = React.useState<{ snapshot: string; inFlight: boolean }>()
  const [needsCard, setNeedsCard] = React.useState(false)
  const [isSaving, setIsSaving] = React.useState(false)
  const [isReading, setIsReading] = React.useState(false)
  const busyGuard = React.useRef(false)
  const mounted = React.useRef(false)
  const disconnectCount = React.useRef(0)
  const presentationRequest = React.useRef<AbortController | undefined>(undefined)
  const resumeSnapshot = React.useRef<string | undefined>(undefined)
  const lastRead = React.useRef<PracticePresentation | undefined>(undefined)
  const conflictedRead = React.useRef<PracticePresentation | undefined>(undefined)
  const translatedVersions = React.useRef(new Map<number, number>())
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

  const loadCard = React.useCallback(async function readCard(previousSnapshot?: string, preserveDraft = false) {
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

      // NOTE: Keep the prior signed resume context for a read-only card without an answer snapshot.
      const nextResumeSnapshot = next.snapshot ?? (next.card ? previousSnapshot : undefined)
      rememberSnapshot(nextResumeSnapshot)
      const translatedDuringRead = hasNewTranslation(next.card, translatedVersions.current)
      translatedVersions.current.clear()
      if (nextResumeSnapshot && translatedDuringRead) {
        await readCard(nextResumeSnapshot, preserveDraft)
        return
      }

      setUnconfirmedAnswer((answer) => answer?.inFlight || answer?.snapshot === next.snapshot ? answer : undefined)
      const sameCycle = currentSummary.current.epoch === next.learningEpoch
      const currentAnswer = next.answeredSnapshotCurrent ? confirmedAnswer : undefined
      updateSummary({
        answered: (sameCycle ? currentSummary.current.answered : 0) + Number(Boolean(currentAnswer)),
        learnt: (sameCycle ? currentSummary.current.learnt : 0) + Number(Boolean(currentAnswer?.learnt && next.answeredCardLearnt)),
        paused: false,
        remaining: next.progress.unlearntCount,
        epoch: next.learningEpoch,
      })
      if (confirmedAnswer) {
        const answerFeedback = confirmedFeedback.current
        const cardRelearnt = answerFeedback?.returnedToLearning && next.answeredCardLearnt
        const conciseMessage = answerFeedback?.returnedToLearning ? returnedToLearningFeedback : 'Answer saved.'
        const currentMessage = cardRelearnt ? 'Answer saved.' : answerFeedback?.details || conciseMessage
        setFeedback(currentAnswer ? currentMessage : 'Previous answer confirmed. Showing current progress.')
        confirmedFeedback.current = undefined
      } else if (!sameCycle) {
        setFeedback('')
      }
      const previousCard = lastRead.current?.card
      const sameCard = sameCycle && previousCard?.id === next.card?.id && previousCard?.contentVersion === next.card?.contentVersion
      lastRead.current = next
      setPresentation(next)
      setConnectionChecked(true)
      setRevealed(false)
      if (!preserveDraft || !sameCard) {
        setEditing(false)
        setDefinition('')
      }
    } catch (requestError) {
      if (presentationRequest.current !== request || !navigator.onLine) return

      translatedVersions.current.clear()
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

  const refreshTranslatedCard = React.useCallback(() => {
    if (busyGuard.current || presentationRequest.current || currentSummary.current.paused || !navigator.onLine) return

    const shown = lastRead.current ?? conflictedRead.current
    const previousSnapshot = shown?.snapshot ?? getResumeSnapshot()
    if (previousSnapshot && hasNewTranslation(shown?.card, translatedVersions.current)) {
      translatedVersions.current.clear()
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
      translatedVersions.current.clear()
      setOnline(false)
      setConnectionChecked(false)
      setIsReading(false)
      setFeedback('')
    }
    const reconnect = () => {
      setOnline(true)
      setConnectionChecked(false)
      if (!currentSummary.current.paused) {
        const previousSnapshot = getResumeSnapshot() ?? lastRead.current?.snapshot ?? undefined
        void loadCard(previousSnapshot, true)
      }
    }

    let active = true
    const unsubscribe = subscribeToTranslationUpdates((update) => {
      if (update?.viewerId !== viewerId || update.sourceId !== sourceId || !Array.isArray(update.cards)
        || currentSummary.current.paused || !navigator.onLine) return

      const shown = (lastRead.current ?? conflictedRead.current)?.card
      const versions = translatedVersions.current
      for (const change of update.cards) {
        if (!change || !Number.isSafeInteger(change.id) || !Number.isSafeInteger(change.contentVersion)) continue
        const { id, contentVersion } = change
        if (!presentationRequest.current && (shown?.id !== id || shown.contentVersion >= contentVersion)) continue
        if (contentVersion > (versions.get(id) ?? -1)) {
          versions.set(id, contentVersion)
        }
      }
      refreshTranslatedCard()
    })
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', reconnect)
    queueMicrotask(() => {
      if (active && navigator.onLine && !presentationRequest.current && !currentSummary.current.paused) {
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

  const card = presentation?.card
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
        await loadCard()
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

  const saveDefinition = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const meaning = definition.trim()
    if (!card || !meaning || needsCard || !connectionChecked) return
    void run(async () => {
      setError('')
      try {
        await updateTerm({ id: card.id, term: { meaning }, expectedContentVersion: card.contentVersion })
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

  const resume = () => {
    updateSummary({ ...summary, paused: false })
    setConnectionChecked(false)
    setFeedback('')
    void loadCard(getResumeSnapshot())
  }

  const isBusy = isSaving || isReading
  const blocked = isBusy || needsCard
  const hideCard = summary.paused || !online || !connectionChecked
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
          {!summary.paused && <Button variant="outline" size="sm" disabled={isBusy} onClick={() => updateSummary({ ...summary, paused: true })}>Stop practice</Button>}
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
        ) : summary.paused ? (
          <RequestState title="Practice paused" action="Resume practice" onAction={resume} />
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
          <Card padding="lg" className="space-y-6" aria-busy={isBusy}>
            <h2 ref={cardHeading} tabIndex={-1} className="text-3xl font-black tracking-tight sm:text-5xl [overflow-wrap:anywhere]">{card.phrase || card.meaning}</h2>
            <TermProgress term={card} />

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
            ) : (
              <>
                <div className="space-y-2">
                  {card.meaning && card.phrase ? (
                    <>
                      <Button variant="ghost" aria-expanded={revealed} aria-controls="practice-definition" disabled={blocked} onClick={() => setRevealed(!revealed)}>
                        {revealed ? 'Hide definition' : 'Reveal definition'}
                      </Button>
                      <div id="practice-definition" hidden={!revealed} className="text-lg [overflow-wrap:anywhere]">{card.meaning}</div>
                    </>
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
                <div className="space-y-2">
                  <p id={answerHintId} className="text-sm text-slate-700 dark:text-slate-300">
                    One correct meaning is enough to choose Remember.
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <Button aria-describedby={answerHintId} variant="outline" disabled={blocked} onClick={() => answer('forgot')} className="max-sm:px-3">Forgot</Button>
                    <Button aria-describedby={answerHintId} disabled={blocked} onClick={() => answer('remember')} className="max-sm:px-3">Remember</Button>
                  </div>
                </div>
              </>
            )}
          </Card>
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
