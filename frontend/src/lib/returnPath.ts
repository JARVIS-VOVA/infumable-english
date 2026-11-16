export const getReturnPath = (state: unknown): string => {
  const from = (state as { from?: unknown } | null)?.from
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//') || from.includes('\\')) return '/terms'
  return ['/login', '/signup'].includes(from.split('?')[0]) ? '/terms' : from
}
