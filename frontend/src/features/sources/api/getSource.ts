import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'
import { readWithDeadline } from 'src/lib/readWithDeadline'
import type { Source, SourceDetails } from '../types'

export const sourceKey = (id: number, viewerId: number) => ['source', id, viewerId] as const
export const isOwnedSourceDetails = (details: SourceDetails | undefined, viewerId: number): details is SourceDetails & Source =>
  details?.userId === viewerId && details.learntCount !== undefined

export const getSource = async (id: number, signal?: AbortSignal): Promise<SourceDetails> => {
  const { data } = await readWithDeadline(signal, (requestSignal) =>
    api.get<SourceDetails>(`/api/v1/sources/${id}`, { signal: requestSignal }),
  )
  if (data?.id !== id || typeof data.title !== 'string' ||
      !Number.isSafeInteger(data.userId) || !Number.isSafeInteger(data.termsCount)) {
    throw new Error('Invalid source response')
  }
  return data
}

export const useSource = (id: number, viewerId: number) => useQuery({
  queryKey: sourceKey(id, viewerId),
  queryFn: ({ signal }) => getSource(id, signal),
  refetchOnMount: 'always',
  refetchOnReconnect: ({ state: { data } }) => isOwnedSourceDetails(data, viewerId) ? 'always' : false,
})
