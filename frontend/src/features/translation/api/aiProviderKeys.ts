import { useQuery } from '@tanstack/react-query'
import api from 'src/lib/axios'

export const PROVIDER_NAMES = { groq: 'Groq', openrouter: 'OpenRouter', anthropic: 'Claude' } as const
export type TranslationProvider = keyof typeof PROVIDER_NAMES

const GPT_OSS_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'] as const
export const TRANSLATION_MODELS = {
  groq: GPT_OSS_MODELS,
  openrouter: GPT_OSS_MODELS,
  anthropic: ['claude-haiku-5-5'],
} as const

export type TranslationProviderConnection = {
  id: number
  name: string
  defaultModel: string
  provider: TranslationProvider
  connected: boolean
  connectionStatus?: 'verified' | 'rejected' | 'restricted' | 'unavailable' | null
  lastCheckedAt?: string | null
}

export const providerKeyLabel = (key: TranslationProviderConnection) => `${key.name} #${key.id}`

const path = '/api/v1/ai_provider_keys'

export const aiProviderKeysQuery = (userId: number) => ({
  queryKey: ['ai-provider-keys', userId],
  exact: true,
})

export const useAiProviderKeys = (userId: number, enabled = true) => useQuery({
  queryKey: aiProviderKeysQuery(userId).queryKey,
  queryFn: ({ signal }) => api.get<TranslationProviderConnection[]>(path, {
    params: { expectedUserId: userId }, signal,
  }).then((response) => response.data),
  enabled,
  retry: false,
})

type KeyDetails = { name: string; defaultModel: string; apiKey?: string }

export const saveAiProviderKey = (
  provider: TranslationProvider, expectedUserId: number, details: KeyDetails, signal: AbortSignal, id?: number,
) => {
  const request = id === undefined
    ? api.post<TranslationProviderConnection>(path, { expectedUserId, provider, ...details }, { signal })
    : api.put<TranslationProviderConnection>(`${path}/${id}`, { expectedUserId, ...details }, { signal })
  return request.then((response) => response.data)
}

export const deleteAiProviderKey = (id: number, expectedUserId: number, signal: AbortSignal) =>
  api.delete(`${path}/${id}`, { params: { expectedUserId }, signal })
