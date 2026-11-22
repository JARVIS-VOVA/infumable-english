import { useQuery } from '@tanstack/react-query'
import type { Term } from 'src/features/terms/types'
import api from 'src/lib/axios'
import type { PaginatedResponse } from 'src/types/pagination'

type DuplicateTerm = Pick<Term, 'id' | 'phrase' | 'meaning' | 'automaticTranslation' | 'learnt' | 'contentVersion'>

export type SourceDuplicateGroup = {
  phrase: string
  phraseKey: string
  observedFrequency: number | null
  terms: DuplicateTerm[]
}

export type DuplicateAction =
  | { kind: 'delete'; term: DuplicateTerm }
  | { kind: 'merge'; keep: DuplicateTerm; remove: DuplicateTerm; translationId: number }

export const sourceDuplicatesKey = (sourceId: number, viewerId: number) => ['source', sourceId, viewerId, 'duplicates'] as const

export const useSourceDuplicates = (sourceId: number, viewerId: number, page: number) => useQuery({
  queryKey: [...sourceDuplicatesKey(sourceId, viewerId), page],
  refetchOnMount: 'always',
  refetchOnReconnect: 'always',
  queryFn: async ({ signal }) => {
    const { data } = await api.get<PaginatedResponse<SourceDuplicateGroup>>(`/api/v1/sources/${sourceId}/duplicates`, {
      params: { page }, signal,
    })
    return data.meta.currentPage === page ? { page: data } : { fallbackPage: data.meta.currentPage }
  },
})

export const applyDuplicateAction = async (sourceId: number, action: DuplicateAction) => {
  const path = `/api/v1/sources/${sourceId}/duplicates`
  if (action.kind === 'delete') {
    await api.delete(`${path}/${action.term.id}`, {
      data: { expectedContentVersion: action.term.contentVersion },
    })
    return
  }

  await api.post(`${path}/merge`, {
    keepId: action.keep.id,
    keepContentVersion: action.keep.contentVersion,
    removeId: action.remove.id,
    removeContentVersion: action.remove.contentVersion,
    translationId: action.translationId,
  })
}
