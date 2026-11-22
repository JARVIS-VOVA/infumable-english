import { describe, expect, it, vi } from 'vitest'
import { readEpubText } from './epubText'
import { epubCounts, epubFixture, epubFrequencies, svgRowSpacingFixture } from './testFixtures/epubFixture'
import { prepareTextImport } from './textImport'

const countsFrom = async (text: string, files: File[] = []) => {
  const result = await prepareTextImport(text, files)
  return Object.fromEntries(result.frequencies.map(({ key, occurrences }) => [key, occurrences]))
}

describe('local text import', () => {
  it('reads EPUB chapters and inline SVG text in order while excluding navigation, markup and non-reading resources', async () => {
    const file = epubFixture('Book.EPUB')
    const fetch = vi.spyOn(globalThis, 'fetch')
    try {
      expect((await readEpubText(file)).trim().split(/\s+/)).toEqual([
        'First', 'Jon', 'Café', 'can’t', 'Work', 'KING', 'Stay', 'Before', 'Reading', 'sentence', 'Next', 'line', 'After',
        'Token', 'Boundary', 'Second', 'King', 'Café', 'works', 'ready', 'Hyphenation', 'hyphenation', 'hyphenation', 'Written',
        'First', 'line', 'Second', 'line', 'Workshop', 'Sameline', 'Glyphrun', 'Restored', 'Restyled',
        'Relative', 'row', 'Following', 'row', 'hyphenation', 'discretionary',
      ])
      expect(await prepareTextImport('', [file])).toEqual({
        frequencies: epubFrequencies,
        files: [{ name: file.name, ...epubCounts }],
      })
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      fetch.mockRestore()
    }
  })

  it('separates SVG rows positioned with absolute y and relative dy, and preserves same-row words', async () => {
    const counts = await countsFrom('', [epubFixture()])

    expect(counts).toMatchObject({ first: 2, line: 3, second: 2, relative: 1, row: 2, following: 1, workshop: 1, sameline: 1, glyphrun: 1 })
    expect(counts).not.toHaveProperty('linesecond')
    expect(counts).not.toHaveProperty('rowfollowing')
  })

  it('joins words at a discretionary hyphen across SVG rows and preserves the SVG boundary with XHTML', async () => {
    const counts = await countsFrom('', [epubFixture()])

    expect(counts).toMatchObject({ hyphenation: 4, discretionary: 1, token: 1, boundary: 1 })
    expect(Object.keys(counts).filter((key) => /^(hyphen|ation|discre|tionary|tokenboundary)$/.test(key))).toEqual([])
  })

  it('separates indented SVG rows and rows following implicit starting coordinates', async () => {
    const counts = await countsFrom('', [svgRowSpacingFixture()])

    expect(counts).toMatchObject({
      first: 1, line: 2, second: 1, relative: 1, row: 2, next: 1,
      default: 1, start: 2, following: 1, implicit: 1, baseline: 2, another: 1,
    })
    expect(Object.keys(counts).filter((key) => /^(linesecond|rownext|startfollowing|baselineanother)$/.test(key))).toEqual([])
  })

  it('preserves nonbreaking and XML-preserved spaces after SVG soft hyphens', async () => {
    const counts = await countsFrom('', [svgRowSpacingFixture()])

    expect(counts).toMatchObject({ free: 1, range: 1, narrow: 1, space: 1, table: 1, cloth: 1, fingerprint: 1 })
    expect(Object.keys(counts).filter((key) => /^(freerange|narrowspace|tablecloth|finger|print)$/.test(key))).toEqual([])
  })

  it('handles SVG discretionary hyphens independently of text and CDATA fragmentation', async () => {
    const counts = await countsFrom('', [svgRowSpacingFixture()])

    expect(counts).toMatchObject({
      discretionary: 3, international: 1, coordination: 2, customizable: 1, bookshelf: 1,
      hand: 1, made: 1, over: 1, hear: 1, pair: 1, bond: 1, sun: 2, burst: 2, moon: 1, light: 1,
    })
    expect(Object.keys(counts).filter((key) => /^(discre|tionary|inter|national|custom|izable|handmade|overhear|pairbond|sunburst|moonlight|book|shelf)$/.test(key))).toEqual([])
  })

  it('removes default SVG line breaks while keeping authored horizontal space across them', async () => {
    const counts = await countsFrom('', [svgRowSpacingFixture()])

    expect(counts).toMatchObject({
      discretionary: 3, coordination: 2, sun: 2, burst: 2, brush: 1, wood: 1,
      sea: 1, shore: 1, gold: 1, fish: 1,
    })
    expect(Object.keys(counts).filter((key) => /^(discre|tionary|coor|dination|sunburst|brushwood|seashore|goldfish)$/.test(key))).toEqual([])
  })

  it('excludes hidden SVG text and honors direct visibility overrides of inherited visibility', async () => {
    const counts = await countsFrom('', [epubFixture()])

    expect(counts).toMatchObject({ restored: 1, restyled: 1 })
    expect(Object.keys(counts).filter((key) => /hiddenattribute|undisplayedstyle|invisibleopacity|inherited|maskedafter/.test(key))).toEqual([])
  })

  it('removes discretionary hyphens in EPUB while preserving TXT and pasted text tokenization', async () => {
    const text = 'hyphen\u00adation'
    const counts = await countsFrom(text, [epubFixture(), new File([text], 'sample.txt')])

    expect(counts).toMatchObject({ hyphenation: 4, hyphen: 2, ation: 2 })
  })

  it('adds every valid EPUB copy and discards all chapters from a damaged EPUB in a mixed batch', async () => {
    const damaged = epubFixture('damaged.epub', true)
    const file = epubFixture()
    const subtitle = new File(['WEBVTT\n\n00:01.000 --> 00:05.000\nJon'], 'episode.vtt')
    const result = await prepareTextImport('King', [file, damaged, subtitle, epubFixture('copy.epub')])

    expect(Object.fromEntries(result.frequencies.map(({ key, occurrences }) => [key, occurrences]))).toEqual(
      Object.fromEntries(epubFrequencies.map(({ key, occurrences }) => [key, occurrences * 2 + Number(['king', 'jon'].includes(key))])),
    )
    expect(result.files).toEqual([
      { name: 'Pasted text', wordCount: 1, occurrences: 1 },
      { name: file.name, ...epubCounts },
      { name: damaged.name, error: 'Could not read the EPUB. Check that it is a valid, unprotected book.' },
      { name: subtitle.name, wordCount: 1, occurrences: 1 },
      { name: 'copy.epub', ...epubCounts },
    ])
  })

  it('adds every copy in the same batch, including pasted text, and keeps distinct word forms', async () => {
    const dialogue = 'King KING Jon’s Jon\'s Jon‘s Jonʼs Work WORKS Worked. Cafe\u0301 café ΟΣ'
    const files = [new File([dialogue], 'first.TXT'), new File([dialogue], 'second.txt')]
    const result = await prepareTextImport(dialogue, files)
    expect(Object.fromEntries(result.frequencies.map(({ key, occurrences }) => [key, occurrences]))).toEqual({
      king: 6, "jon's": 12, work: 3, works: 3, worked: 3, café: 6, οσ: 3,
    })
    expect(result.files).toEqual(['Pasted text', 'first.TXT', 'second.txt'].map((name) => ({
      name, wordCount: 7, occurrences: 12,
    })))
  })

  it('accepts UTF-8 and both UTF-16 byte orders with a BOM and reports damaged bytes per file', async () => {
    const text = 'King KING'
    const codes = Array.from(text, (letter) => letter.charCodeAt(0))
    const utf8 = new File([new Uint8Array([0xef, 0xbb, 0xbf]), text], 'utf8.txt')
    const le = new File([new Uint8Array([0xff, 0xfe, ...codes.flatMap((code) => [code, 0])])], 'le.txt')
    const be = new File([new Uint8Array([0xfe, 0xff, ...codes.flatMap((code) => [0, code])])], 'be.txt')
    const invalid = new File([new Uint8Array([0x80])], 'bad.txt')
    const withoutBom = new File([new Uint8Array(codes.flatMap((code) => [code, 0]))], 'missing-bom.txt')
    const empty = new File(['123'], 'numeric-only.txt')
    const result = await prepareTextImport('', [utf8, le, be, invalid, withoutBom, empty])

    expect(result.frequencies).toEqual([{ key: 'king', occurrences: 6 }])
    expect(result.files).toEqual([
      { name: 'utf8.txt', wordCount: 1, occurrences: 2 },
      { name: 'le.txt', wordCount: 1, occurrences: 2 },
      { name: 'be.txt', wordCount: 1, occurrences: 2 },
      { name: 'bad.txt', error: 'Use a UTF-8 file or a UTF-16 file with a byte order mark.' },
      { name: 'missing-bom.txt', error: 'Use a UTF-8 file or a UTF-16 file with a byte order mark.' },
      { name: 'numeric-only.txt', error: 'No words were found.' },
    ])
  })

  it('uses the browser alphabet for candidates and leaves unknown forms for the server to check', async () => {
    expect(await countsFrom('King Ᲊ ᲊ café Don’t \u0378 \u{1FAE9} \u{10940}')).toEqual({
      king: 1, 'ᲊ': 2, café: 1, "don't": 1, '\u{10940}': 1,
    })
  })

  it('keeps established lowercase keys for Greek, accented French and Ukrainian words across punctuation', async () => {
    expect(await countsFrom('ΟΣ,οσ!ος. ŒUVRE,œuvre! CAFÉ,cafe\u0301! ЇЖАК,і\u0308жак! Ґанок🙂Ганок')).toEqual({
      οσ: 2, ος: 1, œuvre: 2, café: 2, їжак: 2, ґанок: 1, ганок: 1,
    })
  })

  it('ignores emoji and decorative marks before counting words and keeps script diacritics', async () => {
    const text = 'King king\uFE0F ℹ️ Cafe\u0301 a\u20E3 a \u{E0100} leftℹ️right left1️⃣right שָׁלוֹם किरण'

    expect(await countsFrom(text)).toEqual({ king: 2, café: 1, a: 2, left: 2, right: 2, שָׁלוֹם: 1, किरण: 1 })
    expect(await countsFrom('cafe\uFE0F\u0301')).toEqual({ café: 1 })
  })

  it('reports unsupported types and files the browser cannot read', async () => {
    const file = new File(['Jon'], 'unreadable.srt')
    vi.spyOn(file, 'arrayBuffer').mockRejectedValueOnce(new Error('Unreadable'))
    const result = await prepareTextImport('', [file, new File(['Jon'], 'wrong.doc')])
    expect(result).toEqual({
      frequencies: [],
      files: [
        { name: 'unreadable.srt', error: 'Could not read this file.' },
        { name: 'wrong.doc', error: 'Choose a TXT, SRT, VTT, or EPUB file.' },
      ],
    })
  })

  it('strips SRT markup and timecodes, retains dialogue and decodes entities as text', async () => {
    const srt = ' 1 \r\n00:00:01,000 --> 00:00:05,000\r\n' +
      '<font color="#fff"><i>First</i><BR>Second</font><br />Third\r\n' +
      'x < seven and y > five &amp; &#x73;ix\r\n&lt;spoken&gt; <b>bold</b> vocabulary\r\n \r\n' +
      ' 2 \t\r\n00:00:05.000 --> 00:00:07.000\r\nFirst'
    expect(await countsFrom('', [new File([srt], 'episode.srt')])).toEqual({
      first: 2, second: 1, third: 1, x: 1, seven: 1, and: 1, y: 1, five: 1, six: 1,
      spoken: 1, bold: 1, vocabulary: 1,
    })
  })

  it('ignores VTT metadata blocks and preserves whitespace-only cue IDs and payload lines', async () => {
    const vtt = 'WEBVTT - episode\nKind: captions\n\nNOTE This is an annotation.\n\n' +
      'STYLE\t\n::cue { color: red }\n\nREGION \nid:bottom\n\n' +
      '   \n00:01.000 --> 00:03.000 line:10%\n<v Speaker>Jon works</v>\n \nJon worked\n\n' +
      'STYLE\n00:03.000 --> 00:05.000\nJon\n\nREGION\n00:05.000 --> 00:06.000\nReady'
    expect(await countsFrom('', [new File([vtt], 'episode.vtt')])).toEqual({
      jon: 3, works: 1, worked: 1, ready: 1,
    })
  })

  it('rejects malformed timing within a VTT payload and cues that end at or before their start', async () => {
    const cues = 'WEBVTT\n\n00:01.000 --> 00:05.000\nDiscarded Jon\n'
    const files = [
      new File([cues, 'Second cue\n00:xx.000 --> 00:07.000 position:30%\nDiscarded Jon'], 'embedded.vtt'),
      new File(['WEBVTT\n\n01:00:00.000 --> 59:59.999\nDiscarded Jon'], 'backwards.vtt'),
      new File(['WEBVTT\n\n00:02.000 --> 00:02.000\nDiscarded Jon'], 'zero-length.vtt'),
      new File(['WEBVTT\n\n59:59.999 --> 01:00:00.000\nReady'], 'valid.vtt'),
    ]

    const result = await prepareTextImport('', files)
    expect(result.frequencies).toEqual([{ key: 'ready', occurrences: 1 }])
    expect(result.files.slice(0, 3)).toEqual(files.slice(0, 3).map(({ name }) => ({
      name, error: 'Could not read the subtitle cues. Check the timestamps and formatting.',
    })))
  })

  it('keeps pasted text and TXT prose starting with the word WEBVTT', async () => {
    const prose = 'WEBVTT subtitles come in different formats.\nHere is an example of normal prose.'
    expect(await countsFrom(prose, [new File([prose], 'prose.txt')])).toEqual({
      webvtt: 2, subtitles: 2, come: 2, in: 2, different: 2, formats: 2, here: 2, is: 2,
      an: 2, example: 2, of: 2, normal: 2, prose: 2,
    })
  })

  it.each([
    ['WEBVTT\n\nThis is a short format guide.', { webvtt: 2, this: 2, is: 2, a: 2, short: 2, format: 2, guide: 2 }],
    ['WEBVTT\nThis is a short format guide.', { webvtt: 2, this: 2, is: 2, a: 2, short: 2, format: 2, guide: 2 }],
    ['WEBVTT explains arrows.\n\nUse left --> right.', { webvtt: 2, explains: 2, arrows: 2, use: 2, left: 2, right: 2 }],
  ])('treats %j as prose in TXT and pasted text', async (prose, expected) => {
    expect(await countsFrom(prose, [new File([prose], 'prose.txt')])).toEqual(expected)
    const explicitSubtitle = await prepareTextImport('', [new File([prose], 'incorrect.vtt')])
    expect(explicitSubtitle.frequencies).toEqual([])
    expect(explicitSubtitle.files[0]).toHaveProperty('error')
  })

  it('recognizes a VTT cue after a header, metadata block and cue identifier in TXT and pasted text', async () => {
    const subtitle = 'WEBVTT - captions\nKind: captions\n\nNOTE Metadata\n\ncue id\n00:01.000 --> 00:02.000\nReady'
    expect(await countsFrom(subtitle, [new File([subtitle], 'captions.txt')])).toEqual({ ready: 2 })
  })

  it('keeps ruby base text, strips inline cue tags, and auto-detects pasted subtitles', async () => {
    const vtt = 'WEBVTT\n\n00:01.000 --> 00:05.000\n' +
      '<ruby>Jon<rt>phonetic</ruby> can&rsquo;t\n' +
      '<ruby.base>Jo<rt.spoken>pronunciation</rt>n<rt.spoken>annotation</ruby> can’t order at the caf&eacute;\n' +
      '<v Speaker><c.emphasis>wo<00:04.000>rks</c></v>'
    expect(await countsFrom(vtt)).toEqual({
      jon: 2, "can't": 2, order: 1, at: 1, the: 1, café: 1, works: 1,
    })
    expect(await countsFrom(' 1 \n00:00:01,000 --> 00:00:05,000\n<i>Ready</i>')).toEqual({ ready: 1 })
  })

  it('removes agreed sound markers and preserves speech and unmatched parentheticals', async () => {
    const srt = '1\n00:00:01,000 --> 00:00:05,000\n' +
      '<i>(laughs)</i> I can (laughs) leave (perhaps)\n(door creaks) Please stay\n' +
      '(Please stay)\nI work (laughing)\n(door\ncreaks) I work'
    const vtt = 'WEBVTT\n\n00:01.000 --> 00:05.000\n' +
      'Jon<i>(laughs)</i>works (Phone  rings) [laughter]\n' +
      '(Soft music) Jon watches (the door creaks) (sobbing) (door slams shut)'
    expect(await countsFrom('', [new File([srt], 'episode.srt'), new File([vtt], 'episode.vtt')])).toEqual({
      i: 3, work: 2, can: 1, leave: 1, perhaps: 1, please: 2, stay: 2, jon: 2,
      works: 1, watches: 1, the: 1, door: 2, creaks: 1, sobbing: 1, slams: 1, shut: 1,
    })
  })

  it('tokenizes encoded markup and unknown tags without interpreting any subtitle input as DOM', async () => {
    const srt = '1\n00:00:01,000 --> 00:00:05,000\n' +
      '&lt;img src=x onerror=alert(1)&gt; </textarea><script>example</script>'
    const createElement = vi.spyOn(document, 'createElement')
    const parseFromString = vi.spyOn(DOMParser.prototype, 'parseFromString')
    try {
      expect(await countsFrom('', [new File([srt], 'episode.srt')])).toEqual({
        img: 1, src: 1, x: 1, onerror: 1, alert: 1, textarea: 1, script: 2, example: 1,
      })
      expect(createElement).not.toHaveBeenCalled()
      expect(parseFromString).not.toHaveBeenCalled()
    } finally {
      createElement.mockRestore()
      parseFromString.mockRestore()
    }
  })

  it('excludes all counts from a file with a malformed cue even when another cue in it is valid', async () => {
    const broken = '1\n00:00:01,000 --> 00:00:03,000\nDiscarded Jon\n\n2\n00:00:xx,000 --> 00:00:05,000\nLost'
    const result = await prepareTextImport('Jon', [new File([broken], 'broken.srt'), new File(['Ready'], 'valid.txt')])
    expect(result.frequencies).toEqual([{ key: 'jon', occurrences: 1 }, { key: 'ready', occurrences: 1 }])
    expect(result.files[1]).toEqual({
      name: 'broken.srt', error: 'Could not read the subtitle cues. Check the timestamps and formatting.',
    })
  })
})
