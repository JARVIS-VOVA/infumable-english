import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  reconcilePushBrowserOwner,
  registerAppServiceWorker,
  subscribeToPushNotifications,
} from 'src/features/notifications/api/pushNotifications'
import { captureAppInstallation } from 'src/lib/appInstallation'
import api from 'src/lib/axios'
import { usePushSettings } from '../hooks/usePushSettings'
import { PushDevicesSettings } from './PushDevicesSettings'

vi.mock('src/lib/axios', () => ({ default: { get: vi.fn(), patch: vi.fn(), post: vi.fn() } }))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Version/26.0 Mobile/15E148 Safari/604.1'
const ipad = 'Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X) Version/26.0 Mobile/15E148 Safari/604.1'
const macSafari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.0 Safari/605.1.15'
const serviceWorker = { getRegistration: vi.fn(), register: vi.fn() }
const notification = { permission: 'default' as NotificationPermission, requestPermission: vi.fn() }

const setBrowser = (userAgent: string, { maxTouchPoints = 0, standalone = false, displayMode = false } = {}) => {
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints, standalone, serviceWorker })
  vi.stubGlobal('matchMedia', vi.fn((query) => ({
    matches: query === '(display-mode: standalone)' && displayMode,
  })))
}

const renderSettings = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const Notifications = () => <PushDevicesSettings settings={usePushSettings(1)} />
  return render(<QueryClientProvider client={client}><Notifications /></QueryClientProvider>)
}

const captureNativePrompt = (prompt: () => Promise<unknown>) => {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt })
  act(() => { window.dispatchEvent(event) })
  expect(event.defaultPrevented).toBe(true)
}

let stopCapture: () => void

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.get).mockResolvedValue({ data: { data: [] } })
  notification.permission = 'default'
  notification.requestPermission.mockImplementation(() => {
    notification.permission = 'denied'
    return Promise.resolve('denied')
  })
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('Notification', notification)
  vi.stubGlobal('PushManager', class PushManager {})
  setBrowser('Chrome/148.0')
  stopCapture = captureAppInstallation()
})

afterEach(() => {
  stopCapture()
  vi.unstubAllGlobals()
})

it('keeps a native prompt captured before visiting Settings for a single explicit action', async () => {
  const prompt = vi.fn().mockResolvedValue({ outcome: 'dismissed' })
  captureNativePrompt(prompt)
  renderSettings()
  const user = userEvent.setup()
  const install = screen.getByRole('button', { name: 'Install app' })
  expect(prompt).not.toHaveBeenCalled()

  await user.tab()
  expect(document.activeElement).toBe(install)
  await user.keyboard('{Enter}')

  expect(prompt).toHaveBeenCalledTimes(1)
  const help = screen.getByRole('button', { name: 'Installation help', expanded: false })
  expect(document.activeElement).toBe(help)
  await user.keyboard('{Enter}')
  expect(screen.getByRole('button', { name: 'Installation help', expanded: true })).toBe(help)
  expect(screen.getByText(/look for an install icon in the address bar/).hidden).toBe(false)
  expect(prompt).toHaveBeenCalledTimes(1)
  expect(notification.requestPermission).not.toHaveBeenCalled()
})

it('retires installation help after the browser reports installation', async () => {
  const prompt = vi.fn().mockResolvedValue({ outcome: 'accepted' })
  renderSettings()
  captureNativePrompt(prompt)
  await userEvent.click(screen.getByRole('button', { name: 'Install app' }))
  expect(prompt).toHaveBeenCalledTimes(1)

  act(() => { window.dispatchEvent(new Event('appinstalled')) })

  expect(screen.queryByRole('button', { name: /install/i })).toBeNull()
  expect(notification.requestPermission).not.toHaveBeenCalled()
})

it('reveals manual installation help if the browser rejects the prompt', async () => {
  captureNativePrompt(vi.fn().mockRejectedValue(new Error('Prompt unavailable')))
  renderSettings()

  await userEvent.click(screen.getByRole('button', { name: 'Install app' }))

  expect(await screen.findByRole('button', { name: 'Installation help', expanded: true })).toBeTruthy()
  expect(screen.getByText(/you can keep learning in this browser/i).hidden).toBe(false)
})

it.each([
  [macSafari, /add to dock if available/i],
  ['Android Chrome/148.0', /more, choose install and create shortcut, and tap install\. .*install app or add to home screen/i],
  ['Firefox/150.0', /if your browser offers installation/i],
])('offers browser-specific manual help for %s when no prompt is available', async (agent, instructions) => {
  setBrowser(agent)
  renderSettings()
  expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Installation help' }))

  expect(screen.getByText(instructions).hidden).toBe(false)
  expect(notification.requestPermission).not.toHaveBeenCalled()
})

it.each([
  { device: 'iPhone', agent: iphone },
  { device: 'iPad', agent: ipad },
  { device: 'iPhone/iPad requesting the desktop site', agent: macSafari },
])('requires a Home Screen app for $device push even when the tab exposes push APIs', async ({ agent }) => {
  setBrowser(agent, { maxTouchPoints: 5 })
  renderSettings()

  expect(screen.getByText('Home Screen app required for notifications')).toBeTruthy()
  const install = screen.getByRole('button', { name: 'Install as PWA', expanded: false })
  expect(screen.getByText(/open this page in Safari/i).hidden).toBe(true)
  expect(screen.queryByRole('button', { name: /grant access|install app/i })).toBeNull()
  await expect(subscribeToPushNotifications()).rejects.toThrow('not supported')
  expect(serviceWorker.getRegistration).not.toHaveBeenCalled()
  expect(notification.requestPermission).not.toHaveBeenCalled()

  await userEvent.click(install)
  expect(screen.getByRole('button', { name: 'Install as PWA', expanded: true })).toBe(install)
  expect(screen.getByText(/open this page in Safari/i).hidden).toBe(false)
  await registerAppServiceWorker()
  expect(serviceWorker.register).toHaveBeenCalledTimes(1)
})

it.each([
  { device: 'iPhone', agent: iphone, standalone: true, displayMode: false },
  { device: 'iPad', agent: macSafari, standalone: false, displayMode: true },
])('checks installed $device push support and requests permission only from the button', async ({ device, agent, standalone, displayMode }) => {
  setBrowser(agent, { maxTouchPoints: 5, standalone, displayMode })
  renderSettings()
  const enable = screen.getByRole<HTMLButtonElement>('button', { name: 'Grant Access' })
  await waitFor(() => expect(enable.disabled).toBe(false))

  expect(screen.getByRole('heading', { name: `Safari on ${device}` })).toBeTruthy()
  expect(screen.queryByText('Add to Home Screen')).toBeNull()
  expect(screen.queryByRole('button', { name: /install/i })).toBeNull()
  expect(serviceWorker.getRegistration).toHaveBeenCalledWith('/')
  expect(notification.requestPermission).not.toHaveBeenCalled()

  fireEvent.click(enable)
  expect(notification.requestPermission).toHaveBeenCalledTimes(1)
  await screen.findByText('Blocked in browser settings')
  expect(screen.getByRole('status').textContent).toMatch(/To receive word notifications, allow notifications for Infumable in your device or browser settings/)
})

it('leaves push disabled in a Home Screen app without the required APIs', async () => {
  setBrowser(iphone, { standalone: true })
  vi.stubGlobal('PushManager', undefined)
  renderSettings()

  await screen.findByText('Not supported in this browser')
  expect(screen.queryByRole('button', { name: 'Grant Access' })).toBeNull()
  expect(screen.queryByText('Add to Home Screen')).toBeNull()
  expect(notification.requestPermission).not.toHaveBeenCalled()
})

it('checks the browser subscription owner after sign-in using proof without asking for permission', async () => {
  const proof = { endpoint: 'https://push.example/device', keys: { p256dh: 'public-key', auth: 'secret' } }
  serviceWorker.getRegistration.mockResolvedValue({ pushManager: { getSubscription: async () => ({ toJSON: () => proof }) } })
  const signal = new AbortController().signal

  await reconcilePushBrowserOwner(17, signal)

  expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/v1/push_subscriptions/reconcile_browser_owner', {
    expectedUserId: 17, subscription: proof,
  }, { signal, timeout: 8000 })
  expect(notification.requestPermission).not.toHaveBeenCalled()
})

it('disables notifications for the current browser in Settings', async () => {
  const endpoint = 'https://push.example/device'
  const device = {
    id: 4, endpoint, deviceName: 'Chrome', enabled: true, lastSeenAt: '2026-12-05T12:00:00Z',
  }
  serviceWorker.getRegistration.mockResolvedValue({ pushManager: { getSubscription: async () => ({ endpoint }) } })
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: { data: url === '/api/v1/push_subscriptions' ? [device] : [] },
  }))
  vi.mocked(api.patch).mockResolvedValue({ data: { ...device, enabled: false } })
  renderSettings()

  await screen.findByText('Enabled on this browser')
  await userEvent.click(screen.getByRole('button', { name: 'Disable' }))

  expect(api.patch).toHaveBeenCalledExactlyOnceWith('/api/v1/push_subscriptions/4', {
    pushSubscription: { enabled: false },
  })
  expect(await screen.findByText('Disabled on this browser')).toBeTruthy()
})
