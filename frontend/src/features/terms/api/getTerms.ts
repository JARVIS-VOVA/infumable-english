import { useEffect } from 'react'
import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query'
import api from 'src/lib/axios'
import { readWithDeadline } from 'src/lib/readWithDeadline'
import type { PaginatedResponse } from 'src/types/pagination'
import type { Term } from '../types/index'

type GetTermsParams = {
  page?: number
  perPage?: number
  sourceId?: number
  learnt?: boolean
  scope?: string
}

export const isTermRead = (value: unknown): value is Term => {
  if (!value || typeof value !== 'object') return false
  const { id, phrase, meaning } = value as Partial<Term>
  return Number.isSafeInteger(id) && (typeof phrase === 'string' || typeof meaning === 'string') &&
    (phrase == null || typeof phrase === 'string') && (meaning == null || typeof meaning === 'string')
}

export const getTerms = async ({ page, perPage, sourceId, learnt, scope }: GetTermsParams, signal?: AbortSignal): Promise<PaginatedResponse<Term>> => {
  const { data } = await readWithDeadline(signal, (requestSignal) =>
    api.get<PaginatedResponse<Term>>('/api/v1/terms', { params: { page, perPage, sourceId, learnt, scope }, signal: requestSignal }),
  )
  if (!Array.isArray(data?.data) || !data.data.every(isTermRead)) throw new Error('Invalid terms response')
  return data
}

export const getTerm = async (id: number, signal?: AbortSignal): Promise<Term> => {
  const { data } = await readWithDeadline(signal, (requestSignal) =>
    api.get<Term>(`/api/v1/terms/${id}`, { signal: requestSignal }),
  )
  if (!isTermRead(data) || data.id !== id) throw new Error('Invalid card response')
  return data
}

export const useTerms = ({ page, perPage, sourceId, learnt, scope }: GetTermsParams, options: { enabled?: boolean } = {}) => {
  return useQuery({
    queryKey: ['terms', page, perPage, sourceId, learnt, scope],
    queryFn: ({ signal }) => getTerms({ page, perPage, sourceId, learnt, scope }, signal),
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
