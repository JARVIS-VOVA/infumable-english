import api from 'src/lib/axios'
import type { Source } from '../types'

export type ImportFrequency = { key: string; occurrences: number }

type TextImportInput = { frequencies: ImportFrequency[] }
  & ({ sourceId: number } | { source: { title: string } })

export const saveTextImport = async (data: TextImportInput) => {
  const response = await api.post<Source>('/api/v1/text_imports', data)
  return response.data
}
