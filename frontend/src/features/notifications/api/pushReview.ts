import api from 'src/lib/axios'
import { getCurrentPushSubscription } from './pushNotifications'
import type { PracticeAnswer, RecallResult } from 'src/features/sources/api/recall'

export const savePushReviewAnswer = async (presentationId: string, termId: number, answer: PracticeAnswer) => {
  const subscription = await getCurrentPushSubscription().catch(() => null)
  if (!subscription) return null

  const { data } = await api.post<RecallResult>(
    `/api/v1/push_reviews/${presentationId}/answer`,
    { termId, answer, subscription: subscription.toJSON() },
    { timeout: 8000 },
  )
  if (data?.card?.id !== termId) throw new Error('The review response could not be confirmed')

  return data
}
