import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from 'src/lib/axios'
import type { Term, UpdateTermDTO } from '../types/index'
import { invalidateVocabulary } from './invalidateVocabulary'

export type TermRecallAnswer = 'remember' | 'already_know' | 'learn_again'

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

export const recallTerm = ({ id, answer }: { id: number; answer: TermRecallAnswer }) => {
  return api.post<Term>(`/api/v1/terms/${id}/mark_learnt`, { answer })
}

export const useTermRecall = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: recallTerm,
    onSuccess: () => invalidateVocabulary(queryClient),
  })
}
