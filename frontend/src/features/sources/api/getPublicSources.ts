import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'
import { readWithDeadline } from 'src/lib/readWithDeadline'
import type { PaginationMeta } from 'src/types/pagination'
import type { PublicSource } from '../types'

type GetPublicSourcesParams = {
  page: number
  perPage: number
}

type PublicSourcesResponse = { data: PublicSource[]; meta?: PaginationMeta }

const validPublicSourceRow = (source: PublicSource) =>
  Number.isSafeInteger(source?.id) && source.id > 0 && typeof source.title === 'string' &&
  Number.isSafeInteger(source.userId) && source.userId > 0 &&
  (source.authorUsername === undefined || typeof source.authorUsername === 'string') &&
  (source.termsCount === undefined || (Number.isSafeInteger(source.termsCount) && source.termsCount >= 0))

export const getPublicSources = async ({ page, perPage }: GetPublicSourcesParams, signal?: AbortSignal): Promise<PublicSourcesResponse> => {
  const { data } = await readWithDeadline(signal, (requestSignal) =>
    api.get<PublicSourcesResponse>('/api/v1/sources/public', { params: { page, perPage }, signal: requestSignal }),
  )
  if (!Array.isArray(data?.data) || !data.data.every(validPublicSourceRow)) {
    throw new Error('Invalid public sources response')
  }
  if (data.meta !== undefined && (!Number.isSafeInteger(data.meta?.currentPage) || data.meta.currentPage < 1 ||
    !Number.isSafeInteger(data.meta.totalPages) || data.meta.totalPages < 0)) {
    throw new Error('Invalid public sources pagination')
  }
  return data
}

export const usePublicSources = ({ page, perPage }: GetPublicSourcesParams) => {
  return useQuery({
    queryKey: ['sources', 'public', page, perPage],
    queryFn: ({ signal }) => getPublicSources({ page, perPage }, signal),
    staleTime: 0,
    refetchOnMount: 'always',
  })
}
