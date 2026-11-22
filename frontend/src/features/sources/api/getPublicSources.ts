import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'
import type { PaginatedResponse } from 'src/types/pagination'
import type { PublicSource } from '../types'

type GetPublicSourcesParams = {
  page: number
  perPage: number
}

export const getPublicSources = ({ page, perPage }: GetPublicSourcesParams, signal?: AbortSignal): Promise<PaginatedResponse<PublicSource>> => {
  return api.get('/api/v1/sources/public', { params: { page, perPage }, signal }).then((res) => res.data)
}

export const usePublicSources = ({ page, perPage }: GetPublicSourcesParams) => {
  return useQuery({
    queryKey: ['sources', 'public', page, perPage],
    queryFn: ({ signal }) => getPublicSources({ page, perPage }, signal),
    staleTime: 0,
    refetchOnMount: 'always',
  })
}
