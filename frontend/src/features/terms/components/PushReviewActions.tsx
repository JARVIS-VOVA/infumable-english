import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { savePushReviewAnswer } from 'src/features/notifications/api/pushReview'
import { Button } from 'src/features/shared/components/ui'
import type { PracticeAnswer } from 'src/features/sources/api/recall'
import { getApiErrorStatus } from 'src/lib/apiError'
import { termQueryKey } from '../api/getTerms'
import { invalidateVocabulary } from '../api/invalidateVocabulary'

type Props = {
  presentationId: string
  termId: number
  alreadyAnswered?: boolean
  unconfirmed: boolean
  onUnconfirmedChange: (unconfirmed: boolean) => void
  children: ReactNode
}

export const PushReviewActions = ({ presentationId, termId, alreadyAnswered, unconfirmed, onUnconfirmedChange, children }: Props) => {
  const queryClient = useQueryClient()
  const answerHintId = useId()
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved' | 'unavailable' | 'answered'>(alreadyAnswered ? 'answered' : 'ready')
  const [definitionVisible, setDefinitionVisible] = useState(false)
  const submitting = useRef(false)
  const mounted = useRef(false)

  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const submit = async (answer: PracticeAnswer) => {
    if (submitting.current) return

    submitting.current = true
    setStatus('saving')
    try {
      const result = await savePushReviewAnswer(presentationId, termId, answer)
      if (result) {
        void invalidateVocabulary(queryClient)
        onUnconfirmedChange(false)
        setStatus('saved')
        setDefinitionVisible(true)
      } else {
        setStatus('unavailable')
      }
    } catch (error) {
      const status = getApiErrorStatus(error)
      if (status === 401 && mounted.current) void queryClient.invalidateQueries({ queryKey: ['user'] })
      if (status === 409) {
        onUnconfirmedChange(false)
        setStatus('answered')
      } else if (status && status < 500) {
        setStatus('unavailable')
      } else {
        onUnconfirmedChange(true)
        setStatus('ready')
      }
      // NOTE: A departed review must not cancel the current card's authorization read.
      void queryClient.invalidateQueries({ queryKey: termQueryKey(termId) }, { cancelRefetch: mounted.current })
    } finally {
      submitting.current = false
    }
  }

  return (
    <>
      {status !== 'saved' && status !== 'answered' && status !== 'unavailable' && (
        <div className="space-y-2">
          <p id={answerHintId} className="text-sm text-slate-700 dark:text-slate-300">
            One correct meaning is enough to choose Remember.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button aria-describedby={answerHintId} size="sm" onClick={() => void submit('remember')} disabled={status === 'saving'}>Remember</Button>
            <Button aria-describedby={answerHintId} size="sm" variant="secondary" onClick={() => void submit('forgot')} disabled={status === 'saving'}>Forgot</Button>
          </div>
        </div>
      )}
      {status === 'saved' && <p role="status" className="text-sm">Answer saved.</p>}
      {unconfirmed && status === 'ready' && <p role="alert" className="text-sm">Could not confirm your answer. Check your connection and choose an answer to try again.</p>}
      {status === 'unavailable' && <p role="alert" className="text-sm">This notification can’t be answered on this device. You can still view the card.</p>}
      {status === 'answered' && <p role="alert" className="text-sm">This notification was already answered or the card has changed.</p>}
      {definitionVisible ? children : (
        <Button size="sm" variant="secondary" onClick={() => setDefinitionVisible(true)}>Show definition</Button>
      )}
    </>
  )
}
