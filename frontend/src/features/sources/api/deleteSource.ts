import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from 'src/lib/axios'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'

export const deleteSource = (id: number): Promise<void> => {
  return api.delete(`/api/v1/sources/${id}`).then(() => undefined)
}

export const useDeleteSource = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: deleteSource,
    onSuccess: async (_, deletedId) => {
      queryClient.removeQueries({ queryKey: ['source', deletedId], exact: true })
      await invalidateVocabulary(queryClient)
    },
  })
}
