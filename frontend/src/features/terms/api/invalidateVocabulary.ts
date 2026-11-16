import type { QueryClient } from '@tanstack/react-query'

export const invalidateVocabulary = (queryClient: QueryClient) => Promise.all([
  queryClient.invalidateQueries({ queryKey: ['terms'] }),
  queryClient.invalidateQueries({ queryKey: ['term'] }),
  queryClient.invalidateQueries({ queryKey: ['source'] }),
  queryClient.invalidateQueries({ queryKey: ['sources'] }),
])
