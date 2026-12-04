import { useState } from 'react'
import toast from 'react-hot-toast'
import type { AuthUser } from 'src/features/auth/types'
import { useUpdateCurrentUser } from 'src/features/auth/api/updateCurrentUser'
import { Button, Input } from 'src/features/shared/components/ui'
import { getApiErrorMessage } from 'src/lib/apiError'

const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-[0-9]{3})?$/

export function TranslationLanguageSettings({ user }: { user: AuthUser }) {
  const [draft, setDraft] = useState<string | null>(null)
  const mutation = useUpdateCurrentUser()
  const saved = user.translationLanguage ?? ''
  const value = draft ?? saved
  const language = value.trim().toLowerCase()
  const valid = !language || LANGUAGE_CODE.test(language)

  return (
    <section className="glass-card p-6 sm:p-8 rounded-3xl space-y-5">
      <h3 className="text-2xl font-black italic uppercase tracking-tighter">Translation</h3>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault()
        if (!valid || language === saved || mutation.isPending) return
        mutation.mutate({ expectedUserId: user.id, user: { translationLanguage: language || null } }, {
          onSuccess: () => { setDraft(null); toast.success('Translation language saved') },
          onError: (error) => toast.error(getApiErrorMessage(error, 'Failed to save translation language')),
        })
      }}>
        <Input
          label="Translation language"
          helperText="Language to translate into across all sources, such as uk, pl, or pt-BR."
          value={value}
          onChange={(event) => setDraft(event.target.value)}
          autoCapitalize="none"
          spellCheck={false}
          disabled={mutation.isPending}
          fullWidth
        />
        <Button type="submit" disabled={!valid || language === saved || mutation.isPending}>
          {mutation.isPending ? 'Saving…' : 'Save Translation Language'}
        </Button>
      </form>
    </section>
  )
}
