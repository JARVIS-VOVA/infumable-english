import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'
import type { SourceDetails } from '../types'

export const sourceKey = (id: number, viewerId: number) => ['source', id, viewerId] as const

export const getSource = (id: number, signal?: AbortSignal): Promise<SourceDetails> => {
  return api.get(`/api/v1/sources/${id}`, { signal }).then((res) => res.data)
}

export const useSource = (id: number, viewerId: number) => {
  return useQuery({
    queryKey: sourceKey(id, viewerId),
    queryFn: ({ signal }) => getSource(id, signal),
    refetchOnMount: 'always',
    refetchOnReconnect: ({ state: { data } }) => data?.userId === viewerId && data.learntCount !== undefined ? 'always' : false,
  })
}
