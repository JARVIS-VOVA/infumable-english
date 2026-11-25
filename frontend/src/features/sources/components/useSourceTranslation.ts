import { useEffect, useRef, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { AuthUser } from 'src/features/auth/types'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'
import { useTranslationProviderKeys, type TranslationProvider } from 'src/features/translation/api/translationProviderKeys'
import { getApiErrorMessage } from 'src/lib/apiError'
import { isOnline, useOnline } from 'src/lib/connection'
import type { PaginatedResponse } from 'src/types/pagination'
import { sourceKey } from '../api/getSource'
import {
  MAX_TRANSLATION_CARDS, translateSourceSelection, type TranslationResult, type TranslationSelectionCard,
} from '../api/translateSourceSelection'
import type { SourceTerm } from '../types'
import { publishTranslationUpdate } from './translationUpdates'

export const PROVIDER_NAMES = { groq: 'Groq', openrouter: 'OpenRouter' } as const
type TermsRead = { page?: PaginatedResponse<SourceTerm>; card?: SourceTerm | null }

const updateDictionary = (client: QueryClient, queryKey: readonly unknown[], results: TranslationResult[]) => {
  const cards = new Map(results.map(({ id, card }) => [id, card]))
  const updateCard = (term: SourceTerm) => {
    const card = cards.get(term.id)
    return card && (card.contentVersion ?? -1) > (term.contentVersion ?? -1) ? card : term
  }
  client.setQueriesData<TermsRead>({ queryKey }, (previous) => {
    if (previous?.card) return { card: updateCard(previous.card) }
    if (!previous?.page) return previous
    const data = previous.page.data.map(updateCard)
    return { ...previous, page: { ...previous.page, data } }
  })
}

export const useSourceTranslation = (sourceId: number, viewerId: number, canTranslate: boolean) => {
  const client = useQueryClient()
  const online = useOnline()
  const [selected, setSelected] = useState<TranslationSelectionCard[]>([])
  const [preferredProvider, setPreferredProvider] = useState<TranslationProvider>()
  const [pending, setPending] = useState(0)
  const [feedback, setFeedback] = useState<{ error: string } | { results: TranslationResult[] }>()
  const mounted = useRef(false)
  const latestRequest = useRef(0)
  const connections = useTranslationProviderKeys(viewerId, canTranslate && selected.length > 0)
  const providers = connections.data?.filter(({ connected }) => connected).map(({ provider }) => provider) ?? []
  const provider = preferredProvider && providers.includes(preferredProvider) ? preferredProvider : providers[0]

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const isSameViewer = () => client.getQueryData<AuthUser | null>(['user'])?.id === viewerId
  const isCurrentViewer = () => mounted.current && isSameViewer()

  const toggle = (card: TranslationSelectionCard) => {
    setSelected((previous) => {
      const match = previous.find(({ id }) => id === card.id)
      if (match?.phrase === card.phrase) return previous.filter(({ id }) => id !== card.id)
      if (match) return previous.map((selectedCard) => selectedCard.id === card.id ? card : selectedCard)
      return previous.length < MAX_TRANSLATION_CARDS ? [...previous, card] : previous
    })
  }

  const submit = async () => {
    if (!canTranslate || !selected.length || !provider || !isCurrentViewer() || !isOnline()) return

    // NOTE: Every click starts its own request. Older replies can refresh the dictionary but cannot replace newer feedback.
    const requestId = ++latestRequest.current
    setPending((count) => count + 1)
    setFeedback(undefined)
    try {
      const results = await translateSourceSelection(sourceId, viewerId, provider, selected)
      if (!isSameViewer()) return

      const cards = results.flatMap(({ id, outcome, card }) => outcome === 'applied' && card?.contentVersion !== undefined
        ? [{ id, contentVersion: card.contentVersion }] : [])
      if (cards.length) publishTranslationUpdate({ viewerId, sourceId, cards })
      if (!mounted.current) return

      const queryKey = [...sourceKey(sourceId, viewerId), 'terms']
      await client.cancelQueries({ queryKey })
      if (!isCurrentViewer()) return

      updateDictionary(client, queryKey, results)
      if (requestId === latestRequest.current) setFeedback({ results })
      void invalidateVocabulary(client)
    } catch (error) {
      if (!isCurrentViewer()) return

      if (requestId === latestRequest.current) {
        const fallback = isOnline()
          ? `Could not confirm the ${PROVIDER_NAMES[provider]} translation. Use Translate to try again.`
          : 'Connection lost before the translation could be confirmed.'
        setFeedback({ error: getApiErrorMessage(error, fallback) })
      }
      void invalidateVocabulary(client)
    } finally {
      if (mounted.current) setPending((count) => count - 1)
    }
  }

  return {
    online, pending, feedback, selected, provider, providers, connections, submit, toggle,
    setProvider: setPreferredProvider,
    clear: () => setSelected([]),
  }
}
