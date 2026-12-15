export const getTermReturnPath = (search: string): string | undefined => {
  const params = new URLSearchParams(search)
  const termId = params.get('term_id') ?? ''
  if (!/^[1-9]\d*$/.test(termId) || !Number.isSafeInteger(Number(termId))) return
  return `/terms?term_id=${termId}`
}

export const getReturnPath = (state: unknown, search = ''): string => {
  const termPath = getTermReturnPath(search)
  if (termPath) return termPath

  const from = (state as { from?: unknown } | null)?.from
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//') || from.includes('\\')) return '/terms'
  return ['/login', '/signup'].includes(from.split('?')[0]) ? '/terms' : from
}
