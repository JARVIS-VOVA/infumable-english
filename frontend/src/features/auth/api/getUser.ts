import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'
import type { AuthUser } from '../types'
import { isAxiosError } from 'axios'

export const getUser = (): Promise<AuthUser | null> => {
  return api
    .get<AuthUser>('/api/v1/current_user')
    .then((res) => res.data)
    .catch((error: unknown) => {
      if (isAxiosError(error) && error.response?.status === 401) return null
      throw error
    })
}

export const useUser = () => {
  return useQuery({
    queryKey: ['user'],
    queryFn: getUser,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    refetchOnReconnect: false,
    staleTime: 1000 * 60 * 5, // 5 minutes
  })
}
