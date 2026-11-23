import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'

export type TranslationProvider = 'groq' | 'openrouter'

export type TranslationProviderConnection = {
  provider: TranslationProvider
  connected: boolean
}

const path = '/api/v1/translation_provider_keys'

export const translationProviderKeysQuery = (userId: number) => ({
  queryKey: ['translation-provider-keys', userId],
  exact: true,
})

export const useTranslationProviderKeys = (userId: number, enabled = true) => useQuery({
  queryKey: translationProviderKeysQuery(userId).queryKey,
  queryFn: ({ signal }) => api.get<TranslationProviderConnection[]>(path, {
    params: { expectedUserId: userId }, signal,
  }).then((response) => response.data),
  enabled,
  retry: false,
})

export const saveTranslationProviderKey = (provider: TranslationProvider, expectedUserId: number, apiKey: string, signal: AbortSignal) =>
  api.put<TranslationProviderConnection>(`${path}/${provider}`, { expectedUserId, apiKey }, { signal })
    .then((response) => response.data)

export const deleteTranslationProviderKey = (provider: TranslationProvider, expectedUserId: number, signal: AbortSignal) =>
  api.delete<TranslationProviderConnection>(`${path}/${provider}`, { params: { expectedUserId }, signal })
    .then((response) => response.data)
