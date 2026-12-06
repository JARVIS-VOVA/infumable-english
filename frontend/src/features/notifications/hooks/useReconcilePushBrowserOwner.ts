import { useEffect } from 'react'
import { reconcilePushBrowserOwner } from '../api/pushNotifications'

export function useReconcilePushBrowserOwner(userId?: number) {
  useEffect(() => {
    if (userId === undefined) return

    const controller = new AbortController()
    void reconcilePushBrowserOwner(userId, controller.signal).catch(() => undefined)
    return () => controller.abort()
  }, [userId])
}
