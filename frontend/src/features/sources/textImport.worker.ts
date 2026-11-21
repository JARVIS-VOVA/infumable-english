import { prepareTextImport, type ImportFileResult } from './textImport'
import type { ImportFrequency } from './api/textImports'

export type TextImportWorkerRequest = { text: string; files: File[] }

export type TextImportWorkerResponse =
  | { type: 'input'; result: ImportFileResult }
  | { type: 'complete'; frequencies: ImportFrequency[] }
  | { type: 'failed' }

const report = (message: TextImportWorkerResponse) => self.postMessage(message)

self.onmessage = async ({ data }: MessageEvent<TextImportWorkerRequest>) => {
  try {
    const { frequencies } = await prepareTextImport(data.text, data.files, (result) => report({ type: 'input', result }))
    report({ type: 'complete', frequencies })
  } catch {
    report({ type: 'failed' })
  }
}
