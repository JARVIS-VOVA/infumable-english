import { decodeHTML } from 'entities/decode'
import type { ImportFrequency } from './api/textImports'
import { readEpubText } from './epubText'

type Format = 'txt' | 'srt' | 'vtt' | 'epub'

export type ImportFileResult =
  | { name: string; error: string }
  | { name: string; wordCount: number; occurrences: number }

const vttHeader = /^WEBVTT(?:[ \t].*)?$/
const vttMetadata = /^(?:NOTE(?:[ \t].*)?|(?:STYLE|REGION)[ \t]*)$/
const srtTimestamp = /\d{2,}:[0-5]\d:[0-5]\d[,.]\d{3}/
const vttTimestamp = /(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}/
const cueTiming = (timestamp: RegExp) => new RegExp(`^(${timestamp.source})[ \\t]+-->[ \\t]+(${timestamp.source})(?:[ \\t].*)?$`)
const srtTiming = cueTiming(srtTimestamp)
const vttTiming = cueTiming(vttTimestamp)
const srtStart = new RegExp(`^${srtTimestamp.source}[ \\t]+-->`)
const srtIdentifier = /^\s*\d+\s*$/
const vttTagClasses = /(?:\.[^.\s&<>]+)*/
const srtMarkup = /<\/?(?:b|font|i|rt|ruby|s|span|strike|sub|sup|u)(?:[ \t]+[\w:-]+[ \t]*=[ \t]*(?:"[^"<>\n]*"|'[^'<>\n]*'|[^\s"'=<>]+))*[ \t]*\/?>/gi
const vttMarkup = new RegExp([
  `<(?:[bciu]|rt|ruby)${vttTagClasses.source}>`,
  `<(?:lang|v)${vttTagClasses.source}[ \\t]+[^>\\n]+>`,
  '</(?:[bciu]|lang|rt|ruby|v)>',
  `<${vttTimestamp.source}>`,
].join('|'), 'gi')
const rubyAnnotation = /<rt(?:[.\s][^>]*)?>.*?(?:<\/rt>|(?=<\/ruby>))/gis
const soundLabels = /\(\s*(?:applause|chuckles|coughs|footsteps|gasps|giggles|laugh(?:ing|s|ter)|music|sighs|sneezes|door\s+(?:closes|creaks|opens|slams)|(?:doorbell|phone)\s+(?:ringing|rings)|footsteps\s+(?:approaching|receding)|crowd\s+(?:cheering|cheers)|(?:dramatic|soft)\s+music|music\s+(?:playing|starts|stops))\s*\)/gi
const encodingError = 'Use a UTF-8 file or a UTF-16 file with a byte order mark.'
const cueError = 'Could not read the subtitle cues. Check the timestamps and formatting.'
const words = /\p{L}[\p{L}\p{M}]*(?:'\p{L}[\p{L}\p{M}]*)*/gu

const cleanDialogue = (text: string, markup: RegExp) => {
  const dialogue = text.replace(rubyAnnotation, '').replace(markup, '').replace(/\{\\[^}]*\}/g, '').replace(/<br[ \t]*\/?>/gi, '\n')
  return decodeHTML(dialogue).replace(/\[[^\]]*\]/g, ' ').replace(soundLabels, ' ')
}

const extractSrt = (text: string) => text.split(/\n(?:[ \t]*\n)+/).map((block) => {
  const [first, ...lines] = block.split('\n')
  const timing = srtIdentifier.test(first) ? lines.shift() : first
  if (!timing || !srtTiming.test(timing.trim())) throw new Error(cueError)
  return cleanDialogue(lines.join('\n'), srtMarkup)
}).join(' ')

const timestampMilliseconds = (timestamp: string) => {
  const [offset, millis] = timestamp.split('.')
  const seconds = offset.split(':').reduce((elapsed, part) => elapsed * 60n + BigInt(part), 0n)
  return seconds * 1000n + BigInt(millis)
}

const vttBlocks = (text: string) => {
  const [header, ...blocks] = text.split(/\n{2,}/)
  if (vttHeader.test(header.split('\n', 1)[0]) && !header.includes('-->')) return blocks
}

const vttCue = (block: string) => {
  const [first, ...lines] = block.split('\n')
  const timing = (first.includes('-->') ? first : lines.shift())?.trim() ?? ''
  return { first, timing, lines }
}

const extractVtt = (text: string) => {
  const blocks = vttBlocks(text)
  if (!blocks) throw new Error(cueError)

  return blocks.map((block) => {
    const { first, timing, lines } = vttCue(block)
    if (vttMetadata.test(first) && !block.includes('-->')) return ''
    const match = vttTiming.exec(timing)
    if (!match || timestampMilliseconds(match[2]) <= timestampMilliseconds(match[1]) ||
        timing.indexOf('-->') !== timing.lastIndexOf('-->') || lines.some((line) => line.includes('-->'))) {
      throw new Error(cueError)
    }

    return cleanDialogue(lines.join('\n'), vttMarkup)
  }).join(' ')
}

const countInput = (name: string, content: string, format: Format, totals: Map<string, number>): ImportFileResult => {
  if (content.includes('\0')) return { name, error: encodingError }
  let text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (format === 'txt') {
    const [first, second] = text.split('\n', 2)
    if (vttHeader.test(first) && vttBlocks(text)?.some((block) => vttTiming.test(vttCue(block).timing))) format = 'vtt'
    else if (srtStart.test((srtIdentifier.test(first) ? second : first)?.trim() ?? '')) format = 'srt'
  }

  try {
    if (format === 'vtt') text = extractVtt(text)
    if (format === 'srt') text = extractSrt(text)
  } catch {
    return { name, error: cueError }
  }

  // NOTE: Lowercase each letter independently to preserve Ruby's context-free Greek sigma keys.
  const normalized = text.replace(/\p{Emoji}/gu, ' ').replace(/[\p{Variation_Selector}\p{Me}]/gu, '')
    .normalize('NFC').replace(/\p{L}/gu, (letter) => letter.toLowerCase())
    .replace(/[’‘ʼ]/g, "'").normalize('NFC')
  const seen = new Set<string>()
  let occurrences = 0
  for (const [key] of normalized.matchAll(words)) {
    totals.set(key, (totals.get(key) ?? 0) + 1)
    seen.add(key)
    occurrences++
  }

  return occurrences ? { name, wordCount: seen.size, occurrences } : { name, error: 'No words were found.' }
}

const countFile = async (file: File, totals: Map<string, number>): Promise<ImportFileResult> => {
  const extension = file.name.split('.').at(-1)?.toLowerCase()
  const name = file.name
  if (!name.includes('.') || (extension !== 'txt' && extension !== 'srt' && extension !== 'vtt' && extension !== 'epub')) {
    return { name, error: 'Choose a TXT, SRT, VTT, or EPUB file.' }
  }

  if (extension === 'epub') {
    try {
      return countInput(name, await readEpubText(file), extension, totals)
    } catch {
      return { name, error: 'Could not read the EPUB. Check that it is a valid, unprotected book.' }
    }
  }

  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    return { name, error: 'Could not read this file.' }
  }

  let content: string
  try {
    let encoding = 'utf-8'
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le'
    if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be'
    content = new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    return { name, error: encodingError }
  }

  return countInput(name, content, extension, totals)
}

export const prepareTextImport = async (text: string, files: File[], onInput?: (result: ImportFileResult) => void) => {
  const totals = new Map<string, number>()
  const results: ImportFileResult[] = []
  const report = (result: ImportFileResult) => {
    results.push(result)
    onInput?.(result)
  }
  if (text.trim()) report(countInput('Pasted text', text, 'txt', totals))
  for (const file of files) report(await countFile(file, totals))

  const frequencies: ImportFrequency[] = Array.from(totals, ([key, occurrences]) => ({ key, occurrences }))
  return { frequencies, files: results }
}
