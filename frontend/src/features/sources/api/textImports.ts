import api from 'src/lib/axios'

export type ImportFrequency = { key: string; occurrences: number }

type TextImportInput = { sourceId: number; frequencies: ImportFrequency[] }

export const saveTextImport = (data: TextImportInput) => api.post('/api/v1/text_imports', data)
