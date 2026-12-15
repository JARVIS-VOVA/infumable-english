import type { Term } from '../types'

export const TermProgress = ({ term }: { term: Pick<Term, 'successCount' | 'learningThreshold'> }) => (
  term.learningThreshold !== undefined &&
  <span className="shrink-0 whitespace-nowrap tabular-nums">Score {term.successCount ?? 0} / {term.learningThreshold}</span>
)
