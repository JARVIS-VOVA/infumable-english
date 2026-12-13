import { Bell, BellOff, MonitorSmartphone, Power, PowerOff, Send, Trash2 } from 'lucide-react'
import type { usePushSettings } from '../hooks/usePushSettings'
import { formatDeviceDate, getCurrentBrowserDeviceName } from '../utils'
import { RequestState } from 'src/features/shared/components/RequestState'
import { InstallAppSettings } from './InstallAppSettings'

const notificationActionBaseClass = 'min-h-11 px-3 py-2 rounded-xl text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2'
const notificationActionIconClass = 'h-4 w-4 shrink-0'

export const PushDevicesSettings = ({ settings }: { settings: ReturnType<typeof usePushSettings> }) => {
  const {
    pushDevices,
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
    devicesError,
    refetchDevices,
    handleEnableNotifications,
    handleSendTestNotification,
    handleToggleDevice,
    handleRenameDevice,
    handleDeleteDevice,
  } = settings

  return (
    <section className="glass-card p-6 sm:p-8 rounded-3xl space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-2xl font-black italic uppercase tracking-tighter text-slate-900 dark:text-white">
            Notifications
          </h3>
          <p className="mt-2 text-xs font-bold uppercase tracking-widest text-slate-600 dark:text-slate-400">
            {notificationsStatus}
          </p>
        </div>
        <div className="h-11 w-11 rounded-2xl bg-primary-500/10 text-primary-500 flex items-center justify-center shrink-0">
          {isCurrentDeviceEnabled ? <Bell className="h-5 w-5" /> : <BellOff className="h-5 w-5" />}
        </div>
      </div>

      <InstallAppSettings />

      {notificationPermission === 'denied' && (
        <p role="status" className="rounded-2xl border border-amber-300/70 bg-amber-50/70 px-4 py-3 text-sm leading-relaxed text-amber-900 dark:border-amber-400/20 dark:bg-amber-500/10 dark:text-amber-100">
          Notifications are blocked. To receive word notifications, allow notifications for Infumable in your device or browser settings, then return to the app and reload it.
        </p>
      )}

      <div className="space-y-3">
        {!!devicesError && <RequestState isError title="Could not load your devices" action="Try again" onAction={() => { void refetchDevices() }} />}
        {shouldShowCurrentBrowserPlaceholder && (
          <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white/50 dark:bg-white/[0.03] px-4 py-4 space-y-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className="h-10 w-10 rounded-2xl bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0">
                <MonitorSmartphone className="h-5 w-5" />
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-black uppercase tracking-wide text-slate-900 dark:text-white">
                    {getCurrentBrowserDeviceName()}
                  </h4>
                  <span className="rounded-full bg-primary-500/10 px-2 py-1 text-[9px] font-black uppercase tracking-widest text-primary-500">
                    Current
                  </span>
                </div>

                <p className="mt-1 text-xs font-bold text-slate-500 dark:text-slate-400">
                  Not connected
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 sm:pl-[52px]">
              <button
                type="button"
                onClick={handleEnableNotifications}
                disabled={
                  isCheckingNotifications ||
                  isEnablingNotifications ||
                  notificationPermission === 'denied'
                }
                className={`${notificationActionBaseClass} bg-primary-500 text-white enabled:hover:bg-primary-600`}
              >
                <Bell className={notificationActionIconClass} />
                <span>{isEnablingNotifications ? 'Granting...' : 'Grant Access'}</span>
              </button>
            </div>
          </div>
        )}

        {pushDevices.length > 0 && (
          pushDevices.map((device) => {
            const isCurrent = device.endpoint === currentEndpoint
            const isTesting = testingDeviceId === device.id
            const isToggling = togglingDeviceId === device.id
            const isDeleting = deletingDeviceId === device.id

            return (
              <div
                key={device.id}
                className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white/50 dark:bg-white/[0.03] px-4 py-4 space-y-4"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="h-10 w-10 rounded-2xl bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <MonitorSmartphone className="h-5 w-5" />
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-black uppercase tracking-wide text-slate-900 dark:text-white">
                        {device.deviceName}
                      </h4>
                      {isCurrent && (
                        <span className="rounded-full bg-primary-500/10 px-2 py-1 text-[9px] font-black uppercase tracking-widest text-primary-500">
                          Current
                        </span>
                      )}
                    </div>

                    <p className="mt-1 text-xs font-bold text-slate-500 dark:text-slate-400">
                      {device.enabled ? 'Enabled' : 'Disabled'} · Last seen {formatDeviceDate(device.lastSeenAt)}
                    </p>
                    <p className={`mt-1 text-xs font-bold ${device.lastDeliveryStatus === 'failed' ? 'text-red-500' : 'text-slate-500 dark:text-slate-400'}`}>
                      {device.lastDeliveryStatus === 'failed'
                        ? `Last delivery failed${device.lastDeliveryError ? `: ${device.lastDeliveryError}` : ''}`
                        : device.lastDeliveryAt
                          ? `Last delivered ${formatDeviceDate(device.lastDeliveryAt)}`
                          : 'No deliveries yet'}
                    </p>
                  </div>
                </div>

                <div className="space-y-2 sm:pl-[52px]">
                  <div className="flex flex-wrap gap-1.5">
                    <input
                      type="text"
                      value={deviceNames[device.id] ?? device.deviceName}
                      onChange={(event) => setDeviceNames((names) => ({ ...names, [device.id]: event.target.value }))}
                            className="h-11 min-w-0 flex-1 basis-44 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-950 px-3 text-base text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500"
                      aria-label="Device name"
                    />
                    <button
                      type="button"
                      onClick={() => handleRenameDevice(device)}
                      disabled={renamingDeviceId === device.id}
                      className={`${notificationActionBaseClass} text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5`}
                    >
                      <span>{renamingDeviceId === device.id ? 'Saving...' : 'Rename'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {isCurrent && (
                      <button
                        type="button"
                        onClick={handleEnableNotifications}
                        disabled={
                          isCheckingNotifications ||
                          isEnablingNotifications ||
                          isDeleting ||
                          !isNotificationsSupported ||
                          notificationPermission === 'denied'
                        }
                        className={`${notificationActionBaseClass} bg-primary-500 text-white enabled:hover:bg-primary-600`}
                      >
                        <Bell className={notificationActionIconClass} />
                        <span>{isEnablingNotifications ? 'Refreshing...' : 'Refresh Access'}</span>
                      </button>
                    )}

                    {isCurrent && (
                      <button
                        type="button"
                        onClick={() => handleSendTestNotification(device)}
                        disabled={!device.enabled || isTesting || isToggling || isDeleting}
                        className={`${notificationActionBaseClass} text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5`}
                      >
                        <Send className={notificationActionIconClass} />
                        <span>{isTesting ? 'Sending...' : 'Test'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleToggleDevice(device)}
                      disabled={isToggling || isTesting || isDeleting}
                      className={`${notificationActionBaseClass} ${
                        device.enabled
                          ? 'text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20'
                          : 'text-primary-500 hover:bg-primary-50 dark:hover:bg-primary-950/20'
                      }`}
                    >
                      {device.enabled ? <PowerOff className={notificationActionIconClass} /> : <Power className={notificationActionIconClass} />}
                      <span>{isToggling ? 'Saving...' : device.enabled ? 'Disable' : 'Enable'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteDevice(device)}
                      disabled={isDeleting || isTesting || isToggling}
                      className={`${notificationActionBaseClass} text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20`}
                    >
                      <Trash2 className={notificationActionIconClass} />
                      <span>{isDeleting ? 'Deleting...' : 'Delete'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )
          })
        )}

        {pushDevices.length === 0 && !shouldShowCurrentBrowserPlaceholder && (
          <div className="rounded-2xl border border-dashed border-slate-200 dark:border-white/10 px-4 py-5 text-sm font-bold text-slate-500 dark:text-slate-400">
            No connected devices yet.
          </div>
        )}
      </div>
    </section>
  )
}
