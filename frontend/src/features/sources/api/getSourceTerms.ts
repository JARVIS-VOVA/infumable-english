import { useQuery } from '@tanstack/react-query'
import { getTerm, isTermRead } from 'src/features/terms/api/getTerms'
import api from 'src/lib/axios'
import { readWithDeadline } from 'src/lib/readWithDeadline'
import type { PaginatedResponse } from 'src/types/pagination'
import type { SourceTerm } from '../types'
import { sourceKey } from './getSource'

export const sourceTermsKey = (id: number, viewerId: number, page: number, learnt: boolean | undefined, search: string | undefined) =>
  [...sourceKey(id, viewerId), 'terms', page, learnt, search] as const

export const sourceTermKey = (id: number, viewerId: number, termId: number | null) =>
  [...sourceKey(id, viewerId), 'terms', 'card', termId] as const

export const useSourceTerm = (id: number, viewerId: number, termId: number | null, enabled: boolean) =>
  useQuery({
    queryKey: sourceTermKey(id, viewerId, termId),
    queryFn: async ({ signal }): Promise<{ card: SourceTerm | null }> => {
      if (termId === null) return { card: null }

      const term = await getTerm(termId, signal)
      return { card: term.id === termId && term.sourceId === id ? { ...term, sourceId: id } : null }
    },
    enabled: enabled && termId !== null,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnReconnect: 'always',
  })

export const useSourceTerms = (
  id: number,
  viewerId: number,
  page: number,
  learnt: boolean | undefined,
  search: string | undefined,
  enabled: boolean,
) => {
  const params = {
    page,
    ...(learnt === undefined ? {} : { learnt }),
    ...(search ? { search } : {}),
  }
  return useQuery({
    queryKey: sourceTermsKey(id, viewerId, page, learnt, search),
    queryFn: async ({ signal }) => {
      const { data } = await readWithDeadline(signal, (requestSignal) =>
        api.get<PaginatedResponse<SourceTerm>>(`/api/v1/sources/${id}/terms`, {
          params, signal: requestSignal,
        }),
      )
      if (!Array.isArray(data?.data) || !data.data.every(isTermRead) ||
          !Number.isSafeInteger(data.meta?.currentPage) || !Number.isSafeInteger(data.meta.totalPages)) {
        throw new Error('Invalid source terms response')
      }
      return data.meta.currentPage === page ? { page: data } : { fallbackPage: data.meta.currentPage }
    },
    enabled,
    staleTime: 0,
    refetchOnReconnect: learnt === undefined ? false : 'always',
  })
}
