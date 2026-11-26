import { useSyncExternalStore } from 'react'

type InstallPromptEvent = Event & { prompt: () => Promise<unknown> }
type InstallationState = InstallPromptEvent | 'installed' | null

let installationState: InstallationState = null
const listeners = new Set<() => void>()

const setInstallationState = (state: InstallationState) => {
  installationState = state
  listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const useAppInstallation = () => useSyncExternalStore(subscribe, () => installationState)

export const captureAppInstallation = () => {
  const onBeforeInstallPrompt = (event: Event) => {
    const candidate = event as InstallPromptEvent
    if (typeof candidate.prompt !== 'function') return

    event.preventDefault()
    setInstallationState(candidate)
  }
  const onAppInstalled = () => setInstallationState('installed')

  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt)
  window.addEventListener('appinstalled', onAppInstalled)
  return () => {
    window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt)
    window.removeEventListener('appinstalled', onAppInstalled)
    setInstallationState(null)
  }
}

export const promptAppInstallation = async () => {
  const event = installationState
  if (!event || event === 'installed') return

  setInstallationState(null)
  await event.prompt()
}

export const getAppleMobileDevice = () => {
  const { userAgent, maxTouchPoints } = navigator

  if (/iPhone/.test(userAgent)) return 'iPhone'
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'iPad'

  return null
}

export const isAppStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches === true ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

export const requiresHomeScreenForPush = () => getAppleMobileDevice() !== null && !isAppStandalone()
