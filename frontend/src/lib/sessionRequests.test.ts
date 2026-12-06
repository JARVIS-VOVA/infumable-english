import axios, { AxiosError, AxiosHeaders } from 'axios'
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAccountScope } from './accountScope'
import { sessionRequestAdapter } from './sessionRequests'

const accountPath = '/api/v1/current_user'
const sessionPath = '/api/v1/sessions'
const refreshPath = `${sessionPath}/refresh`

function reply(config: InternalAxiosRequestConfig, status: number, data?: unknown) {
  const response: AxiosResponse = { config, status, data, statusText: String(status), headers: new AxiosHeaders() }
  if (config.validateStatus && !config.validateStatus(status)) {
    throw new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, undefined, response)
  }
  return response
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((complete) => { resolve = complete })
  return { promise, resolve }
}

afterEach(() => vi.unstubAllGlobals())

describe('browser session requests', () => {
  it('shares a refresh between concurrent requests while preserving each request body', async () => {
    let renewed = false
    let renewal = Promise.resolve()
    const lock = vi.fn((name: string, _options: LockOptions, operation: () => Promise<unknown>) => {
      if (name.endsWith('session')) return operation()
      const result = renewal.then(operation)
      renewal = result.then(() => undefined)
      return result
    })
    vi.stubGlobal('navigator', { onLine: true, locks: { request: lock } })
    const response = vi.fn(async (config: InternalAxiosRequestConfig) => {
      if (config.url === sessionPath) return renewed ? reply(config, 200, '{"authenticated":true}') : reply(config, 401)
      if (config.url === refreshPath) {
        renewed = true
        return reply(config, 204)
      }
      return reply(config, renewed ? 200 : 401, renewed ? JSON.parse(config.data) : undefined)
    })
    const client = axios.create({ adapter: sessionRequestAdapter(response), withCredentials: true })

    const results = await Promise.all([
      client.patch(accountPath, { username: 'First' }),
      client.patch(accountPath, { username: 'Second' }),
    ])

    expect(results.map(({ data }) => data)).toEqual([{ username: 'First' }, { username: 'Second' }])
    const requests = response.mock.calls.map(([config]) => config)
    expect(requests.filter(({ url }) => url === refreshPath)).toHaveLength(1)
    expect(requests.find(({ url }) => url === refreshPath)).toMatchObject({ method: 'post', withCredentials: true, data: '{}' })
    expect(requests.filter(({ url }) => url === accountPath).map(({ data }) => data)).toEqual([
      '{"username":"First"}', '{"username":"Second"}', '{"username":"First"}', '{"username":"Second"}',
    ])
    expect(lock).toHaveBeenCalledWith('infumable-account-session', expect.objectContaining({ mode: 'shared' }), expect.any(Function))
    expect(lock).toHaveBeenCalledWith('infumable-account-refresh', expect.objectContaining({ mode: 'exclusive' }), expect.any(Function))
  })

  it('finishes refresh and retry before starting a queued login with different credentials', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    const refreshStarted = deferred()
    const releaseRefresh = deferred()
    const sequence: string[] = []
    let authenticated = false
    const response = vi.fn(async (config: InternalAxiosRequestConfig) => {
      if (config.url === refreshPath) {
        sequence.push('refresh')
        refreshStarted.resolve()
        await releaseRefresh.promise
        authenticated = true
        return reply(config, 204)
      }
      if (config.url === sessionPath && config.method === 'get') return reply(config, 401)
      if (config.url === sessionPath) {
        sequence.push('different login')
        return reply(config, 200)
      }
      sequence.push(authenticated ? 'old account retry' : 'old account attempt')
      return reply(config, authenticated ? 200 : 401)
    })
    const client = axios.create({ adapter: sessionRequestAdapter(response) })
    const pending = client.patch(accountPath, { username: 'Old account' })
    await refreshStarted.promise
    const login = client.post(sessionPath, { session: { email: 'different@example.com' } })

    releaseRefresh.resolve()
    await Promise.all([pending, login])

    expect(sequence).toEqual(['old account attempt', 'refresh', 'old account retry', 'different login'])
  })

  it.each([
    ['get', '/api/v1/user_sessions', 'shared'],
    ['delete', '/api/v1/user_sessions/17', 'exclusive'],
    ['delete', '/api/v1/user_sessions/others', 'shared'],
  ] as const)('uses the browser session lock for %s %s in %s mode', async (method, url, mode) => {
    const lock = vi.fn((_name: string, _options: LockOptions, operation: () => Promise<unknown>) => operation())
    vi.stubGlobal('navigator', { onLine: true, locks: { request: lock } })
    const client = axios.create({ adapter: sessionRequestAdapter(async (config) => reply(config, 200)) })

    await client.request({ method, url })

    expect(lock).toHaveBeenCalledExactlyOnceWith('infumable-account-session', expect.objectContaining({ mode }), expect.any(Function))
  })

  it('keeps the original unauthorized response when there is no session to refresh', async () => {
    const response = vi.fn(async (config: InternalAxiosRequestConfig) => config.url === sessionPath
      ? reply(config, 200, { authenticated: false }) : reply(config, 401))
    const client = axios.create({ adapter: sessionRequestAdapter(response) })

    await expect(client.get(accountPath)).rejects.toMatchObject({ config: { url: accountPath }, response: { status: 401 } })
    expect(response.mock.calls.map(([{ url }]) => url)).toEqual([accountPath, sessionPath])
  })

  it('clears a remotely ended account on a protected 401 without restarting guest bootstrap', async () => {
    const scope = createAccountScope({ getItem: () => null, setItem: () => undefined })
    const invalidated = vi.fn()
    const stop = scope.subscribe(invalidated)
    const response = vi.fn(async (config: InternalAxiosRequestConfig) => config.url === sessionPath
      ? reply(config, 200, { authenticated: false }) : reply(config, 401))
    const client = axios.create({ adapter: sessionRequestAdapter(response, scope) })

    await expect(client.get(accountPath)).rejects.toMatchObject({ response: { status: 401 } })
    expect(invalidated).not.toHaveBeenCalled()
    await expect(client.get('/api/v1/terms')).rejects.toMatchObject({ response: { status: 401 } })
    expect(invalidated).toHaveBeenCalledOnce()
    await expect(client.get(accountPath)).rejects.toMatchObject({ response: { status: 401 } })
    expect(invalidated).toHaveBeenCalledOnce()
    stop()
  })

  it('does not refresh auth endpoints or repeat a protected retry', async () => {
    const check = vi.fn(async (config: InternalAxiosRequestConfig) => config.url === sessionPath && config.method === 'get'
      ? reply(config, 200, { authenticated: true }) : reply(config, 401))
    const client = axios.create({ adapter: sessionRequestAdapter(check) })

    await expect(client.post(sessionPath)).rejects.toMatchObject({ response: { status: 401 } })
    await expect(client.delete(sessionPath)).rejects.toMatchObject({ response: { status: 401 } })
    await expect(client.get(accountPath)).rejects.toMatchObject({ response: { status: 401 } })
    expect(check.mock.calls.map(([{ method, url }]) => `${method} ${url}`)).toEqual([
      `post ${sessionPath}`, `delete ${sessionPath}`, `get ${accountPath}`, `get ${sessionPath}`, `get ${accountPath}`,
    ])
  })

  it('cancels a queued request without a refresh or transport call for that request', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    const hold = deferred()
    const response = vi.fn(async (config: InternalAxiosRequestConfig) => {
      await hold.promise
      return reply(config, 200)
    })
    const client = axios.create({ adapter: sessionRequestAdapter(response) })
    const login = client.post(sessionPath)
    const controller = new AbortController()
    const pending = client.get(accountPath, { signal: controller.signal })

    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: AxiosError.ERR_CANCELED })
    hold.resolve()
    await login
    expect(response.mock.calls.map(([{ url }]) => url)).toEqual([sessionPath])
  })

  it('blocks queued and later stale-tab requests after another tab signs in, then restores a fresh tab', async () => {
    let browserIdentity = 17
    let generation: string | null = null
    const store = { getItem: () => generation, setItem: (_key: string, value: string) => { generation = value } }
    const releaseLogin = deferred()
    const loginStarted = deferred()
    let queue = Promise.resolve()
    const lock = vi.fn((_name: string, _options: LockOptions, operation: () => Promise<unknown>) => {
      const request = queue.then(operation)
      queue = request.then(() => undefined, () => undefined)
      return request
    })
    vi.stubGlobal('navigator', { onLine: true, locks: { request: lock } })
    const response = vi.fn(async (config: InternalAxiosRequestConfig) => {
      if (config.url === sessionPath && config.method === 'post') {
        loginStarted.resolve()
        await releaseLogin.promise
        browserIdentity = 25
      }
      return reply(config, 200, { id: browserIdentity })
    })
    const oldScope = createAccountScope(store)
    const invalidated = vi.fn()
    const unsubscribe = oldScope.subscribe(invalidated)
    const oldTab = axios.create({ adapter: sessionRequestAdapter(response, oldScope) })
    const secondTab = axios.create({ adapter: sessionRequestAdapter(response, createAccountScope(store)) })
    const login = secondTab.post(sessionPath)
    await loginStarted.promise
    expect(generation).toMatch(/^pending:/)
    const queued = expect(oldTab.patch(accountPath, { username: 'Old tab' })).rejects.toMatchObject({ code: AxiosError.ERR_CANCELED })
    releaseLogin.resolve()
    await login
    await queued

    await expect(oldTab.get('/api/v1/terms')).rejects.toMatchObject({ code: AxiosError.ERR_CANCELED })
    expect(response.mock.calls.map(([{ method, url }]) => [method, url])).toEqual([['post', sessionPath]])
    expect(invalidated).toHaveBeenCalledOnce()
    await expect(secondTab.get('/api/v1/terms')).resolves.toMatchObject({ data: { id: 25 } })

    await expect(oldTab.get(accountPath)).resolves.toMatchObject({ data: { id: 25 } })
    await expect(oldTab.patch(accountPath, { username: 'Still old' })).rejects.toMatchObject({ code: AxiosError.ERR_CANCELED })

    const freshTab = axios.create({ adapter: sessionRequestAdapter(response, createAccountScope(store)) })
    await expect(freshTab.get(accountPath)).resolves.toMatchObject({ data: { id: 25 } })
    await expect(freshTab.patch(accountPath, { username: 'Fresh account' })).resolves.toMatchObject({ data: { id: 25 } })
    unsubscribe()
  })

  it('invalidates the issuing tab and other tabs if the sign-in response is lost', async () => {
    let generation: string | null = null
    const store = { getItem: () => generation, setItem: (_key: string, value: string) => { generation = value } }
    const issuingScope = createAccountScope(store)
    const invalidated = vi.fn()
    const stop = issuingScope.subscribe(invalidated)
    const response = vi.fn(async (config: InternalAxiosRequestConfig) => {
      if (config.url === sessionPath) throw new AxiosError('Connection lost', AxiosError.ERR_NETWORK)
      return reply(config, 200)
    })
    const oldTab = axios.create({ adapter: sessionRequestAdapter(response, createAccountScope(store)) })
    const newTab = axios.create({ adapter: sessionRequestAdapter(response, issuingScope) })

    await expect(newTab.post(sessionPath)).rejects.toMatchObject({ code: AxiosError.ERR_NETWORK })
    expect(invalidated).toHaveBeenCalledOnce()
    await expect(newTab.get('/api/v1/terms')).rejects.toMatchObject({ code: AxiosError.ERR_CANCELED })
    await expect(oldTab.get('/api/v1/terms')).rejects.toMatchObject({ code: AxiosError.ERR_CANCELED })
    expect(response.mock.calls.map(([{ url }]) => url)).toEqual([sessionPath])
    stop()
  })

  it.each(['signed in', 'guest'])('blocks old requests after a tab closes mid-write and recovers a verified %s', async (identity) => {
    let marker: string | null = 'existing-account'
    const store = { getItem: () => marker, setItem: (_key: string, value: string) => { marker = value } }
    const oldScope = createAccountScope(store)
    const invalidated = vi.fn()
    const stop = oldScope.subscribe(invalidated)
    createAccountScope(store).beginTransition()
    oldScope.observe()
    expect(invalidated).not.toHaveBeenCalled()

    const response = vi.fn(async (config: InternalAxiosRequestConfig) => {
      if (identity === 'guest' && config.url === accountPath) return reply(config, 401)
      if (config.url === sessionPath) return reply(config, 200, { authenticated: false })
      return reply(config, 200, { id: 25 })
    })
    const staleTab = axios.create({ adapter: sessionRequestAdapter(response, oldScope) })
    const freshScope = createAccountScope(store)
    const freshInvalidated = vi.fn()
    const stopFresh = freshScope.subscribe(freshInvalidated)
    const freshTab = axios.create({ adapter: sessionRequestAdapter(response, freshScope) })

    await expect(staleTab.get('/api/v1/terms')).rejects.toMatchObject({ code: AxiosError.ERR_CANCELED })
    await expect(freshTab.get('/api/v1/terms')).rejects.toMatchObject({ code: AxiosError.ERR_CANCELED })
    expect(response).not.toHaveBeenCalled()
    expect(invalidated).toHaveBeenCalledOnce()
    expect(freshScope.awaitingBootstrap()).toBe(true)

    if (identity === 'guest') {
      await expect(freshTab.get(accountPath)).rejects.toMatchObject({ response: { status: 401 } })
      expect(freshInvalidated).not.toHaveBeenCalled()
    } else {
      await expect(freshTab.get(accountPath)).resolves.toMatchObject({ data: { id: 25 } })
      await expect(freshTab.patch(accountPath, { username: 'Fresh' })).resolves.toMatchObject({ data: { id: 25 } })
    }
    expect(freshScope.awaitingBootstrap()).toBe(false)
    expect(freshScope.isCurrent()).toBe(true)
    expect(marker).not.toMatch(/^pending:/)
    stopFresh()
    stop()
  })

  it('keeps other tabs current when Rails rejects new credentials without writing cookies', async () => {
    let generation: string | null = null
    const store = { getItem: () => generation, setItem: (_key: string, value: string) => { generation = value } }
    const oldScope = createAccountScope(store)
    const invalidated = vi.fn()
    const stop = oldScope.subscribe(invalidated)
    const response = vi.fn(async (config: InternalAxiosRequestConfig) => {
      if (config.url === sessionPath) {
        expect(generation).toMatch(/^pending:/)
        oldScope.observe()
        expect(invalidated).not.toHaveBeenCalled()
        return reply(config, 422)
      }
      return reply(config, 200)
    })
    const oldTab = axios.create({ adapter: sessionRequestAdapter(response, oldScope) })
    const newTab = axios.create({ adapter: sessionRequestAdapter(response, createAccountScope(store)) })

    await expect(newTab.post(sessionPath)).rejects.toMatchObject({ response: { status: 422 } })
    await expect(oldTab.get('/api/v1/terms')).resolves.toMatchObject({ status: 200 })
    expect(invalidated).not.toHaveBeenCalled()
    stop()
  })
})
