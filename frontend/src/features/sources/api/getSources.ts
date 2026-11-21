import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'
import type { PaginatedResponse } from 'src/types/pagination'
import type { Source } from '../types'

type GetSourcesParams = {
  page: number
  perPage: number
}

export const getSources = ({ page, perPage }: GetSourcesParams, signal?: AbortSignal): Promise<PaginatedResponse<Source>> => {
  return api.get('/api/v1/sources', { params: { page, perPage }, signal }).then((res) => res.data)
}

export const useSources = ({ page, perPage }: GetSourcesParams, options: { enabled?: boolean } = {}) => {
  return useQuery({
    queryKey: ['sources', 'mine', page, perPage],
    queryFn: ({ signal }) => getSources({ page, perPage }, signal),
    refetchOnMount: (query) => query.state.isInvalidated,
    enabled: options.enabled,
  })
}
