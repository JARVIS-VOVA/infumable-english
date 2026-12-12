import api from 'src/lib/axios'
import type { Term } from 'src/features/terms/types'
import type { SourceProgress } from '../types'

export type PracticeAnswer = 'remember' | 'forgot'

export type RecallRequest = {
  termId: number
  snapshot: string
  answer: PracticeAnswer | 'learn_again' | 'already_know'
  actionId?: string
}

export type RecallResult = {
  card: Term
  newlyLearnt?: boolean
  returnedToLearning?: boolean
}

export type PracticePresentation = {
  card: Term | null
  snapshot: string | null
  workingSet?: { card: Term; snapshot: string }[]
  answeredSnapshotCurrent: boolean
  answeredCardLearnt: boolean
  progress: SourceProgress
}

const sourcePath = (id: number) => `/api/v1/sources/${id}`

export const presentPracticeCard = async (
  sourceId: number,
  context: { previousSnapshot?: string; answeredSnapshot?: string } = {},
  signal?: AbortSignal,
) => {
  const { data } = await api.post<PracticePresentation>(
    `${sourcePath(sourceId)}/practice`, context, { signal },
  )
  return data
}

export const saveRecallAnswer = async (sourceId: number, { termId, ...request }: RecallRequest) => {
  const { data } = await api.post<RecallResult>(`${sourcePath(sourceId)}/terms/${termId}/recall`, request)
  return data
}

export const resetSourceProgress = (sourceId: number, request: { snapshot: string; actionId: string }) =>
  api.post(`${sourcePath(sourceId)}/reset_progress`, request)
