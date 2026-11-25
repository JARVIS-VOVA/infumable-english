import { onlineManager } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'

const subscribe = (listener: () => void) => onlineManager.subscribe(listener)

export const isOnline = () => onlineManager.isOnline() && navigator.onLine
export const useOnline = () => useSyncExternalStore(subscribe, isOnline)

export const installReconnectReload = (reloadPage = () => window.location.reload()) => {
  let reloadRequested = false
  onlineManager.setOnline(navigator.onLine)

  const reconnect = () => {
    if (!navigator.onLine || onlineManager.isOnline() || reloadRequested) return

    // NOTE: Keep this document offline so its queries and mutations cannot resume before navigation.
    reloadRequested = true
    reloadPage()
  }

  onlineManager.setEventListener((setOnline) => {
    const disconnect = () => setOnline(false)
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', reconnect)
    return () => {
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', reconnect)
    }
  })

  return reconnect
}
