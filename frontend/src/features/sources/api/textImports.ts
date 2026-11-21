import api from 'src/lib/axios'
import type { Source } from '../types'

export type ImportFrequency = { key: string; occurrences: number }

type TextImportInput = { frequencies: ImportFrequency[] }
  & ({ sourceId: number } | { source: { title: string; isPublic: boolean } })

export type ImportWord = {
  key: string;
  phrase: string;
  existing: boolean;
  addedOccurrences: number;
  totalOccurrences: number;
}

export type TextImportPreview = {
  id: string;
  words: ImportWord[];
}

const endpoint = '/api/v1/text_imports'

export const previewTextImport = async (data: TextImportInput) => {
  const response = await api.post<TextImportPreview>(endpoint, data)
  return response.data
}

export const confirmTextImport = async (id: string, selectedKeys: string[]) => {
  const response = await api.post<Source>(`${endpoint}/${id}/confirm`, { selectedKeys })
  return response.data
}

export const cancelTextImport = (id: string) => api.delete(`${endpoint}/${id}`)
