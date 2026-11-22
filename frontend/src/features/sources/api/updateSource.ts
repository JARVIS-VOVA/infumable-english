import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AuthUser } from 'src/features/auth/types'
import { isApiAccessError } from 'src/lib/apiError'
import api from 'src/lib/axios'
import type { Source, SourceDetails } from '../types'
import { isOwnedSourceDetails, sourceKey, sourceSettings, sourceSettingsKey, type SourceSettings } from './getSource'

type UpdateSourceDTO = {
  id: number;
  source: {
    title?: string;
    targetLanguage?: string | null;
    isPublic?: boolean;
    pushEnabled?: boolean;
  };
};

export const updateSource = ({ id, ...data }: UpdateSourceDTO): Promise<Source> => {
  return api.patch(`/api/v1/sources/${id}`, data).then((res) => res.data)
}

export const useUpdateSource = () => {
  const queryClient = useQueryClient()
  const userQuery = () => queryClient.getQueryCache().find<AuthUser | null>({ queryKey: ['user'] })

  return useMutation({
    mutationFn: updateSource,
    onMutate: () => {
      const query = userQuery()
      return { query, ownerId: query?.state.data?.id }
    },
    onSuccess: async (updated, variables, started) => {
      const ownerId = started?.ownerId
      const sameAccount = () => {
        const current = userQuery()
        return current === started?.query && current?.state.data?.id === ownerId && !isApiAccessError(current?.state.error)
      }
      // NOTE: Signing out clears the account query even if the same owner signs in again.
      if (ownerId === undefined || updated.userId !== ownerId || updated.id !== variables.id || !sameAccount()) return

      const ownerKey = sourceKey(updated.id, ownerId)
      const read = queryClient.getQueryState<SourceDetails>(ownerKey)
      let refreshDetails = true
      if (!isApiAccessError(read?.error)) {
        const details = isOwnedSourceDetails(read?.data, ownerId) ? read.data : undefined
        const settingsKey = sourceSettingsKey(updated.id, ownerId)
        const confirmed = queryClient.getQueryData<SourceSettings>(settingsKey)
        const latestRevision = Math.max(details?.settingsRevision ?? -1, confirmed?.settingsRevision ?? -1)
        refreshDetails = updated.settingsRevision > latestRevision
        if (refreshDetails) {
          const settings = sourceSettings(updated)
          // NOTE: Keep settings separately until an owner read provides the detail and progress fields.
          queryClient.setQueryData(settingsKey, settings)
          if (details) queryClient.setQueryData<SourceDetails>(ownerKey, { ...details, ...settings })
        }
      }

      const refetch = { cancelRefetch: false }
      if (refreshDetails) void queryClient.invalidateQueries({ queryKey: ['source', variables.id] }, refetch)

      const sourceLists = { queryKey: ['sources'] }
      // NOTE: Invalidation alone can reuse a first list read that started before the write.
      await queryClient.cancelQueries(sourceLists)
      if (sameAccount()) void queryClient.invalidateQueries(sourceLists, refetch)
    },
  })
}
