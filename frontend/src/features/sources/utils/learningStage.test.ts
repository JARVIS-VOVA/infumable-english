import { describe, expect, it } from 'vitest'
import { getLearningStage } from './learningStage'

describe('getLearningStage', () => {
  it.each([
    [3, 0, 1], [3, 1, 2], [3, 2, 3],
    [4, 0, 1], [4, 1, 2], [4, 2, 3],
    [5, 0, 1], [5, 1, 2], [5, 2, 3],
  ] as const)('uses threshold %i and score %i to derive stage %i', (threshold, score, stage) => {
    expect(getLearningStage(score, threshold)).toBe(stage)
  })

  it('distributes thresholds of nine into three equal stage boundaries', () => {
    expect([0, 2, 3, 5, 6].map((score) => getLearningStage(score, 9))).toEqual([1, 1, 2, 2, 3])
  })
})
