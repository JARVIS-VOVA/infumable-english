import { useState } from 'react'
import toast from 'react-hot-toast'
import type { AuthUser } from 'src/features/auth/types'
import { useUpdateCurrentUser } from 'src/features/auth/api/updateCurrentUser'
import { Button } from 'src/features/shared/components/ui'
import { getApiErrorMessage } from 'src/lib/apiError'

export function LearningSettings({ user }: { user: AuthUser }) {
  const [draft, setDraft] = useState<string | null>(null)
  const mutation = useUpdateCurrentUser()
  const threshold = user.learningThreshold ?? 3
  const value = draft ?? String(threshold)
  const count = Number(value)
  const valid = Number.isInteger(count) && count >= 3 && count <= 2_147_483_647

  return (
    <section className="glass-card p-6 sm:p-8 rounded-3xl space-y-5">
      <h3 className="text-2xl font-black italic uppercase tracking-tighter">Learning</h3>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault()
        if (!valid || count === threshold || mutation.isPending) return
        mutation.mutate({ expectedUserId: user.id, user: { learningThreshold: count } }, {
          onSuccess: () => { setDraft(null); toast.success('Learning settings saved') },
          onError: (error) => toast.error(getApiErrorMessage(error, 'Failed to save learning settings')),
        })
      }}>
        <div className="space-y-2">
          <label className="block text-sm font-semibold" htmlFor="learning-threshold">Remembered answers needed to learn a word</label>
          <input
            id="learning-threshold"
            type="number"
            min={3}
            max={2_147_483_647}
            required
            value={value}
            onChange={(event) => setDraft(event.target.value)}
            className="w-full rounded-2xl border border-slate-200 bg-slate-100 px-4 py-3 dark:border-white/10 dark:bg-white/5"
          />
        </div>
        <Button type="submit" disabled={!valid || count === threshold || mutation.isPending}>
          {mutation.isPending ? 'Saving…' : 'Save Learning Settings'}
        </Button>
      </form>
    </section>
  )
}
