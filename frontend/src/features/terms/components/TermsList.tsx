import React, { useState } from 'react'
import { useLocation, useSearchParams, useNavigate } from 'react-router-dom'
import { useTerm, useTerms } from '../api/getTerms'
import { useDeleteTerm } from '../api/deleteTerm'
import { useTermRecall, type TermRecallAnswer } from '../api/updateTerm'
import { TermForm } from './TermForm'
import { TermProgress } from './TermProgress'
import { PushReviewActions } from './PushReviewActions'
import { Card, Button } from 'src/features/shared/components/ui'
import { TermRecallButtons } from 'src/features/shared/components/TermRecallButtons'
import { DeleteButton, EditButton } from 'src/features/shared/components/ActionIconButtons'
import { PaginationControls } from 'src/features/shared/components/PaginationControls'
import toast from 'react-hot-toast'
import { RequestState } from 'src/features/shared/components/RequestState'
import { SpeakButton } from 'src/features/shared/components/SpeakButton'
import { getApiErrorStatus, isApiAccessError } from 'src/lib/apiError'
import type { Term } from '../types'

const PAGE_SIZE = 20
const PRESENTATION_ID_FORMAT = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const UNCONFIRMED_ANSWER_TITLE = 'Could not confirm your answer.'

export const TermsList: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [page, setPage] = useState(1)
  const termId = Number(searchParams.get('term_id') || 0)
  const markLearntTermId = Number(searchParams.get('mark_learnt_term_id') || 0)
  const singleTermId = termId || markLearntTermId || null
  const scope = searchParams.get('scope') === 'upcoming' ? 'upcoming' : undefined
  const isUpcomingScope = !singleTermId && scope === 'upcoming'
  const isDictionaryView = !singleTermId && !isUpcomingScope
  const showLearntTab = isDictionaryView && searchParams.get('learnt') === 'true'
  const pushReview = searchParams.get('push_review') ?? ''
  const pushAnswer = searchParams.get('push_answer')
  const hasPushReview = Number.isSafeInteger(termId) && termId > 0 && PRESENTATION_ID_FORMAT.test(pushReview)
  const reviewLocation = hasPushReview ? location : null
  const reviewRoute = hasPushReview ? `${location.key}:${termId}:${pushReview}` : undefined
  const [reviewAnswer, setReviewAnswer] = useState({ location: reviewLocation, unconfirmed: hasPushReview && pushAnswer === 'unconfirmed' })
  const answerUnconfirmed = reviewAnswer.unconfirmed
  const termsQuery = useTerms({ page, perPage: PAGE_SIZE, scope, learnt: isDictionaryView ? showLearntTab : undefined }, { enabled: !singleTermId })
  const singleTermQuery = useTerm(singleTermId, reviewRoute)
  const deleteMutation = useDeleteTerm()
  const recallMutation = useTermRecall()
  const [editingTerm, setEditingTerm] = useState<Term | null>(null)
  const highlightedTermId = singleTermId || 0
  const { data: termsResponse } = termsQuery
  const { data: singleTerm } = singleTermQuery
  const { error, isLoading, isFetching, refetch } = singleTermId ? singleTermQuery : termsQuery
  const accessLost = isApiAccessError(error)
  const terms = singleTermId ? (singleTerm ? [singleTerm] : []) : (termsResponse?.data || [])
  const displayedTerms = editingTerm && !terms.some((term) => term.id === editingTerm.id) ? [editingTerm, ...terms] : terms
  const totalPages = termsResponse?.meta?.totalPages || 1
  const currentPage = termsResponse?.meta?.currentPage || page
  const totalTermsCount = singleTermId ? terms.length : (termsResponse?.meta?.totalCount || 0)

  if (reviewAnswer.location !== reviewLocation) {
    setReviewAnswer({ location: reviewLocation, unconfirmed: hasPushReview && pushAnswer === 'unconfirmed' })
    setEditingTerm(null)
  }

  if (accessLost && editingTerm) setEditingTerm(null)

  const setAnswerUnconfirmed = (unconfirmed: boolean) => {
    setReviewAnswer((previous) => previous.location === reviewLocation ? { ...previous, unconfirmed } : previous)
  }

  const handleDelete = (id: number) => {
    if (window.confirm('Are you sure you want to delete this term?')) {
      deleteMutation.mutate(id, {
        onSuccess: () => {
          toast.success('Term deleted')
          if (singleTermId === id) setSearchParams({}, { replace: true })
        },
        onError: () => toast.error('System failure: could not delete term'),
      })
    }
  }

  const selectLearntTab = (learnt: boolean) => {
    if (learnt === showLearntTab) return
    setPage(1)
    setEditingTerm(null)
    const next = new URLSearchParams(searchParams)
    if (learnt) next.set('learnt', 'true')
    else next.delete('learnt')
    setSearchParams(next, { replace: true })
  }

  const handleRecall = (term: Term, answer: TermRecallAnswer, message: string) => {
    recallMutation.mutate({ id: term.id, answer }, {
      onSuccess: () => toast.success(message),
      onError: () => toast.error('Could not update this word'),
    })
  }

  const renderTermActions = (term: Term) => (
    <TermActions
      term={term}
      disabled={recallMutation.isPending}
      onRemember={() => handleRecall(term, 'remember', 'Score updated')}
      onAlreadyKnow={() => handleRecall(term, 'already_know', 'Marked as learnt')}
      onLearnAgain={() => handleRecall(term, 'learn_again', 'Returned to learning')}
      onEdit={() => setEditingTerm(term)}
      onDelete={() => handleDelete(term.id)}
    />
  )

  if (hasPushReview && !singleTermQuery.isFetchedAfterMount) {
    const message = singleTermQuery.isFetching ? 'Loading the current card…' : 'Reconnect to load the current card.'
    return answerUnconfirmed
      ? <RequestState isError title={UNCONFIRMED_ANSWER_TITLE} message={message} />
      : <RequestState title={message} />
  }

  if (isLoading && !editingTerm) return <RequestState title="Loading words…" />

  const notFound = getApiErrorStatus(error) === 404
  const backToWords = !!singleTermId && accessLost
  const loadErrorTitle = answerUnconfirmed && !accessLost ? UNCONFIRMED_ANSWER_TITLE : 'Could not load your words'
  const errorState = error && (
    <RequestState
      isError
      title={notFound ? 'Word not found' : loadErrorTitle}
      message={notFound ? 'It may have been deleted or belong to another account.' : 'Check your connection and try again.'}
      action={backToWords ? 'Back to all words' : 'Try again'}
      onAction={() => {
        if (backToWords) setSearchParams({}, { replace: true })
        else void refetch()
      }}
      isLoading={isFetching}
    />
  )

  if (error && (accessLost || !editingTerm)) return errorState

  return (
    <div className="space-y-8">
      {errorState}
      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-4">
            <h3 className="text-xl font-bold text-slate-900 dark:text-white">
              {singleTermId ? 'Word details' : isUpcomingScope ? 'Your next 10 words' : 'All words'}
            </h3>
            {(singleTermId || isUpcomingScope) && (
              <Button variant="secondary" size="sm" onClick={() => {
                setEditingTerm(null)
                setSearchParams({}, { replace: true })
              }}>
                Back to all words
              </Button>
            )}
            {isDictionaryView && (
              <div className="flex flex-wrap gap-3" role="group" aria-label="Word views">
                <Button
                  size="sm"
                  variant={showLearntTab ? 'outline' : 'primary'}
                  aria-pressed={!showLearntTab}
                  onClick={() => selectLearntTab(false)}
                >
                  Unlearnt
                </Button>
                <Button
                  size="sm"
                  variant={showLearntTab ? 'primary' : 'outline'}
                  aria-pressed={showLearntTab}
                  onClick={() => selectLearntTab(true)}
                >
                  Learnt
                </Button>
              </div>
            )}
          </div>
          <div className="flex flex-col items-start sm:items-end shrink-0">
            <span className="text-xs text-slate-600 dark:text-slate-400 mb-1">
              {singleTermId ? 'Selected word' : isUpcomingScope ? 'Words in queue' : 'Words in your dictionary'}
            </span>
            <span className="text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {totalTermsCount}
            </span>
          </div>
        </div>

        {displayedTerms.length === 0 ? (
          isUpcomingScope ? (
            <RequestState title="No words to learn right now" message="Add words from your sources to fill your learning queue." action="Go to my sources" onAction={() => navigate('/sources/my')} />
          ) : showLearntTab ? (
            <RequestState title="No learnt words yet" message="Words you mark as learnt will appear here." />
          ) : (
            <RequestState title="Your dictionary is ready for its first words" message="Create a source or open an existing one to add words and their definitions." action="Go to my sources" onAction={() => navigate('/sources/my')} />
          )
        ) : (
          <div className="space-y-6">
            <div className="grid gap-5 lg:grid-cols-2">
              {displayedTerms.map((term) => (
                <Card
                  key={term.id}
                  className={`group transition-colors hover:border-primary-400 ${
                    highlightedTermId === term.id ? 'ring-2 ring-primary-500 border-primary-500/40' : ''
                  }`}
                  padding="none"
                >
                  {editingTerm?.id === term.id ? (
                    <div className="p-5 sm:p-8 md:p-10">
                      <TermForm
                        initialValues={editingTerm}
                        onSuccess={() => {
                          setEditingTerm(null)
                          toast.success('System recalibrated')
                        }}
                        onCancel={() => setEditingTerm(null)}
                      />
                    </div>
                  ) : (
                    <div className="p-4 flex flex-col h-full">
                      <div className="mb-3">
                        <div className="min-w-0 flex-1 basis-48">
                          <h4 className="text-xl font-bold leading-tight text-white group-hover:text-primary-400 transition-colors [overflow-wrap:anywhere]">
                            {term.phrase || (hasPushReview && term.id === termId ? term.meaning : null) || 'Definition only'}
                          </h4>
                        </div>
                      </div>

                      <div className="mt-auto space-y-3">
                        {hasPushReview && term.id === termId ? (
                          <PushReviewActions
                            key={reviewRoute}
                            presentationId={pushReview}
                            termId={term.id}
                            alreadyAnswered={pushAnswer === 'answered'}
                            unconfirmed={answerUnconfirmed}
                            onUnconfirmedChange={setAnswerUnconfirmed}
                          >
                            <TermDetails term={term} actions={renderTermActions(term)} />
                          </PushReviewActions>
                        ) : (
                          <TermDetails term={term} actions={renderTermActions(term)} />
                        )}
                      </div>
                    </div>
                  )}
                </Card>
              ))}
            </div>
            {!singleTermId && <PaginationControls currentPage={currentPage} totalPages={totalPages} onPageChange={setPage} />}
          </div>
        )}
      </section>
    </div>
  )
}

const TermActions = ({
  term, disabled, onRemember, onAlreadyKnow, onLearnAgain, onEdit, onDelete,
}: {
  term: Term
  disabled: boolean
  onRemember: () => void
  onAlreadyKnow: () => void
  onLearnAgain: () => void
  onEdit: () => void
  onDelete: () => void
}) => (
  <div className="flex shrink-0 gap-1">
    <SpeakButton text={term.phrase} />
    <TermRecallButtons
      learnt={!!term.learnt}
      disabled={disabled}
      onRemember={onRemember}
      onAlreadyKnow={onAlreadyKnow}
      onLearnAgain={onLearnAgain}
    />
    <EditButton label="Edit term" onClick={onEdit} />
    <DeleteButton label="Delete term" onClick={onDelete} />
  </div>
)

const TermDetails = ({ term, actions }: { term: Term; actions: React.ReactNode }) => (
  <>
    <div>
      <p className="text-sm leading-snug text-slate-400 [overflow-wrap:anywhere]">{term.meaning}</p>
    </div>
    {term.example && (
      <div className="px-2">
        <span className="text-[10px] uppercase font-black tracking-[0.3em] text-slate-400 dark:text-slate-500 block mb-2 leading-none">Example</span>
        <p className="text-slate-600 dark:text-slate-300 italic font-medium text-sm leading-snug [overflow-wrap:anywhere]">
          "{term.example}"
        </p>
      </div>
    )}
    <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-2 text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">
      <TermProgress term={term} />
      {actions}
    </div>
  </>
)
