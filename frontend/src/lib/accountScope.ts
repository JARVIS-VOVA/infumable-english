const STORAGE_KEY = 'infumable-account-generation'
const INITIAL_GENERATION = '_'.repeat(32)
const PENDING_PREFIX = 'pending:'
type GenerationStore = Pick<Storage, 'getItem' | 'setItem'>
type TransitionOutcome = 'accepted' | 'rejected' | 'uncertain'

const isPending = (marker: string | null | undefined): marker is `${typeof PENDING_PREFIX}${string}` => marker?.startsWith(PENDING_PREFIX) ?? false

export function createAccountScope(storage: GenerationStore) {
  const read = () => {
    try {
      const stored = storage.getItem(STORAGE_KEY)
      return stored === INITIAL_GENERATION ? null : stored
    } catch {
      return undefined
    }
  }

  let generation = read()
  let waitingForBootstrap = isPending(generation)
  let invalidated = false
  const listeners = new Set<() => void>()

  const invalidate = () => {
    if (invalidated) return
    invalidated = true
    for (const listener of listeners) listener()
  }

  const isCurrent = (candidate = generation) => {
    const shared = read()
    if (!waitingForBootstrap && shared !== generation) invalidate()
    return !waitingForBootstrap && !invalidated && shared !== undefined && candidate === generation
  }

  const observe = () => {
    const shared = read()
    // NOTE: Storage events can arrive before a credential request releases its lock and restores a rejected transition.
    if (!waitingForBootstrap && !isPending(shared) && shared !== generation) invalidate()
  }

  const beginTransition = () => {
    const previous = generation
    const next = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    const pending = `${PENDING_PREFIX}${next}`
    storage.setItem(STORAGE_KEY, pending)

    return (outcome: TransitionOutcome) => {
      try {
        if (read() !== pending) {
          invalidate()
          return
        }
        storage.setItem(STORAGE_KEY, outcome === 'rejected' ? previous ?? INITIAL_GENERATION : next)
        if (outcome === 'accepted') generation = next
      } catch (error) {
        invalidate()
        throw error
      } finally {
        if (outcome === 'uncertain') invalidate()
      }
    }
  }

  const establish = () => {
    if (!waitingForBootstrap || invalidated) return

    const shared = read()
    if (shared === undefined) throw new Error('Could not verify this browser session')
    const settled = isPending(shared) ? shared.slice(PENDING_PREFIX.length) : shared
    if (isPending(shared)) storage.setItem(STORAGE_KEY, settled ?? INITIAL_GENERATION)
    generation = settled
    waitingForBootstrap = false
  }

  return {
    generation: () => generation,
    awaitingBootstrap: () => waitingForBootstrap,
    establish,
    isCurrent,
    observe,
    invalidate,
    beginTransition,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      if (invalidated) listener()
      else observe()
      return () => { listeners.delete(listener) }
    },
  }
}

let browserScope: ReturnType<typeof createAccountScope> | undefined

export function browserAccountScope() {
  browserScope ??= createAccountScope({
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  })
  return browserScope
}

export function watchBrowserAccountScope(onInvalidated: () => void) {
  const scope = browserAccountScope()
  const restore = () => scope.observe()
  const check = (event: StorageEvent) => {
    if ((event.key === null || event.key === STORAGE_KEY) && event.storageArea === window.localStorage) restore()
  }
  window.addEventListener('storage', check)
  window.addEventListener('pageshow', restore)
  const unsubscribe = scope.subscribe(onInvalidated)
  return () => {
    window.removeEventListener('storage', check)
    window.removeEventListener('pageshow', restore)
    unsubscribe()
  }
}
