import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { Languages, Loader2 } from 'lucide-react'
import { useUser } from 'src/features/auth/api/getUser'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'
import { translateSourceSelection } from 'src/features/sources/api/translateSourceSelection'
import { publishTranslationUpdate } from 'src/features/sources/components/translationUpdates'
import { termQueryKey } from 'src/features/terms/api/getTerms'
import { IconButton } from 'src/features/shared/components/ui'
import { PROVIDER_NAMES, useAiProviderKeys } from 'src/features/translation/api/aiProviderKeys'
import { getApiErrorMessage } from 'src/lib/apiError'
import { useOnline } from 'src/lib/connection'
import type { PaginatedResponse } from 'src/types/pagination'
import type { Term } from '../types'

const updateCaches = (
  client: ReturnType<typeof useQueryClient>,
  results: Awaited<ReturnType<typeof translateSourceSelection>>,
  termId: number,
) => {
  const cards = new Map(results.flatMap(({ id, card }) => card ? [[id, card] as const] : []))
  client.setQueriesData<PaginatedResponse<Term>>({ queryKey: ['terms'] }, (previous) => {
    if (!previous || !Array.isArray(previous.data)) return previous
    return { ...previous, data: previous.data.map((term) => cards.get(term.id) ?? term) }
  })
  client.setQueryData<Term | null>(termQueryKey(termId), (previous) => (
    previous ? cards.get(previous.id) ?? previous : previous
  ))
}

export const TranslateTermButton = ({ term }: { term: Term }) => {
  const client = useQueryClient()
  const online = useOnline()
  const { data: user } = useUser()
  const connections = useAiProviderKeys(user?.id ?? 0, Boolean(user?.id))
  const keys = Array.isArray(connections.data) ? connections.data.filter(({ connected }) => connected) : []
  const key = keys[0]
  const model = key?.defaultModel
  const [pending, setPending] = useState(false)
  const sourceId = term.sourceId

  const ready = Boolean(online && key && model && user?.translationLanguage && term.phrase && sourceId)
  const title = !online ? 'Reconnect to translate.'
    : !key ? 'Connect or verify a translation key in Settings.'
      : !user?.translationLanguage ? 'Choose a translation language in Settings.'
        : 'Translate'

  const translate = async () => {
    if (!ready || !user || !key || !model || !sourceId) return

    setPending(true)
    try {
      const results = await translateSourceSelection(sourceId, user.id, key.id, model, [
        { id: term.id, phrase: term.phrase },
      ])
      const cardIds = results.flatMap(({ id, outcome }) => outcome === 'applied' ? [id] : [])
      if (cardIds.length) publishTranslationUpdate({ viewerId: user.id, sourceId, cardIds })
      updateCaches(client, results, term.id)
      void invalidateVocabulary(client)
    } catch (error) {
      const fallback = online
        ? `Could not confirm the ${PROVIDER_NAMES[key.provider]} translation. Use Translate to try again.`
        : 'Connection lost before the translation could be confirmed.'
      toast.error(getApiErrorMessage(error, fallback))
      void invalidateVocabulary(client)
    } finally {
      setPending(false)
    }
  }

  if (!term.phrase) return null

  return (
    <IconButton
      variant="glass"
      title={title}
      aria-label={`Translate ${term.phrase}`}
      disabled={!ready || pending}
      onClick={() => { void translate() }}
    >
      {pending
        ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
        : <Languages className="h-5 w-5" aria-hidden />}
    </IconButton>
  )
}
