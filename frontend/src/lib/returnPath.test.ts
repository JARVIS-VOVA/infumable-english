import { expect, it } from 'vitest'
import { getReturnPath } from './returnPath'

it('preserves a notification action when returning from sign-in', () => {
  expect(getReturnPath({ from: '/terms?mark_learnt_term_id=7' })).toBe('/terms?mark_learnt_term_id=7')
})

it('returns only a validated term parameter from a sign-in URL', () => {
  expect(getReturnPath(null, '?term_id=7&redirect=https://other.example')).toBe('/terms?term_id=7')
  expect(getReturnPath(null, '?term_id=9007199254740992')).toBe('/terms')
  expect(getReturnPath(null, '?term_id=//other.example')).toBe('/terms')
})

it.each([undefined, null, {}, { from: '//example.com' }, { from: '/\\example.com' }, { from: '/login' }, { from: 'https://example.com' }])('rejects an unsafe or unusable return path %j', (state) => {
  expect(getReturnPath(state)).toBe('/terms')
})
