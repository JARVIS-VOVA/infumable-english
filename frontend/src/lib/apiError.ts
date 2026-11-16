export const getApiErrorMessage = (error: unknown, fallback: string): string => {
  if (typeof error !== 'object' || error === null) return fallback
  const payload = (error as { response?: { data?: { errors?: unknown; error?: unknown } } }).response?.data
  if (Array.isArray(payload?.errors)) {
    const messages = payload.errors.filter((message): message is string => typeof message === 'string')
    if (messages.length) return messages.join(', ')
  }
  return typeof payload?.error === 'string' ? payload.error : fallback
}
