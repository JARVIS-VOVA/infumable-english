const REVIEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export const getPushReviewReturnPath = (search: string): string | undefined => {
  const params = new URLSearchParams(search)
  const termId = params.get('term_id') ?? ''
  const reviewId = params.get('push_review') ?? ''
  if (!/^[1-9]\d*$/.test(termId) || !Number.isSafeInteger(Number(termId)) || !REVIEW_ID.test(reviewId)) return

  const card = new URLSearchParams({ term_id: termId, push_review: reviewId })
  const answer = params.get('push_answer')
  if (answer === 'unconfirmed' || answer === 'answered') card.set('push_answer', answer)
  return `/terms?${card}`
}

export const getReturnPath = (state: unknown, search = ''): string => {
  const pushReview = getPushReviewReturnPath(search)
  if (pushReview) return pushReview

  const from = (state as { from?: unknown } | null)?.from
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//') || from.includes('\\')) return '/terms'
  return ['/login', '/signup'].includes(from.split('?')[0]) ? '/terms' : from
}
