import { useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { savePushReviewAnswer } from 'src/features/notifications/api/pushReview'
import { Button } from 'src/features/shared/components/ui'
import type { PracticeAnswer } from 'src/features/sources/api/recall'
import { getApiErrorStatus } from 'src/lib/apiError'
import { invalidateVocabulary } from '../api/invalidateVocabulary'

type Props = {
  presentationId: string
  termId: number
  unconfirmed: boolean
  children: ReactNode
}

export const PushReviewActions = ({ presentationId, termId, unconfirmed, children }: Props) => {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved' | 'unconfirmed' | 'unavailable' | 'answered'>(
    unconfirmed ? 'unconfirmed' : 'ready',
  )
  const [definitionVisible, setDefinitionVisible] = useState(false)
  const submitting = useRef(false)

  const submit = async (answer: PracticeAnswer) => {
    if (submitting.current) return

    submitting.current = true
    setStatus('saving')
    try {
      const result = await savePushReviewAnswer(presentationId, termId, answer)
      if (result) {
        queryClient.setQueryData(['term', termId], result.card)
        void invalidateVocabulary(queryClient)
        setStatus('saved')
        setDefinitionVisible(true)
      } else {
        setStatus('unavailable')
      }
    } catch (error) {
      const status = getApiErrorStatus(error)
      if (status === 401) void queryClient.invalidateQueries({ queryKey: ['user'] })
      if (status === 409) {
        setStatus('answered')
      } else {
        setStatus(status && status < 500 ? 'unavailable' : 'unconfirmed')
      }
      void queryClient.invalidateQueries({ queryKey: ['term', termId] })
    } finally {
      submitting.current = false
    }
  }

  return (
    <>
      {status !== 'saved' && status !== 'answered' && status !== 'unavailable' && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void submit('remember')} disabled={status === 'saving'}>Remember</Button>
          <Button size="sm" variant="secondary" onClick={() => void submit('forgot')} disabled={status === 'saving'}>Forgot</Button>
        </div>
      )}
      {status === 'saved' && <p role="status" className="text-sm">Answer saved.</p>}
      {status === 'unconfirmed' && <p role="alert" className="text-sm">Could not confirm your answer. Check your connection and choose an answer to try again.</p>}
      {status === 'unavailable' && <p role="alert" className="text-sm">This notification can’t be answered on this device. You can still view the card.</p>}
      {status === 'answered' && <p role="alert" className="text-sm">This notification was already answered or the card has changed.</p>}
      {definitionVisible ? children : (
        <Button size="sm" variant="secondary" onClick={() => setDefinitionVisible(true)}>Show definition</Button>
      )}
    </>
  )
}
