import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import api from 'src/lib/axios'
import type { Term, UpdateTermDTO } from '../types/index'
import { invalidateVocabulary } from './invalidateVocabulary'

export const isTermContentConflict = (error: unknown) => isAxiosError(error) && error.response?.status === 409

export const updateTerm = ({ id, ...data }: UpdateTermDTO & { id: number }) => {
  return api.patch<Term>(`/api/v1/terms/${id}`, data)
}

export const useUpdateTerm = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: updateTerm,
    onSuccess: () => invalidateVocabulary(queryClient),
  })
}
