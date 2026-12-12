import React from 'react'
import toast from 'react-hot-toast'
import { getApiErrorMessage } from 'src/lib/apiError'
import type { AuthUser } from 'src/features/auth/types'
import { useUpdateCurrentUser } from 'src/features/auth/api/updateCurrentUser'

export const ProfileSettings = ({ user }: { user: AuthUser }) => {
  const updateCurrentUserMutation = useUpdateCurrentUser()
  const [draftUsername, setDraftUsername] = React.useState<string | null>(null)
  const [isEditing, setIsEditing] = React.useState(false)
  const username = draftUsername ?? user.username

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const normalizedUsername = username.trim()

    if (!normalizedUsername) {
      toast.error('Username cannot be blank')
      return
    }

    if (!user || normalizedUsername === user.username) {
      return
    }

    updateCurrentUserMutation.mutate(
      { user: { username: normalizedUsername } },
      {
        onSuccess: () => {
          setDraftUsername(null)
          setIsEditing(false)
          toast.success('Username updated')
        },
        onError: (error: unknown) => {
          toast.error(getApiErrorMessage(error, 'Failed to update username'))
        },
      }
    )
  }

  return (
    <section className="glass-card p-6 sm:p-8 rounded-3xl space-y-5">
      <h3 className="text-2xl font-black italic uppercase tracking-tighter text-slate-900 dark:text-white">
        Profile
      </h3>

      {!isEditing ? (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">Username</p>
            <p className="mt-1 font-semibold text-slate-900 dark:text-white">{user.username}</p>
          </div>
          <button type="button" onClick={() => { setDraftUsername(user.username); setIsEditing(true) }}
            className="h-11 px-6 rounded-2xl text-[10px] font-black uppercase tracking-[0.15em] border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-white/5 transition-all">
            Edit
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="username" className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 ml-1">
              Username
            </label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(event) => setDraftUsername(event.target.value)}
              className="w-full bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-2xl px-5 py-4 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-all text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600"
              placeholder="username"
              autoComplete="nickname"
              maxLength={100}
            />
            <p className="text-xs text-slate-500 dark:text-slate-400">Must be unique across all users.</p>
          </div>
          <div className="flex gap-2">
            <button type="submit"
              disabled={updateCurrentUserMutation.isPending || !user || username.trim() === user.username}
              className="h-11 px-6 rounded-2xl text-[10px] font-black uppercase tracking-[0.15em] bg-primary-500 text-white enabled:hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed transition-all">
              {updateCurrentUserMutation.isPending ? 'Saving...' : 'Save Username'}
            </button>
            <button type="button" disabled={updateCurrentUserMutation.isPending}
              onClick={() => { setDraftUsername(null); setIsEditing(false) }}
              className="h-11 px-6 rounded-2xl text-[10px] font-black uppercase tracking-[0.15em] border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white disabled:opacity-50 transition-all">
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
