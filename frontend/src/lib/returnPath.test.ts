import { expect, it } from 'vitest'
import { getReturnPath } from './returnPath'

it('preserves a notification action when returning from sign-in', () => {
  expect(getReturnPath({ from: '/terms?mark_learnt_term_id=7' })).toBe('/terms?mark_learnt_term_id=7')
})

it('returns only validated push card parameters from a sign-in URL', () => {
  const review = 'b3d292cd-79fe-422f-9300-46bc5131ec4d'
  expect(getReturnPath(null, `?term_id=7&push_review=${review}&redirect=https://other.example`)).toBe(`/terms?term_id=7&push_review=${review}`)
  expect(getReturnPath(null, `?term_id=7&push_review=${review}&push_answer=unconfirmed`)).toBe(`/terms?term_id=7&push_review=${review}&push_answer=unconfirmed`)
  expect(getReturnPath(null, `?term_id=7&push_review=${review}&push_answer=remember`)).toBe(`/terms?term_id=7&push_review=${review}`)
  expect(getReturnPath(null, `?term_id=9007199254740992&push_review=${review}`)).toBe('/terms')
  expect(getReturnPath(null, '?term_id=7&push_review=//other.example')).toBe('/terms')
})

it.each([undefined, null, {}, { from: '//example.com' }, { from: '/\\example.com' }, { from: '/login' }, { from: 'https://example.com' }])('rejects an unsafe or unusable return path %j', (state) => {
  expect(getReturnPath(state)).toBe('/terms')
})
