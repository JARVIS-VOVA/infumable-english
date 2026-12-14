import React from 'react'
import toast from 'react-hot-toast'
import { getApiErrorMessage } from 'src/lib/apiError'
import type { AuthUser } from 'src/features/auth/types'
import { useUpdateCurrentUser } from 'src/features/auth/api/updateCurrentUser'

type ScheduleDraft = Partial<Pick<AuthUser,
  'notificationsEnabled' | 'notificationIntervalMinutes' |
  'notificationAllowedStartHour' | 'notificationAllowedEndHour' | 'timeZone' |
  'notificationTranslationEnabled'
>>

export const NotificationScheduleSettings = ({ user }: { user: AuthUser }) => {
  const updateCurrentUserMutation = useUpdateCurrentUser()
  const [draft, setDraft] = React.useState<ScheduleDraft>({})
  const [intervalInput, setIntervalInput] = React.useState<string>()
  const {
    notificationsEnabled, notificationIntervalMinutes, timeZone,
    notificationAllowedStartHour, notificationAllowedEndHour,
    notificationTranslationEnabled,
  } = { ...user, ...draft }
  const intervalValue = intervalInput ?? String(notificationIntervalMinutes)
  const parsedInterval = Number(intervalValue)
  const canSave = !updateCurrentUserMutation.isPending && Object.keys(draft).length > 0 &&
    Number.isInteger(parsedInterval) && parsedInterval >= 15

  const handleNotificationSettingsSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canSave) return

    updateCurrentUserMutation.mutate(
      { expectedUserId: user.id, user: draft },
      {
        onSuccess: (updatedUser) => {
          setDraft({})
          setIntervalInput(undefined)
          if (draft.timeZone?.trim() && draft.timeZone.trim() !== 'UTC' && updatedUser.timeZone === 'UTC') {
            toast.error('Timezone was not recognized; UTC is being used. You can choose another timezone in settings.')
            return
          }
          toast.success('Notification settings updated')
        },
        onError: (error: unknown) => {
          toast.error(getApiErrorMessage(error, 'Failed to update notification settings'))
        },
      }
    )
  }

  return (
    <section className="glass-card p-6 sm:p-8 rounded-3xl space-y-5">
      <h3 className="text-2xl font-black italic uppercase tracking-tighter text-slate-900 dark:text-white">
        Notification Schedule
      </h3>

      <form onSubmit={handleNotificationSettingsSubmit} className="space-y-5">
        <fieldset disabled={updateCurrentUserMutation.isPending} className="min-w-0 space-y-5 disabled:opacity-60">
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-bold text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={notificationsEnabled}
                onChange={(event) => setDraft((draft) => ({ ...draft, notificationsEnabled: event.target.checked }))}
                className="h-4 w-4 rounded border-slate-300 text-primary-500 focus:ring-primary-500"
              />
              Scheduled reminders enabled
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-bold text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={notificationTranslationEnabled}
                onChange={(event) => setDraft((draft) => ({
                  ...draft, notificationTranslationEnabled: event.target.checked,
                }))}
                className="h-4 w-4 rounded border-slate-300 text-primary-500 focus:ring-primary-500"
              />
              Include translations in notifications
            </label>
          </div>

          <div className="space-y-2 sm:max-w-xs">
            <label htmlFor="notification-interval-minutes" className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 ml-1">
              Reminder interval (minutes)
            </label>
            <input
              id="notification-interval-minutes"
              type="number" min={15} step={1} required
              value={intervalValue}
              onChange={(event) => {
                const value = event.target.value
                setIntervalInput(value)
                if (value !== '') {
                  setDraft((draft) => ({ ...draft, notificationIntervalMinutes: Number(value) }))
                }
              }}
              className="w-full bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-all text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            <div className="space-y-2">
              <label htmlFor="allowed-start-hour" className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 ml-1">
                From
              </label>
              <select
                id="allowed-start-hour"
                value={notificationAllowedStartHour}
                onChange={(event) => setDraft((draft) => ({
                  ...draft, notificationAllowedStartHour: Number(event.target.value),
                }))}
                className="w-full bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-all text-slate-900 dark:text-white"
              >
                {Array.from({ length: 24 }, (_, hour) => (
                  <option key={hour} value={hour}>{String(hour).padStart(2, '0')}:00</option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label htmlFor="allowed-end-hour" className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 ml-1">
                To
              </label>
              <select
                id="allowed-end-hour"
                value={notificationAllowedEndHour}
                onChange={(event) => setDraft((draft) => ({
                  ...draft, notificationAllowedEndHour: Number(event.target.value),
                }))}
                className="w-full bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-all text-slate-900 dark:text-white"
              >
                {Array.from({ length: 24 }, (_, hour) => (
                  <option key={hour} value={hour}>{String(hour).padStart(2, '0')}:00</option>
                ))}
              </select>
            </div>

            <div className="col-span-2 space-y-2 lg:col-span-1">
              <label htmlFor="notification-time-zone" className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 ml-1">
                Timezone
              </label>
              <input
                id="notification-time-zone"
                type="text"
                value={timeZone}
                onChange={(event) => setDraft((draft) => ({ ...draft, timeZone: event.target.value }))}
                className="w-full bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-all text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => setDraft((draft) => ({
                  ...draft, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                }))}
                className="inline-flex min-h-11 items-center text-left text-xs font-bold text-primary-500 hover:underline"
              >
                Use browser timezone
              </button>
            </div>
          </div>
        </fieldset>

        <button
          type="submit"
          disabled={!canSave}
          className="h-11 px-6 rounded-2xl text-[10px] font-black uppercase tracking-[0.15em] bg-primary-500 text-white enabled:hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
        >
          {updateCurrentUserMutation.isPending ? 'Saving...' : 'Save Notifications'}
        </button>
      </form>
    </section>
  )
}
