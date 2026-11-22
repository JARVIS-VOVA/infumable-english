/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const readFixture = (name: string) => readFileSync(join(import.meta.dirname, name))
const epubFile = (bytes: Uint8Array, name: string) => new File([new Uint8Array(bytes)], name, { type: 'application/epub+zip' })

export const epubFixture = (name = 'reading-order.epub', damageSecondChapter = false) => {
  const bytes = readFixture('reading-order.epub')
  if (damageSecondChapter) {
    const start = bytes.indexOf('<h2>Second</h2>')
    if (start === -1) throw new Error('Expected the second chapter to be stored without compression')
    bytes[start + 4] = 'T'.charCodeAt(0)
  }
  return epubFile(bytes, name)
}

export const svgRowSpacingFixture = () => epubFile(readFixture('svg-row-spacing.epub'), 'svg-row-spacing.epub')

export const epubFrequencies = [
  { key: 'first', occurrences: 2 },
  { key: 'jon', occurrences: 1 },
  { key: 'café', occurrences: 2 },
  { key: "can't", occurrences: 1 },
  { key: 'work', occurrences: 1 },
  { key: 'king', occurrences: 2 },
  { key: 'stay', occurrences: 1 },
  { key: 'before', occurrences: 1 },
  { key: 'reading', occurrences: 1 },
  { key: 'sentence', occurrences: 1 },
  { key: 'next', occurrences: 1 },
  { key: 'line', occurrences: 3 },
  { key: 'after', occurrences: 1 },
  { key: 'token', occurrences: 1 },
  { key: 'boundary', occurrences: 1 },
  { key: 'second', occurrences: 2 },
  { key: 'works', occurrences: 1 },
  { key: 'ready', occurrences: 1 },
  { key: 'hyphenation', occurrences: 4 },
  { key: 'written', occurrences: 1 },
  { key: 'workshop', occurrences: 1 },
  { key: 'sameline', occurrences: 1 },
  { key: 'glyphrun', occurrences: 1 },
  { key: 'restored', occurrences: 1 },
  { key: 'restyled', occurrences: 1 },
  { key: 'relative', occurrences: 1 },
  { key: 'row', occurrences: 2 },
  { key: 'following', occurrences: 1 },
  { key: 'discretionary', occurrences: 1 },
]

export const epubCounts = { wordCount: 29, occurrences: 39 }
