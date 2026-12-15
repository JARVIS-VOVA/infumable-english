import React, { useState } from 'react'
import { Link, useSearchParams, useNavigate } from 'react-router-dom'
import { useTerm, useTerms } from '../api/getTerms'
import { useDeleteTerm } from '../api/deleteTerm'
import { useTermRecall, type TermRecallAnswer } from '../api/updateTerm'
import { TermForm } from './TermForm'
import { TermProgress } from './TermProgress'
import { Card, Button } from 'src/features/shared/components/ui'
import { TermRecallButtons } from 'src/features/shared/components/TermRecallButtons'
import { DeleteButton, EditButton, OpenButton } from 'src/features/shared/components/ActionIconButtons'
import { PaginationControls } from 'src/features/shared/components/PaginationControls'
import toast from 'react-hot-toast'
import { RequestState } from 'src/features/shared/components/RequestState'
import { SpeakButton } from 'src/features/shared/components/SpeakButton'
import { TranslateTermButton } from './TranslateTermButton'
import { getApiErrorStatus, isApiAccessError } from 'src/lib/apiError'
import type { Term } from '../types'

const PAGE_SIZE = 20

export const TermsList: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const termId = Number(searchParams.get('term_id') || 0)
  const markLearntTermId = Number(searchParams.get('mark_learnt_term_id') || 0)
  const singleTermId = termId || markLearntTermId || null
  const scope = searchParams.get('scope') === 'upcoming' ? 'upcoming' : undefined
  const isUpcomingScope = !singleTermId && scope === 'upcoming'
  const isDictionaryView = !singleTermId && !isUpcomingScope
  const showLearntTab = isDictionaryView && searchParams.get('learnt') === 'true'
  const termsQuery = useTerms({ page, perPage: PAGE_SIZE, scope, learnt: isDictionaryView ? showLearntTab : undefined }, { enabled: !singleTermId })
  const singleTermQuery = useTerm(singleTermId)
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
  const totalTermsCount = termsResponse?.meta?.totalCount || 0

  if (accessLost && editingTerm) setEditingTerm(null)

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
      onOpen={() => navigate(`/terms?term_id=${term.id}`)}
      showOpen={!singleTermId}
    />
  )

  if (isLoading && !editingTerm) return <RequestState title="Loading words…" />

  const notFound = getApiErrorStatus(error) === 404
  const backToWords = !!singleTermId && accessLost
  const errorState = error && (
    <RequestState
      isError
      title={notFound ? 'Word not found' : 'Could not load your words'}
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
          {!singleTermId && (
            <div className="flex flex-col items-start sm:items-end shrink-0">
              <span className="text-xs text-slate-600 dark:text-slate-400 mb-1">
                {isUpcomingScope ? 'Words in queue' : 'Words in your dictionary'}
              </span>
              <span className="text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {totalTermsCount}
              </span>
            </div>
          )}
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
              {displayedTerms.map((term) => {
                const isEditing = editingTerm?.id === term.id
                return (
                  <Card
                    key={term.id}
                    className={`group relative transition-colors hover:border-primary-400 ${
                      highlightedTermId === term.id ? 'ring-2 ring-primary-500 border-primary-500/40' : ''
                    } ${isEditing || singleTermId ? '' : 'cursor-pointer'}`}
                    padding="none"
                  >
                    {isEditing ? (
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
                      <>
                        {!singleTermId && (
                          <Link
                            to={`/terms?term_id=${term.id}`}
                            aria-label={`Open ${term.phrase || 'term'}`}
                            className="absolute inset-0 z-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
                          />
                        )}
                        <div className="pointer-events-none relative z-10 p-4 flex flex-col h-full">
                          <div className="mb-3">
                            <div className="min-w-0 flex-1 basis-48">
                              <h4 className="text-xl font-bold leading-tight text-white group-hover:text-primary-400 transition-colors [overflow-wrap:anywhere]">
                                {term.phrase || 'Definition only'}
                              </h4>
                            </div>
                          </div>

                          <div className="mt-auto space-y-3">
                            <TermDetails term={term} actions={renderTermActions(term)} />
                          </div>
                        </div>
                      </>
                    )}
                  </Card>
                )
              })}
            </div>
            {!singleTermId && <PaginationControls currentPage={currentPage} totalPages={totalPages} onPageChange={setPage} />}
          </div>
        )}
      </section>
    </div>
  )
}

const TermActions = ({
  term, disabled, onRemember, onAlreadyKnow, onLearnAgain, onEdit, onDelete, onOpen, showOpen,
}: {
  term: Term
  disabled: boolean
  onRemember: () => void
  onAlreadyKnow: () => void
  onLearnAgain: () => void
  onEdit: () => void
  onDelete: () => void
  onOpen: () => void
  showOpen: boolean
}) => (
  <div className="pointer-events-auto ml-auto flex flex-col items-end gap-1">
    <div className="flex flex-wrap justify-end gap-1">
      <SpeakButton text={term.phrase} />
      <TermRecallButtons
        learnt={!!term.learnt}
        disabled={disabled}
        onRemember={onRemember}
        onAlreadyKnow={onAlreadyKnow}
        onLearnAgain={onLearnAgain}
      />
    </div>
    <div className="flex flex-wrap justify-end gap-1">
      {term.phrase && <TranslateTermButton term={term} />}
      <EditButton label="Edit term" onClick={onEdit} />
      <DeleteButton label="Delete term" onClick={onDelete} />
      {showOpen && <OpenButton label={`Open ${term.phrase || 'term'}`} onClick={onOpen} />}
    </div>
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
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-t border-slate-200 pt-2 text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">
      <TermProgress term={term} />
      {actions}
    </div>
  </>
)
