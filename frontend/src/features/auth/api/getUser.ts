import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'
import type { AuthUser } from '../types'
import { isAxiosError } from 'axios'

export const SESSION_READ_TIMEOUT_MS = 10_000

export const getUser = (signal?: AbortSignal, timeout?: number): Promise<AuthUser | null> => {
  return api
    .get<AuthUser | null>('/api/v1/current_user', { signal, ...(timeout !== undefined && { timeout }) })
    .then(({ data }) => {
      if (data === null || (data && Number.isSafeInteger(data.id) && data.id > 0)) return data
      throw new Error('Invalid session response')
    })
    .catch((error: unknown) => {
      if (isAxiosError(error) && error.response?.status === 401) return null
      throw error
    })
}

export const useUser = (timeout?: number) => {
  return useQuery({
    queryKey: ['user'],
    queryFn: ({ signal }) => getUser(signal, timeout),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    refetchOnReconnect: false,
    staleTime: 1000 * 60 * 5, // 5 minutes
  })
}
