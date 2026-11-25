const READ_TIMEOUT_MS = 10_000

export const readWithDeadline = async <T>(signal: AbortSignal | undefined, read: (signal: AbortSignal) => Promise<T>): Promise<T> => {
  if (signal?.aborted) throw signal.reason

  const controller = new AbortController()
  const cancel = () => controller.abort(signal?.reason)
  signal?.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(() => {
    controller.abort(new DOMException('Request timed out', 'TimeoutError'))
  }, READ_TIMEOUT_MS)

  const interrupted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
  })
  try {
    return await Promise.race([interrupted, read(controller.signal)])
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}
