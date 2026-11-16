import React, { useState } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useTerm, useTerms } from '../api/getTerms'
import { useDeleteTerm } from '../api/deleteTerm'
import { useUpdateTerm } from '../api/updateTerm'
import { TermForm } from './TermForm'
import { Card, IconButton, Button } from 'src/features/shared/components/ui'
import { PaginationControls } from 'src/features/shared/components/PaginationControls'
import toast from 'react-hot-toast'
import { RequestState } from 'src/features/shared/components/RequestState'

const PAGE_SIZE = 10

export const TermsList: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const termId = Number(searchParams.get('term_id') || 0)
  const markLearntTermId = Number(searchParams.get('mark_learnt_term_id') || 0)
  const singleTermId = termId || markLearntTermId || null
  const { data: termsResponse, isLoading: isTermsLoading, error: termsError, refetch: refetchTerms } = useTerms({ page, perPage: PAGE_SIZE }, { enabled: !singleTermId })
  const { data: singleTerm, isLoading: isSingleTermLoading, error: singleTermError } = useTerm(singleTermId)
  const deleteMutation = useDeleteTerm()
  const { mutateAsync: updateTerm } = useUpdateTerm()
  const markLearntRequests = React.useRef(new Map<number, Promise<unknown>>())
  const [failedMarkLearntTermId, setFailedMarkLearntTermId] = useState<number | null>(null)
  const [markLearntAttempt, setMarkLearntAttempt] = useState(0)
  const [editingId, setEditingId] = useState<number | null>(null)
  const highlightedTermId = singleTermId || 0
  const terms = singleTermId ? (singleTerm ? [singleTerm] : []) : (termsResponse?.data || [])
  const totalPages = termsResponse?.meta?.totalPages || 1
  const currentPage = termsResponse?.meta?.currentPage || page
  const totalTermsCount = singleTermId ? terms.length : (termsResponse?.meta?.totalCount || 0)
  const isLoading = singleTermId ? isSingleTermLoading : isTermsLoading
  const error = singleTermId ? singleTermError : termsError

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

  React.useEffect(() => {
    if (!markLearntTermId) {
      return
    }

    let active = true
    let request = markLearntRequests.current.get(markLearntTermId)
    if (!request) {
      request = updateTerm({ id: markLearntTermId, term: { learnt: true } })
      markLearntRequests.current.set(markLearntTermId, request)
    }

    void request.then(
      () => {
        if (active) {
          toast.success('Term marked as learnt')
          setSearchParams({ term_id: String(markLearntTermId) }, { replace: true })
        }
      },
      () => {
        if (active) {
          setFailedMarkLearntTermId(markLearntTermId)
          toast.error('Could not mark term as learnt')
        }
      }
    )

    return () => { active = false }
  }, [markLearntTermId, setSearchParams, updateTerm, markLearntAttempt])

  if (isLoading) return <RequestState title="Loading words…" />

  if (error) {
    const notFound = (error as { response?: { status?: number } }).response?.status === 404
    return <RequestState isError title={notFound ? 'Word not found' : 'Could not load your words'} message={notFound ? 'It may have been deleted or belong to another account.' : 'Check your connection and try again.'} action={singleTermId ? 'Back to all words' : 'Try again'} onAction={() => {
      if (singleTermId) setSearchParams({}, { replace: true })
      else void refetchTerms()
    }} />
  }

  return (
    <div className="space-y-8">
      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-4">
            {failedMarkLearntTermId === markLearntTermId && failedMarkLearntTermId !== null && (
              <Button variant="secondary" size="sm" onClick={() => {
                markLearntRequests.current.delete(markLearntTermId)
                setFailedMarkLearntTermId(null)
                setMarkLearntAttempt((attempt) => attempt + 1)
              }}>
                Retry marking as learnt
              </Button>
            )}
            <h3 className="text-xl font-bold text-slate-900 dark:text-white">
              {singleTermId ? 'Word details' : 'All words'}
            </h3>
            {singleTermId && (
              <Button variant="secondary" size="sm" onClick={() => setSearchParams({}, { replace: true })}>
                Back to all words
              </Button>
            )}
          </div>
          <div className="flex flex-col items-start sm:items-end shrink-0">
            <span className="text-xs text-slate-600 dark:text-slate-400 mb-1">
              {singleTermId ? 'Selected word' : 'Words in your dictionary'}
            </span>
            <span className="text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {totalTermsCount}
            </span>
          </div>
        </div>

        {terms.length === 0 ? (
          <RequestState title="Your dictionary is ready for its first words" message="Create a source or open an existing one to add words and their definitions." action="Go to my sources" onAction={() => navigate('/sources/my')} />
        ) : (
          <div className="space-y-6">
            <div className="grid gap-5 lg:grid-cols-2">
              {terms.map((term) => (
                <Card
                  key={term.id}
                  className={`group transition-colors hover:border-primary-400 ${
                    highlightedTermId === term.id ? 'ring-2 ring-primary-500 border-primary-500/40' : ''
                  }`}
                  padding="none"
                >
                  {editingId === term.id ? (
                    <div className="p-8 md:p-10">
                      <TermForm
                        initialValues={term}
                        onSuccess={() => {
                          setEditingId(null)
                          toast.success('System recalibrated')
                        }}
                        onCancel={() => setEditingId(null)}
                      />
                    </div>
                  ) : (
                    <div className="p-5 sm:p-6 flex flex-col h-full">
                      <div className="flex flex-wrap justify-between items-start gap-4 mb-6">
                        <div className="min-w-0 flex-1 basis-48 space-y-4">
                          <h4 className="text-2xl sm:text-3xl font-black italic uppercase tracking-tight text-slate-900 dark:text-white group-hover:text-primary-500 transition-colors duration-500 leading-none [overflow-wrap:anywhere]">
                            {term.phrase || 'Definition only'}
                          </h4>
                        </div>
                        <div className="ml-auto flex gap-2 shrink-0">
                          <IconButton
                            onClick={() => setEditingId(term.id)}
                            variant="glass"
                            color="primary"
                            title="Edit term"
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                              <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
                            </svg>
                          </IconButton>
                          <IconButton
                            onClick={() => handleDelete(term.id)}
                            variant="glass"
                            color="danger"
                            title="Delete term"
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                              <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" />
                            </svg>
                          </IconButton>
                        </div>
                      </div>

                      <div className="mt-auto space-y-6">
                        <div className="bg-slate-50 dark:bg-black/20 p-4 sm:p-5 rounded-xl">
                          <span className="text-[10px] uppercase font-black tracking-[0.3em] text-slate-400 dark:text-slate-500 block mb-3 leading-none">Definition</span>
                          <p className="text-slate-800 dark:text-slate-100 leading-relaxed font-medium text-lg sm:text-xl [overflow-wrap:anywhere]">{term.meaning}</p>
                        </div>

                        {term.example && (
                          <div className="px-2">
                            <span className="text-[10px] uppercase font-black tracking-[0.3em] text-slate-400 dark:text-slate-500 block mb-3 leading-none">Example</span>
                            <p className="text-slate-600 dark:text-slate-300 italic font-medium text-base md:text-lg leading-relaxed [overflow-wrap:anywhere]">
                              "{term.example}"
                            </p>
                          </div>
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
