export type LearningStage = 1 | 2 | 3

export const getLearningStage = (successCount: number, learningThreshold: number): LearningStage => {
  const threshold = Number.isSafeInteger(learningThreshold) && learningThreshold >= 3 ? learningThreshold : 3
  const base = Math.floor(threshold / 3)
  const score = Math.max(0, successCount)

  if (score < base) return 1
  if (score < base * 2) return 2
  return 3
}
