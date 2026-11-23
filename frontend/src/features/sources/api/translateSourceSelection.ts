import api from 'src/lib/axios'
import type { TranslationProvider } from 'src/features/translation/api/translationProviderKeys'
import type { SourceTerm } from '../types'

export const MAX_TRANSLATION_CARDS = 20
export const TRANSLATION_MODEL = 'openai/gpt-oss-20b'

export type TranslationSelectionCard = Pick<SourceTerm, 'id' | 'phrase'>

export type TranslationResult = {
  id: number
  outcome: 'applied' | 'skipped' | 'failed'
  card: SourceTerm | null
}

export const translateSourceSelection = (
  sourceId: number, expectedUserId: number, provider: TranslationProvider, cards: TranslationSelectionCard[],
) => api.post<{ results: TranslationResult[] }>(`/api/v1/sources/${sourceId}/translate`, {
  expectedUserId, provider, cards,
}).then(({ data }) => data.results)
