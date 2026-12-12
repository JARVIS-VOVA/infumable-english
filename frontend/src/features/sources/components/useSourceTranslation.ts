import { useEffect, useRef, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { AuthUser } from 'src/features/auth/types'
import { invalidateVocabulary } from 'src/features/terms/api/invalidateVocabulary'
import { PROVIDER_NAMES, useAiProviderKeys } from 'src/features/translation/api/aiProviderKeys'
import { getApiErrorMessage } from 'src/lib/apiError'
import { isOnline, useOnline } from 'src/lib/connection'
import type { PaginatedResponse } from 'src/types/pagination'
import type { SourceTerm } from '../types'
import { sourceKey } from '../api/getSource'
import {
  MAX_TRANSLATION_CARDS, translateSourceSelection, type TranslationResult, type TranslationSelectionCard,
} from '../api/translateSourceSelection'
import { publishTranslationUpdate } from './translationUpdates'

type TermsRead = { page?: PaginatedResponse<SourceTerm>; card?: SourceTerm | null }

const updateDictionary = (client: QueryClient, queryKey: readonly unknown[], results: TranslationResult[]) => {
  const cards = new Map(results.map(({ id, card }) => [id, card]))
  const updateCard = (term: SourceTerm) => cards.get(term.id) ?? term
  client.setQueriesData<TermsRead>({ queryKey }, (previous) => {
    if (previous?.card) return { card: updateCard(previous.card) }
    if (!previous?.page) return previous
    return { ...previous, page: { ...previous.page, data: previous.page.data.map(updateCard) } }
  })
}

export const useSourceTranslation = (sourceId: number, viewerId: number, canTranslate: boolean) => {
  const client = useQueryClient()
  const online = useOnline()
  const [selected, setSelected] = useState<TranslationSelectionCard[]>([])
  const [selectedKeyId, setSelectedKeyId] = useState<number>()
  const [modelOverride, setModelOverride] = useState<string>()
  const [pending, setPending] = useState(0)
  const [feedback, setFeedback] = useState<{ error: string } | { results: TranslationResult[] }>()
  const mounted = useRef(false)
  const latestRequest = useRef(0)
  const connections = useAiProviderKeys(viewerId, canTranslate)
  const keys = connections.data?.filter(({ connected }) => connected) ?? []
  const key = keys.find(({ id }) => id === selectedKeyId) ?? keys[0]
  const model = key && (modelOverride ?? key.defaultModel)
  const chooseKey = (id?: number) => {
    setSelectedKeyId(id)
    setModelOverride(undefined)
  }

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

  const submit = async (cards = selected) => {
    if (!canTranslate || !cards.length || !key || !model || !isCurrentViewer() || !isOnline()) return

    // NOTE: Every click starts its own request. Older replies can refresh the dictionary but cannot replace newer feedback.
    const requestId = ++latestRequest.current
    setPending((count) => count + 1)
    setFeedback(undefined)
    try {
      const results = await translateSourceSelection(sourceId, viewerId, key.id, model, cards)
      if (!isSameViewer()) return

      const cardIds = results.flatMap(({ id, outcome }) => outcome === 'applied' ? [id] : [])
      if (cardIds.length) publishTranslationUpdate({ viewerId, sourceId, cardIds })
      if (!mounted.current) return

      const queryKey = [...sourceKey(sourceId, viewerId), 'terms']
      await client.cancelQueries({ queryKey })
      if (!isCurrentViewer()) return

      if (requestId === latestRequest.current) {
        updateDictionary(client, queryKey, results)
        setFeedback({ results })
      }
      void invalidateVocabulary(client)
    } catch (error) {
      if (!isCurrentViewer()) return

      if (requestId === latestRequest.current) {
        const fallback = isOnline()
          ? `Could not confirm the ${PROVIDER_NAMES[key.provider]} translation. Use Translate to try again.`
          : 'Connection lost before the translation could be confirmed.'
        setFeedback({ error: getApiErrorMessage(error, fallback) })
      }
      void invalidateVocabulary(client)
    } finally {
      if (mounted.current) setPending((count) => count - 1)
    }
  }

  return {
    online, pending, feedback, selected, key, keys, model, connections, submit, toggle,
    chooseKey, setModel: setModelOverride,
    clear: () => setSelected([]),
  }
}
