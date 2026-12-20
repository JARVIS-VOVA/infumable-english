import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'

export type ProgressPeriod = 'week' | 'month' | 'year' | 'all'

export type ProgressPoint = {
  date: string
  count: number
}

export type ProgressResponse = {
  learntPerPeriod: ProgressPoint[]
  cumulative: ProgressPoint[]
}

export const getProgress = async (period: ProgressPeriod, signal?: AbortSignal): Promise<ProgressResponse> => {
  const { data } = await api.get<ProgressResponse>('/api/v1/terms/progress', {
    params: { period },
    signal,
  })
  return data
}

export const useProgress = (period: ProgressPeriod) =>
  useQuery({
    queryKey: ['progress', period],
    queryFn: ({ signal }) => getProgress(period, signal),
  })
