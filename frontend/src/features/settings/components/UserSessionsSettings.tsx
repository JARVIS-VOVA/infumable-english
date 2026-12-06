import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MonitorSmartphone } from 'lucide-react'
import { RequestState } from 'src/features/shared/components/RequestState'
import { Button } from 'src/features/shared/components/ui'
import { getApiErrorStatus } from 'src/lib/apiError'
import api from 'src/lib/axios'

type UserSession = {
  id: number
  browserName: string | null
  platformName: string | null
  signedInAt: string
  lastActiveAt: string
  current: boolean
}

const SESSIONS_PATH = '/api/v1/user_sessions'
const sessionDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const SessionTime = ({ date }: { date: string }) => {
  const time = new Date(date)
  return Number.isNaN(time.getTime()) ? 'Unknown' : <time dateTime={date}>{sessionDate.format(time)}</time>
}

export const UserSessionsSettings = ({ userId }: { userId: number }) => {
  const queryClient = useQueryClient()
  const queryKey = ['userSessions', userId]
  const sessions = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<{ data: UserSession[] }>(SESSIONS_PATH, { signal }).then(({ data }) => data.data),
    retry: false,
  })
  const revoke = useMutation({
    mutationFn: (id: number | 'others') => id === 'others'
      ? api.delete(`${SESSIONS_PATH}/others`, { data: { expectedUserId: userId } })
      : api.delete(`${SESSIONS_PATH}/${id}`),
    onSuccess: async (_, id) => {
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData<UserSession[]>(queryKey, (existing) => existing?.filter((session) => id === 'others' ? session.current : session.id !== id))
      await queryClient.invalidateQueries({ queryKey })
    },
    onError: (error) => {
      if ([401, 409].includes(getApiErrorStatus(error) ?? 0)) void queryClient.invalidateQueries({ queryKey: ['user'] })
    },
  })

  const activeSessions = sessions.data ?? []

  return (
    <section className="glass-card p-6 sm:p-8 rounded-3xl space-y-5" aria-labelledby="active-sessions-title">
      <h3 id="active-sessions-title" className="text-2xl font-black italic uppercase tracking-tighter text-slate-900 dark:text-white">
        Active sessions
      </h3>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Signing out other sessions keeps their push notifications active. Manage delivery in Notifications.
      </p>

      {sessions.isPending && <RequestState title="Loading your sessions…" />}
      {sessions.isError && <RequestState isError title="Could not load your sessions" action="Try again" onAction={() => { void sessions.refetch() }} isLoading={sessions.isFetching} />}
      {sessions.isSuccess && !activeSessions.length && <p className="text-sm text-slate-600 dark:text-slate-400">No active sessions found.</p>}
      {sessions.isSuccess && activeSessions.length > 0 && (
        <ul className="space-y-3">
          {activeSessions.map((session) => {
            const device = [session.browserName, session.platformName].filter(Boolean).join(' on ') || 'Unknown device'
            return (
              <li key={session.id} className="flex flex-wrap items-start gap-3 rounded-2xl border border-slate-200 dark:border-white/10 bg-white/50 dark:bg-white/[0.03] p-4">
                <div className="h-10 w-10 shrink-0 rounded-2xl bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-slate-300 grid place-items-center">
                  <MonitorSmartphone className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 basis-32 space-y-1 text-sm text-slate-600 dark:text-slate-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-bold text-slate-900 dark:text-white">{device}</h4>
                    {session.current && <span className="rounded-full bg-primary-500/10 px-2 py-1 text-xs font-semibold text-primary-700 dark:text-primary-300">This device</span>}
                  </div>
                  <p>Signed in <SessionTime date={session.signedInAt} /></p>
                  <p>Last active <SessionTime date={session.lastActiveAt} /></p>
                </div>
                {!session.current && (
                  <Button variant="secondary" size="sm" disabled={revoke.isPending} aria-label={`Sign out ${device}`} onClick={() => revoke.mutate(session.id)}>
                    {revoke.isPending && revoke.variables === session.id ? 'Signing out…' : 'Sign out'}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {sessions.isSuccess && activeSessions.some((session) => session.current) && (
        <Button variant="secondary" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate('others')}>
          {revoke.isPending && revoke.variables === 'others' ? 'Signing out…' : 'Sign out all other sessions'}
        </Button>
      )}
      {revoke.isError && <RequestState isError title="Could not sign out" action="Try again" onAction={() => {
        if (revoke.variables !== undefined) revoke.mutate(revoke.variables)
      }} />}
    </section>
  )
}
