import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'
import type { PaginatedResponse } from 'src/types/pagination'
import type { Term } from '../types/index'

type GetTermsParams = {
  page?: number
  perPage?: number
  sourceId?: number
  learnt?: boolean
}

export const getTerms = ({ page, perPage, sourceId, learnt }: GetTermsParams, signal?: AbortSignal): Promise<PaginatedResponse<Term>> => {
  return api
    .get('/api/v1/terms', { params: { page, perPage, sourceId, learnt }, signal })
    .then((res) => res.data)
}

export const getTerm = (id: number, signal?: AbortSignal): Promise<Term> => {
  return api.get<Term>(`/api/v1/terms/${id}`, { signal }).then((res) => res.data)
}

export const useTerms = ({ page, perPage, sourceId, learnt }: GetTermsParams, options: { enabled?: boolean } = {}) => {
  return useQuery({
    queryKey: ['terms', page, perPage, sourceId, learnt],
    queryFn: ({ signal }) => getTerms({ page, perPage, sourceId, learnt }, signal),
    enabled: options.enabled,
  })
}

export const useTerm = (id: number | null, fromPushReview = false) => {
  return useQuery({
    queryKey: ['term', id],
    queryFn: ({ signal }) => getTerm(id as number, signal),
    enabled: Boolean(id),
    ...(fromPushReview && {
      refetchOnMount: 'always',
      refetchOnReconnect: 'always',
      refetchOnWindowFocus: 'always',
    }),
  })
}
