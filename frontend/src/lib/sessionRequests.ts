import { AxiosError, AxiosHeaders, CanceledError, isAxiosError } from 'axios'
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import { isOnline } from './connection'
import { browserAccountScope } from './accountScope'

const SESSION_REQUEST_LOCK = 'infumable-account-session'
const SESSION_REFRESH_LOCK = 'infumable-account-refresh'
const SESSION_PATH = '/api/v1/sessions'
const REFRESH_PATH = `${SESSION_PATH}/refresh`
const NO_IDENTITY_CHANGE = [400, 401, 403, 409, 422, 429]
const localLocks = new Map<string, Promise<void>>()

async function withLock<T>(name: string, mode: LockMode, signal: AbortSignal | undefined, callback: () => Promise<T>): Promise<T> {
  if (signal?.aborted) return Promise.reject(new CanceledError())
  if (typeof navigator.locks?.request === 'function') {
    return await navigator.locks.request(name, { mode, signal }, callback)
  }

  // NOTE: Browsers without Web Locks can still sequence requests in this page.
  const request = (localLocks.get(name) ?? Promise.resolve()).then(() => {
    if (signal?.aborted) throw new CanceledError()
    return callback()
  })
  const completed = request.then(() => undefined, () => undefined)
  localLocks.set(name, completed)
  void completed.then(() => {
    if (localLocks.get(name) === completed) localLocks.delete(name)
  })
  if (!signal) return request

  return new Promise((resolve, reject) => {
    const cancel = () => reject(new CanceledError())
    signal.addEventListener('abort', cancel, { once: true })
    void request.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

async function withDeadline<T>(config: InternalAxiosRequestConfig, callback: (signal?: AbortSignal) => Promise<T>) {
  const source = config.signal as AbortSignal | undefined
  if (!config.timeout) return callback(source)

  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (source?.aborted) cancel()
  source?.addEventListener('abort', cancel, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    cancel()
  }, config.timeout)
  try {
    return await callback(controller.signal)
  } catch (error) {
    if (timedOut) throw new AxiosError(`timeout of ${config.timeout}ms exceeded`, AxiosError.ECONNABORTED, config)
    throw error
  } finally {
    clearTimeout(timer)
    source?.removeEventListener('abort', cancel)
  }
}

function checkSession(config: InternalAxiosRequestConfig, adapter: AxiosAdapter, signal?: AbortSignal) {
  return withLock(SESSION_REFRESH_LOCK, 'exclusive', signal, async () => {
    if (!isOnline()) throw new AxiosError('No internet connection', AxiosError.ERR_NETWORK, config)

    const sessionConfig: InternalAxiosRequestConfig = {
      baseURL: config.baseURL,
      url: SESSION_PATH,
      method: 'get',
      headers: new AxiosHeaders({ Accept: 'application/json' }),
      withCredentials: true,
      signal,
      validateStatus: (status) => status === 200 || status === 401,
    }
    const status = await adapter(sessionConfig)
    if (status.status === 200) {
      const session = typeof status.data === 'string' ? JSON.parse(status.data) : status.data
      if (typeof session?.authenticated !== 'boolean') throw new Error('Invalid session response')
      return session.authenticated
    }

    const refresh = await adapter({
      ...sessionConfig,
      url: REFRESH_PATH,
      method: 'post',
      headers: new AxiosHeaders({ 'Content-Type': 'application/json' }),
      data: '{}',
      validateStatus: (status) => status === 204 || status === 401,
    })
    return refresh.status === 204
  })
}

async function changeIdentity(config: InternalAxiosRequestConfig, adapter: AxiosAdapter, scope: ReturnType<typeof browserAccountScope>) {
  // NOTE: If this document closes before its response arrives, the pending marker outlives the lock.
  const complete = scope.beginTransition()
  let status: number | undefined
  try {
    const response = await adapter(config)
    status = response.status
    return response
  } catch (error) {
    if (isAxiosError(error)) status = error.response?.status
    throw error
  } finally {
    if (status !== undefined && status >= 200 && status < 300) complete('accepted')
    else complete(NO_IDENTITY_CHANGE.includes(status ?? 0) ? 'rejected' : 'uncertain')
  }
}

export const sessionRequestAdapter = (adapter: AxiosAdapter, scope = browserAccountScope()): AxiosAdapter => async (config) => {
  const path = config.url?.split('?')[0] ?? ''
  if (!path.startsWith('/api/v1/')) return adapter(config)

  const identityChange = (path === SESSION_PATH && ['post', 'delete'].includes(config.method ?? '')) ||
    (path === '/api/v1/users' && config.method === 'post')
  const authentication = path === REFRESH_PATH || identityChange
  const currentUser = config.method === 'get' && path === '/api/v1/current_user'
  const bootstrap = currentUser || (config.method === 'get' && path === SESSION_PATH)
  // NOTE: Revoking a session by ID can also clear cookies if it is the current session.
  const changesSession = authentication || (config.method === 'delete' && /^\/api\/v1\/user_sessions\/\d+$/.test(path))
  const generation = scope.generation()
  const resolvingPending = currentUser && scope.awaitingBootstrap()
  const ensureCurrentAccount = () => {
    if (generation === undefined) throw new AxiosError('Could not verify this browser session', AxiosError.ERR_NOT_SUPPORT, config)
    if (!scope.isCurrent(generation) && !bootstrap) throw new CanceledError('The browser session changed')
  }

  return withDeadline(config, (signal) => withLock(SESSION_REQUEST_LOCK, changesSession || resolvingPending ? 'exclusive' : 'shared', signal, async () => {
    // NOTE: Check under the lock because a login in another tab may have run while this request waited.
    ensureCurrentAccount()
    const request = { ...config, signal }
    if (identityChange) return changeIdentity(request, adapter, scope)
    const send = async () => {
      const response = await adapter(request)
      if (currentUser && response.status === 200) scope.establish()
      return response
    }
    try {
      return await send()
    } catch (error) {
      if (authentication || !isAxiosError(error) || error.response?.status !== 401) throw error
      ensureCurrentAccount()
      if (!await checkSession(config, adapter, signal)) {
        if (currentUser) scope.establish()
        if (!bootstrap) scope.invalidate()
        throw error
      }
      ensureCurrentAccount()
      try {
        return await send()
      } catch (retryError) {
        if (currentUser && isAxiosError(retryError) && retryError.response?.status === 401) scope.establish()
        throw retryError
      }
    }
  }))
}
