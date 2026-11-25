export class ApiMessageError extends Error {}

export const getApiErrorStatus = (error: unknown) => {
  if (typeof error !== 'object' || error === null) return undefined
  return (error as { response?: { status?: number } }).response?.status
}

export const isApiAccessError = (error: unknown) => {
  const status = getApiErrorStatus(error)
  return status === 401 || status === 403 || status === 404
}

export const getApiErrorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof ApiMessageError) return error.message
  if (typeof error !== 'object' || error === null) return fallback
  const payload = (error as { response?: { data?: { errors?: unknown; error?: unknown } } }).response?.data
  if (Array.isArray(payload?.errors)) {
    const messages = payload.errors.filter((message): message is string => typeof message === 'string')
    if (messages.length) return messages.join(', ')
  }
  return typeof payload?.error === 'string' ? payload.error : fallback
}
