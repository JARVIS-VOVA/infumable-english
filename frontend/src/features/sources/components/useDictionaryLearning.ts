import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'
import { getApiErrorStatus, isApiAccessError } from 'src/lib/apiError'
import { isOnline, useOnline } from 'src/lib/connection'
import { resetSourceProgress, saveRecallAnswer } from '../api/recall'
import type { SourceTerm } from '../types'
import { readSession, saveSession } from './recallSession'

type DictionaryAction = {
  snapshot: string
  actionId: string
  } & ({ kind: 'reset_source' } | { kind: 'answer'; termId: number; answer: 'remember' | 'learn_again' | 'already_know' })

export const useDictionaryLearning = (sourceId: number, viewerId: number, hasCurrentReads: () => boolean) => {
  const queryClient = useQueryClient()
  const online = useOnline()
  const pendingKey = `dictionary:${viewerId}:${sourceId}:action`
  const [pending, setPending] = useState(() => readSession<DictionaryAction>(pendingKey))
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(Boolean(pending))
  const [isBusy, setIsBusy] = useState(false)
  const [hasConflict, setHasConflict] = useState(false)
  const busyGuard = useRef(false)

  const store = (action?: DictionaryAction) => {
    saveSession(pendingKey, action ?? null)
    setPending(action)
  }

  const submit = async (action: DictionaryAction, retry = false) => {
    if (busyGuard.current || !isOnline() || (!retry && !hasCurrentReads())) return
    busyGuard.current = true
    setIsBusy(true)
    store(action)
    try {
      if (action.kind === 'reset_source') {
        await resetSourceProgress(sourceId, { snapshot: action.snapshot, actionId: action.actionId })
        toast.success('Source progress reset')
      } else {
        await saveRecallAnswer(sourceId, {
          termId: action.termId, answer: action.answer, snapshot: action.snapshot, actionId: action.actionId,
        })
        toast.success(action.answer === 'already_know' ? 'Marked as learnt' : 'Progress update confirmed')
      }
      store()
      setAwaitingConfirmation(false)
      await invalidateVocabulary(queryClient)
    } catch (error) {
      if ([400, 409].includes(getApiErrorStatus(error) ?? 0) || isApiAccessError(error)) {
        store()
        setAwaitingConfirmation(false)
        setHasConflict(true)
      } else {
        setAwaitingConfirmation(true)
      }
    } finally {
      busyGuard.current = false
      setIsBusy(false)
    }
  }

  const answer = (term: Pick<SourceTerm, 'id' | 'learningSnapshot'>, selected: 'remember' | 'already_know' | 'learn_again') => {
    if (pending || hasConflict || !term.learningSnapshot) return
    void submit({
      kind: 'answer', termId: term.id, answer: selected,
      snapshot: term.learningSnapshot, actionId: crypto.randomUUID(),
    })
  }

  const reset = (sourceTitle: string, snapshot: string) => {
    if (pending || hasConflict || !hasCurrentReads()) return
    if (!window.confirm(`Reset learning progress for “${sourceTitle}”? All scores and review schedules will be cleared. Your words and translations will be kept.`)) return

    void submit({ kind: 'reset_source', snapshot, actionId: crypto.randomUUID() })
  }

  return {
    answer, reset, online, isBusy, hasConflict,
    disabled: isBusy || Boolean(pending) || hasConflict || !hasCurrentReads(),
    needsRetry: Boolean(pending) && awaitingConfirmation,
    retry: () => { if (pending) void submit(pending, true) },
    clearConflict: () => setHasConflict(false),
  }
}
