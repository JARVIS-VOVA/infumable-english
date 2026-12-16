import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AuthUser } from 'src/features/auth/types'
import { isApiAccessError } from 'src/lib/apiError'
import api from 'src/lib/axios'
import type { Source, SourceDetails } from '../types'
import { isOwnedSourceDetails, sourceKey } from './getSource'

type UpdateSourceDTO = {
  id: number;
  source: {
    title?: string;
    description?: string | null;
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
      const sourceLists = { queryKey: ['sources'] }
      const sourceDetails = { queryKey: ['source', variables.id] }
      await Promise.all([queryClient.cancelQueries(sourceLists), queryClient.cancelQueries(sourceDetails)])
      if (!sameAccount()) return

      const read = queryClient.getQueryState<SourceDetails>(ownerKey)
      if (isOwnedSourceDetails(read?.data, ownerId) && !isApiAccessError(read?.error)) {
        const { title, description, updatedAt } = updated
        queryClient.setQueryData<SourceDetails>(ownerKey, { ...read.data, title, description, updatedAt })
      }
      void queryClient.invalidateQueries(sourceDetails)
      void queryClient.invalidateQueries(sourceLists)
    },
  })
}
