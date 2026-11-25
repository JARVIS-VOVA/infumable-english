import { replaceEqualDeep, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AuthUser } from 'src/features/auth/types'
import api from 'src/lib/axios'
import { readWithDeadline } from 'src/lib/readWithDeadline'
import type { Source, SourceDetails } from '../types'

export const sourceKey = (id: number, viewerId: number) => ['source', id, viewerId] as const
export const sourceSettingsKey = (id: number, ownerId: number) => [...sourceKey(id, ownerId), 'settings'] as const

export const sourceSettings = ({ title, isPublic, targetLanguage, pushEnabled, settingsRevision }: Source) => ({
  title, isPublic, targetLanguage, pushEnabled, settingsRevision,
})

export type SourceSettings = ReturnType<typeof sourceSettings>

export const isOwnedSourceDetails = (details: SourceDetails | undefined, viewerId: number): details is SourceDetails & Source =>
  details?.userId === viewerId && details.learntCount !== undefined && details.settingsRevision !== undefined

export const getSource = async (id: number, signal?: AbortSignal): Promise<SourceDetails> => {
  const { data } = await readWithDeadline(signal, (requestSignal) =>
    api.get<SourceDetails>(`/api/v1/sources/${id}`, { signal: requestSignal }),
  )
  if (data?.id !== id || typeof data.title !== 'string' || typeof data.isPublic !== 'boolean' ||
      !Number.isSafeInteger(data.userId) || !Number.isSafeInteger(data.termsCount)) {
    throw new Error('Invalid source response')
  }
  return data
}

export const useSource = (id: number, viewerId: number) => {
  const queryClient = useQueryClient()

  return useQuery({
    queryKey: sourceKey(id, viewerId),
    queryFn: ({ signal }) => getSource(id, signal),
    structuralSharing: (previous, response) => {
      const cached = previous as SourceDetails | undefined
      const received = response as SourceDetails
      const user = queryClient.getQueryData<AuthUser | null>(['user'])
      if (user?.id !== viewerId || !isOwnedSourceDetails(received, viewerId)) return replaceEqualDeep(cached, received)

      const confirmed = queryClient.getQueryData<SourceSettings>(sourceSettingsKey(id, viewerId))
      const cachedSettings = isOwnedSourceDetails(cached, viewerId) ? sourceSettings(cached) : undefined
      const latest = (confirmed?.settingsRevision ?? -1) > (cachedSettings?.settingsRevision ?? -1) ? confirmed : cachedSettings
      const details = latest && latest.settingsRevision > received.settingsRevision
        ? { ...received, ...latest }
        : received
      return replaceEqualDeep(cached, details)
    },
    refetchOnMount: 'always',
    refetchOnReconnect: ({ state: { data } }) => data?.userId === viewerId && data.learntCount !== undefined ? 'always' : false,
  })
}
