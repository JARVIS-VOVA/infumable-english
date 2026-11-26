import React from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getApiErrorMessage } from 'src/lib/apiError'
import { requiresHomeScreenForPush } from 'src/lib/appInstallation'
import toast from 'react-hot-toast'
import {
  deletePushSubscriptionDevice,
  getCurrentPushSubscription,
  getPushNotificationDeliveries,
  getPushSubscriptions,
  isPushNotificationSupported,
  renamePushSubscription,
  sendTestPushNotification,
  subscribeToPushNotifications,
  updatePushSubscription,
  type PushSubscriptionDevice,
} from 'src/features/notifications/api/pushNotifications'

const getNotificationPermission = (): NotificationPermission | 'unsupported' =>
  isPushNotificationSupported() ? Notification.permission : 'unsupported'

export const usePushSettings = (userId: number) => {
  const queryClient = useQueryClient()
  const devicesKey = ['pushSubscriptions', userId]
  const deliveriesKey = ['pushNotificationDeliveries', userId]
  const [deliveryPage, setDeliveryPage] = React.useState(1)
  // Only local edits live here; fetched device names remain in the query cache.
  const [deviceNames, setDeviceNames] = React.useState<Record<number, string>>({})
  const [currentEndpoint, setCurrentEndpoint] = React.useState<string | null>(null)
  const [notificationPermission, setNotificationPermission] = React.useState(getNotificationPermission)
  const [isCheckingBrowser, setIsCheckingBrowser] = React.useState(true)
  const [isEnablingNotifications, setIsEnablingNotifications] = React.useState(false)
  const [renamingDeviceId, setRenamingDeviceId] = React.useState<number | null>(null)
  const [testingDeviceId, setTestingDeviceId] = React.useState<number | null>(null)
  const [togglingDeviceId, setTogglingDeviceId] = React.useState<number | null>(null)
  const [deletingDeviceId, setDeletingDeviceId] = React.useState<number | null>(null)

  const { data: pushDevices = [], isPending: isLoadingDevices, error: devicesError, refetch: refetchDevices } = useQuery({
    queryKey: devicesKey,
    queryFn: ({ signal }) => getPushSubscriptions(signal),
  })
  const { data: deliveriesResponse, error: deliveriesError, isPending: isLoadingDeliveries, refetch: refetchDeliveries } = useQuery({
    queryKey: [...deliveriesKey, deliveryPage],
    queryFn: ({ signal }) => getPushNotificationDeliveries(deliveryPage, signal),
  })
  const deliveries = deliveriesResponse?.data ?? []
  const deliveryMeta = deliveriesResponse?.meta ?? null
  const isCheckingNotifications = isLoadingDevices || isCheckingBrowser

  const setPushDevices = (update: (devices: PushSubscriptionDevice[]) => PushSubscriptionDevice[]) => {
    queryClient.setQueryData<PushSubscriptionDevice[]>(devicesKey, (devices) => update(devices ?? []))
  }

  React.useEffect(() => {
    if (devicesError || deliveriesError) {
      toast.error('Could not load notification settings')
    }
  }, [devicesError, deliveriesError])

  React.useEffect(() => {
    let active = true
    const loadBrowserState = async () => {
      try {
        const subscription = await getCurrentPushSubscription()
        if (active) {
          setCurrentEndpoint(subscription?.endpoint ?? null)
        }
      } catch {
        if (active) toast.error('Could not check browser notification access')
      } finally {
        if (active) setIsCheckingBrowser(false)
      }
    }
    void loadBrowserState()
    return () => { active = false }
  }, [])

  const handleEnableNotifications = async () => {
    setIsEnablingNotifications(true)

    try {
      const { browserSubscription, device } = await subscribeToPushNotifications()
      await queryClient.cancelQueries({ queryKey: devicesKey })
      setCurrentEndpoint(browserSubscription.endpoint)
      setPushDevices((devices) => {
        const nextDevices = devices.filter((item) => item.id !== device.id && item.endpoint !== currentEndpoint)
        return [device, ...nextDevices]
      })
      toast.success('Notifications enabled')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to enable notifications')
    } finally {
      setNotificationPermission(getNotificationPermission())
      setIsEnablingNotifications(false)
    }
  }

  const handleSendTestNotification = async (device: PushSubscriptionDevice) => {
    setTestingDeviceId(device.id)

    try {
      await sendTestPushNotification(device.id)
      toast.success('Test notification sent')
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to send test notification'))
    } finally {
      try {
        await Promise.all([
          refetchDevices({ throwOnError: true }),
          queryClient.invalidateQueries({ queryKey: deliveriesKey }, { throwOnError: true }),
        ])
        setDeliveryPage(1)
      } catch {
        toast.error('Could not refresh notification status')
      }

      setTestingDeviceId(null)
    }
  }

  const handleToggleDevice = async (device: PushSubscriptionDevice) => {
    setTogglingDeviceId(device.id)

    try {
      await queryClient.cancelQueries({ queryKey: devicesKey })
      const updatedDevice = await updatePushSubscription(device.id, !device.enabled)
      setPushDevices((devices) => devices.map((item) => (item.id === updatedDevice.id ? updatedDevice : item)))
      toast.success(updatedDevice.enabled ? 'Notifications enabled' : 'Notifications disabled')
    } catch {
      toast.error('Failed to update notification device')
    } finally {
      setTogglingDeviceId(null)
    }
  }

  const handleRenameDevice = async (device: PushSubscriptionDevice) => {
    setRenamingDeviceId(device.id)
    const submittedDraft = deviceNames[device.id]

    try {
      await queryClient.cancelQueries({ queryKey: devicesKey })
      const nextName = submittedDraft?.trim()
      const updatedDevice = await renamePushSubscription(device.id, nextName || device.deviceName)
      setPushDevices((devices) => devices.map((item) => (item.id === updatedDevice.id ? updatedDevice : item)))
      setDeviceNames((names) => {
        if (names[device.id] !== submittedDraft) return names
        const nextNames = { ...names }
        delete nextNames[device.id]
        return nextNames
      })
      toast.success('Device renamed')
    } catch {
      toast.error('Failed to rename notification device')
    } finally {
      setRenamingDeviceId(null)
    }
  }

  const handleDeleteDevice = async (device: PushSubscriptionDevice) => {
    setDeletingDeviceId(device.id)

    try {
      await queryClient.cancelQueries({ queryKey: devicesKey })
      const isCurrent = device.endpoint === currentEndpoint
      await deletePushSubscriptionDevice(device.id)

      if (isCurrent) {
        const subscription = await getCurrentPushSubscription()
        await subscription?.unsubscribe()
        setCurrentEndpoint(null)
        setNotificationPermission(getNotificationPermission())
      }

      setPushDevices((devices) => devices.filter((item) => item.id !== device.id))
      setDeviceNames((names) => {
        const nextNames = { ...names }
        delete nextNames[device.id]
        return nextNames
      })
      toast.success('Notification device deleted')
    } catch {
      toast.error('Failed to delete notification device')
    } finally {
      setDeletingDeviceId(null)
    }
  }

  const isNotificationsSupported = notificationPermission !== 'unsupported'
  const currentDevice = pushDevices.find((device) => device.endpoint === currentEndpoint)
  const shouldShowCurrentBrowserPlaceholder = !currentDevice && isNotificationsSupported
  const isCurrentDeviceEnabled = !!currentDevice?.enabled
  const notificationsStatus = (() => {
    if (requiresHomeScreenForPush()) {
      return 'Home Screen app required for notifications'
    }

    if (isCheckingNotifications) {
      return 'Checking...'
    }

    if (!isNotificationsSupported) {
      return 'Not supported in this browser'
    }

    if (notificationPermission === 'denied') {
      return 'Blocked in browser settings'
    }

    if (isCurrentDeviceEnabled) {
      return 'Enabled on this browser'
    }

    if (currentDevice) {
      return 'Disabled on this browser'
    }

    if (currentEndpoint) {
      return 'Access granted on this browser'
    }

    return 'No access on this browser'
  })()

  return {
    pushDevices,
    deliveries,
    deliveryMeta,
    deliveriesError,
    isLoadingDeliveries,
    refetchDeliveries,
    devicesError,
    refetchDevices,
    setDeliveryPage,
    deviceNames,
    setDeviceNames,
    currentEndpoint,
    notificationPermission,
    isCheckingNotifications,
    isEnablingNotifications,
    renamingDeviceId,
    testingDeviceId,
    togglingDeviceId,
    deletingDeviceId,
    isNotificationsSupported,
    shouldShowCurrentBrowserPlaceholder,
    isCurrentDeviceEnabled,
    notificationsStatus,
    handleEnableNotifications,
    handleSendTestNotification,
    handleToggleDevice,
    handleRenameDevice,
    handleDeleteDevice,
  }
}
