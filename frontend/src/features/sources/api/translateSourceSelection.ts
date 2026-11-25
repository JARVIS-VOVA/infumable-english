import { AxiosHeaders, isAxiosError } from 'axios'
import { isTermRead } from 'src/features/terms/api/getTerms'
import api from 'src/lib/axios'
import { ApiMessageError, getApiErrorMessage, getApiErrorStatus, isApiAccessError } from 'src/lib/apiError'
import { isOnline } from 'src/lib/connection'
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

const isTranslationCard = (card: unknown, id: number, sourceId: number): card is SourceTerm =>
  isTermRead(card) && card.id === id && card.sourceId === sourceId &&
  (card.phrase === null || typeof card.phrase === 'string') &&
  (card.meaning === null || typeof card.meaning === 'string') &&
  Number.isSafeInteger(card.contentVersion) && card.contentVersion >= 0 &&
  [card.automaticTranslation, card.learnt].every((value) => value === undefined || typeof value === 'boolean') &&
  [card.priority, card.learningScore, card.learningThreshold].every((value) => value === undefined || Number.isSafeInteger(value)) &&
  (card.observedFrequency == null || Number.isSafeInteger(card.observedFrequency)) &&
  (card.nextReviewAt == null || typeof card.nextReviewAt === 'string') &&
  (card.learningSnapshot === undefined || typeof card.learningSnapshot === 'string')

const isTranslationResult = (value: unknown, sourceId: number, selectedPhrases: ReadonlyMap<number, string>): value is TranslationResult => {
  if (!value || typeof value !== 'object') return false
  const { id, outcome, card } = value as Partial<TranslationResult>
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) return false
  const selectedPhrase = selectedPhrases.get(id)
  if (selectedPhrase === undefined) return false
  if (outcome !== 'applied' && outcome !== 'skipped' && outcome !== 'failed') return false
  if (card === null) return outcome === 'skipped'
  if (!isTranslationCard(card, id, sourceId)) return false

  // NOTE: A skipped card may have been renamed while the request was in progress.
  return outcome === 'skipped' || (card.phrase === selectedPhrase &&
    (outcome === 'failed' || !!(selectedPhrase.trim() && card.meaning?.trim())))
}

export const translateSourceSelection = async (
  sourceId: number, expectedUserId: number, provider: TranslationProvider, cards: TranslationSelectionCard[],
): Promise<TranslationResult[]> => {
  try {
    const { data } = await api.post<{ results: unknown }>(`/api/v1/sources/${sourceId}/translate`, {
      expectedUserId, provider, cards,
    })
    const remainingPhrases = new Map(cards.map(({ id, phrase }) => [id, phrase]))
    const results = data?.results
    if (Array.isArray(results) && (results.length === 0 || results.length === remainingPhrases.size) &&
        results.every((value): value is TranslationResult =>
          isTranslationResult(value, sourceId, remainingPhrases) && remainingPhrases.delete(value.id),
        )) return results
  } catch (error) {
    const message = getApiErrorMessage(error, '')
    if (isAxiosError(error)) {
      const headers = error.response?.headers
      const kind = headers instanceof AxiosHeaders ? headers.get('Translation-Error') : undefined
      if (message && (kind === 'provider' || kind === 'request')) throw error
    } else if (message && getApiErrorStatus(error) !== undefined) {
      throw error
    }

    if (isApiAccessError(error)) throw new ApiMessageError('Could not access this source to translate. Reload the source and try again.', { cause: error })
  }
  throw new ApiMessageError(isOnline()
    ? 'Could not confirm the translation with the app server. Use Translate to try again.'
    : 'Connection lost before the translation could be confirmed.')
}
