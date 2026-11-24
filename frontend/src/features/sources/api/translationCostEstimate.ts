import { useQuery } from '@tanstack/react-query'
import type { TranslationProvider } from 'src/features/translation/api/translationProviderKeys'
import api from 'src/lib/axios'
import type { TranslationSelectionCard } from './translateSourceSelection'

type TranslationCost = {
  textOnlyUsd: number
  atOutputLimitUsd: number
  validForMs: number
  targetLanguage: string
  cards: TranslationSelectionCard[]
}

type EstimateResponse = {
  model: string
  route: string | null
  estimate: TranslationCost | null
}

type EstimateOptions = {
  sourceId: number
  viewerId: number
  provider: TranslationProvider | undefined
  targetLanguage: string | null | undefined
  cards: TranslationSelectionCard[]
  enabled: boolean
}

class TranslationRatesRefreshing extends Error {}

const RATE_REFRESH_RETRY_DELAYS = [500, 1500, 3250]

export const useTranslationCostEstimate = ({
  sourceId, viewerId, provider, targetLanguage, cards, enabled,
}: EstimateOptions) => {
  const language = targetLanguage?.trim().toLowerCase()
  const canEstimate = enabled && !!provider && !!language && cards.length > 0
  const query = useQuery({
    queryKey: ['translation-cost-estimate', viewerId, sourceId, provider, language, cards],
    queryFn: async ({ signal }) => {
      const startedAt = performance.now()
      const { status, data } = await api.get<EstimateResponse>(`/api/v1/sources/${sourceId}/translation_cost_estimate`, {
        params: { expectedUserId: viewerId, provider, termIds: cards.map(({ id }) => id) },
        signal,
        timeout: 8_000,
      })
      if (status === 202) throw new TranslationRatesRefreshing()
      if (!data.estimate) return data

      const validForMs = data.estimate.validForMs - Math.ceil(performance.now() - startedAt)
      return { ...data, estimate: validForMs > 0 ? { ...data.estimate, validForMs } : null }
    },
    enabled: canEstimate,
    retry: (attempt, error) => error instanceof TranslationRatesRefreshing && attempt < RATE_REFRESH_RETRY_DELAYS.length,
    retryDelay: (attempt) => RATE_REFRESH_RETRY_DELAYS[attempt],
    refetchOnMount: true,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    staleTime: (quote) => quote.state.data?.estimate?.validForMs ?? 0,
  })
  const estimate = query.data?.estimate
  const matchesSelection = estimate?.targetLanguage === language && estimate?.cards.length === cards.length &&
    estimate.cards.every((card, index) => card.id === cards[index].id && card.phrase === cards[index].phrase)

  return {
    model: query.data?.model,
    route: query.data?.route,
    pending: canEstimate && query.isFetching,
    estimate: canEstimate && query.isSuccess && !query.isStale && matchesSelection ? estimate : undefined,
  }
}

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumSignificantDigits: 3,
})

export const formatTranslationCost = ({ textOnlyUsd, atOutputLimitUsd }: TranslationCost) => {
  const text = usd.format(textOnlyUsd)
  const limit = usd.format(atOutputLimitUsd)
  return text === limit ? `${text} USD` : `${text}–${limit} USD`
}
