import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'
import type { PaginatedResponse } from 'src/types/pagination'
import type { SourceTerm } from '../types'
import { sourceKey } from './getSource'

export const sourceTermsKey = (id: number, viewerId: number, page: number, learnt: boolean | undefined) =>
  [...sourceKey(id, viewerId), 'terms', page, learnt] as const

export const useSourceTerms = (id: number, viewerId: number, page: number, learnt: boolean | undefined, enabled: boolean) => {
  return useQuery({
    queryKey: sourceTermsKey(id, viewerId, page, learnt),
    queryFn: async ({ signal }) => {
      const { data } = await api.get<PaginatedResponse<SourceTerm>>(`/api/v1/sources/${id}/terms`, {
        params: learnt === undefined ? { page } : { page, learnt }, signal,
      })
      return data.meta.currentPage === page ? { page: data } : { fallbackPage: data.meta.currentPage }
    },
    enabled,
    staleTime: 0,
    refetchOnReconnect: learnt === undefined ? false : 'always',
  })
}
