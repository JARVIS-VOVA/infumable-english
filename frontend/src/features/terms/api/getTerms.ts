import { useEffect } from 'react'
import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query'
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

export const termQueryKey = (id: number | null, pushReviewRoute?: string) =>
  pushReviewRoute ? ['term', id, 'push-review', pushReviewRoute] as const : ['term', id] as const

export const useTerm = (id: number | null, pushReviewRoute?: string) => {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!pushReviewRoute) return

    const cancelOnDisconnect = (online: boolean) => {
      if (online) return

      // NOTE: Reconnection must start a new read instead of reusing the pre-disconnect request.
      void queryClient.cancelQueries({ queryKey: termQueryKey(id, pushReviewRoute), exact: true, fetchStatus: 'fetching' })
    }
    cancelOnDisconnect(onlineManager.isOnline())
    return onlineManager.subscribe(cancelOnDisconnect)
  }, [id, pushReviewRoute, queryClient])

  return useQuery({
    queryKey: termQueryKey(id, pushReviewRoute),
    queryFn: ({ signal }) => getTerm(id as number, signal),
    enabled: Boolean(id),
    refetchOnMount: pushReviewRoute ? 'always' : (query) => query.state.isInvalidated,
    ...(pushReviewRoute && {
      staleTime: 0,
      refetchOnReconnect: 'always',
      refetchOnWindowFocus: 'always',
    }),
  })
}
