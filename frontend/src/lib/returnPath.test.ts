import { expect, it } from 'vitest'
import { getReturnPath } from './returnPath'

it('preserves a notification action when returning from sign-in', () => {
  expect(getReturnPath({ from: '/terms?mark_learnt_term_id=7' })).toBe('/terms?mark_learnt_term_id=7')
})

it.each([undefined, null, {}, { from: '//example.com' }, { from: '/\\example.com' }, { from: '/login' }, { from: 'https://example.com' }])('rejects an unsafe or unusable return path %j', (state) => {
  expect(getReturnPath(state)).toBe('/terms')
})
