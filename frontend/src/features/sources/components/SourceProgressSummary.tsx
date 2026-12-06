import type { SourceProgress } from '../types'

export const SourceProgressSummary = ({ progress }: { progress: Partial<SourceProgress> }) => {
  const { learntCount, termsCount, learningCount, newCount, unlearntCount, untranslatedCount } = progress
  if (learntCount === undefined || termsCount === undefined) return null

  const learntPercent = termsCount > 0 ? Math.floor((learntCount * 100) / termsCount) : 0

  return (
    <div className="space-y-1 text-sm tabular-nums text-slate-600 dark:text-slate-300">
      <p className="flex flex-wrap gap-x-4 gap-y-1">
        <span>{learntCount} / {termsCount} learnt</span>
        {learningCount !== undefined && <span>{learningCount} learning</span>}
        {newCount !== undefined && <span>{newCount} not started</span>}
        {unlearntCount !== undefined && <span>{unlearntCount} remaining</span>}
        <span>{learntPercent}%</span>
      </p>
      {untranslatedCount !== undefined && <p>{untranslatedCount} without translation</p>}
    </div>
  )
}
