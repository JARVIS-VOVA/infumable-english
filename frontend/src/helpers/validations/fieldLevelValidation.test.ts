import { expect, it } from 'vitest'
import { required, email } from './fieldLevelValidation'

it('rejects whitespace-only required values', () => {
  expect(required('   ', {})).toBe('Required')
})

it('accepts modern email domains and rejects whitespace', () => {
  expect(email('reader@example.technology', {})).toBeUndefined()
  expect(email('reader name@example.com', {})).toBe('Invalid email address')
})
