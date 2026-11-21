import type { Term } from '../types'

export const TermProgress = ({ term }: { term: Pick<Term, 'learningScore' | 'learningThreshold' | 'nextReviewAt'> }) => (
  term.learningThreshold !== undefined && (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
      <span>Score {term.learningScore ?? 0} / {term.learningThreshold}</span>
      {term.nextReviewAt
        ? <span>Next review <time dateTime={term.nextReviewAt}>{new Date(term.nextReviewAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
        : <span>No review scheduled</span>}
    </div>
  )
)
