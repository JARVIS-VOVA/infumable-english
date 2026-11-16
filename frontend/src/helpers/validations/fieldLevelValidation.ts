type ValidatorValue = unknown
type Validator = (value: ValidatorValue, allValues: object) => string | undefined

export const required: Validator = (value) =>
  (typeof value === 'string' ? value.trim().length > 0 : !!value) ? undefined : 'Required'

export const email: Validator = (value) =>
  typeof value === 'string' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    ? 'Invalid email address'
    : undefined

export const minLength = (min: number): Validator => (value) =>
  typeof value === 'string' && value.length < min ? `Must be at least ${min} characters` : undefined

export const minLengthPassword = minLength(6)

export const passwordsMatch: Validator = (value, allValues) =>
  value !== (allValues as { password?: unknown }).password ? 'Passwords do not match' : undefined

export const composeValidators = (...validators: Validator[]) => (value: ValidatorValue, allValues: object) =>
  validators.reduce<string | undefined>((error, validator) => error ?? validator(value, allValues), undefined)
