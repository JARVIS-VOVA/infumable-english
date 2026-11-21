import type { QueryClient } from '@tanstack/react-query'

export const invalidateVocabulary = async (queryClient: QueryClient) => {
  const sourceQueries = { queryKey: ['source'] }
  // NOTE: Invalidation can reuse a pending first load that started before the write.
  await queryClient.cancelQueries(sourceQueries)

  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['terms'] }),
    queryClient.invalidateQueries({ queryKey: ['term'] }),
    queryClient.invalidateQueries(sourceQueries),
    queryClient.invalidateQueries({ queryKey: ['sources'] }),
  ])
}
