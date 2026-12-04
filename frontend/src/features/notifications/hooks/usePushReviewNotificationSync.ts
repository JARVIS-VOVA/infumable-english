import { useEffect } from 'react'
import { syncPushReviewNotifications } from '../api/syncPushReviewNotifications'

export function usePushReviewNotificationSync(userId?: number) {
  useEffect(() => {
    if (userId === undefined) return

    let active: AbortController | undefined
    const sync = () => {
      if (active || document.visibilityState !== 'visible' || !navigator.onLine) return
      const controller = new AbortController()
      active = controller
      void syncPushReviewNotifications(userId, controller.signal).catch(() => undefined).finally(() => {
        if (active === controller) active = undefined
      })
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        sync()
      } else {
        active?.abort()
        active = undefined
      }
    }

    sync()
    window.addEventListener('focus', sync)
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      active?.abort()
      window.removeEventListener('focus', sync)
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [userId])
}
