import { expect, it, vi } from 'vitest'
import { browserAccountScope, createAccountScope, watchBrowserAccountScope } from './accountScope'

it('notifies the app of a different tab’s generation before it sends another request', () => {
  const invalidate = vi.fn()
  const stop = watchBrowserAccountScope(invalidate)
  const otherTab = createAccountScope(window.localStorage)
  const finish = otherTab.beginTransition()
  const key = window.localStorage.key(0)

  window.dispatchEvent(new StorageEvent('storage', { storageArea: window.localStorage, key }))
  expect(invalidate).not.toHaveBeenCalled()
  finish('accepted')
  window.dispatchEvent(new StorageEvent('storage', { storageArea: window.sessionStorage, key }))
  expect(invalidate).not.toHaveBeenCalled()

  window.dispatchEvent(new StorageEvent('storage', { storageArea: window.localStorage, key }))
  expect(invalidate).toHaveBeenCalledOnce()
  expect(browserAccountScope().isCurrent()).toBe(false)
  expect(otherTab.isCurrent()).toBe(true)
  window.dispatchEvent(new Event('pageshow'))
  expect(invalidate).toHaveBeenCalledOnce()
  stop()
})
