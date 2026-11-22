import { decodeHTMLStrict } from 'entities/decode'
import { SaxesParser, type SaxesTagNS } from 'saxes'
import { openEpubArchive } from './epubArchive'

const containerNamespace = 'urn:oasis:names:tc:opendocument:xmlns:container'
const packageNamespace = 'http://www.idpf.org/2007/opf'
const xhtmlNamespace = 'http://www.w3.org/1999/xhtml'
const svgNamespace = 'http://www.w3.org/2000/svg'
const xhtmlType = 'application/xhtml+xml'
const svgType = 'image/svg+xml'
const archiveRoot = new URL('https://epub.invalid/book/')
const maxSpineItems = 16_384
const softHyphen = '\u00ad'
const leadingXmlWhitespace = /^[\t\n\r ]+/
const isXmlWhitespace = (character: string) => character === ' ' || character === '\t' || character === '\n' || character === '\r'

const ignoredElements = new Set([
  'audio', 'datalist', 'embed', 'iframe', 'nav', 'noscript', 'object', 'rp', 'rt', 'script', 'select',
  'style', 'template', 'textarea', 'video',
])
const ignoredSvgElements = new Set([
  'clipPath', 'defs', 'desc', 'foreignObject', 'image', 'mask', 'metadata', 'pattern', 'symbol', 'title', 'use',
])
const blockElements = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'caption', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li',
  'main', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul',
])

const invalidBook = () => new Error('Invalid EPUB book')
const isTag = (tag: SaxesTagNS | undefined, namespace: string, name: string) => tag?.uri === namespace && tag.local === name
const attribute = (tag: SaxesTagNS, name: string) => tag.attributes[name]?.value

const inlineSvgProperty = /(?:^|;)\s*(display|visibility|opacity)\s*:\s*([\w.%+-]+)\s*(?:(!\s*important)\s*)?(?=;|$)/g
const zeroOpacity = /^[+-]?(?:0+(?:\.0*)?|\.0+)(?:e[+-]?\d+)?%?$/

const svgPresentation = (tag: SaxesTagNS) => {
  const properties: Record<string, string | undefined> = {
    display: attribute(tag, 'display')?.trim().toLowerCase(),
    opacity: attribute(tag, 'opacity')?.trim().toLowerCase(),
    visibility: attribute(tag, 'visibility')?.trim().toLowerCase(),
  }
  const inline = attribute(tag, 'style')?.toLowerCase() ?? ''
  const important = new Set<string>()
  for (const [, property, value, priority] of inline.matchAll(inlineSvgProperty)) {
    if (priority || !important.has(property)) properties[property] = value
    if (priority) important.add(property)
  }
  return properties
}

type SvgCoordinate = { value: number; unit: string }
const initialSvgBaseline: SvgCoordinate = { value: 0, unit: 'px' }

const svgCoordinate = (attributeValue: string | undefined): SvgCoordinate | undefined => {
  const scalar = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)([a-z]+|%)?$/i.exec(attributeValue?.trim() ?? '')
  if (!scalar) return
  const value = Number(scalar[1])
  if (Number.isFinite(value)) return { value, unit: scalar[2]?.toLowerCase() ?? 'px' }
}

const svgPlacement = (tag: SaxesTagNS, previousBaseline: SvgCoordinate | undefined) => {
  const yValue = attribute(tag, 'y')
  const dyValue = attribute(tag, 'dy')
  const y = svgCoordinate(yValue)
  const dy = svgCoordinate(dyValue)
  if ((yValue !== undefined && !y) || (dyValue !== undefined && !dy)) return { baseline: undefined, startsRow: false }

  let baseline = y ?? previousBaseline
  if (dy?.value) {
    baseline = baseline && (baseline.value === 0 || baseline.unit === dy.unit)
      ? { value: baseline.value + dy.value, unit: dy.unit }
      : undefined
  }
  const changesY = (!y && Boolean(dy?.value)) || Boolean(previousBaseline && baseline &&
    (previousBaseline.unit === baseline.unit || previousBaseline.value === 0 || baseline.value === 0) &&
    previousBaseline.value !== baseline.value)
  // NOTE: A scalar absolute x and a changed baseline place a new row. An x list positions individual glyphs.
  return { baseline, startsRow: changesY && Boolean(svgCoordinate(attribute(tag, 'x'))) }
}

const decodeXml = (bytes: Uint8Array) => {
  let encoding = 'utf-8'
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x3c && bytes[1] === 0)) encoding = 'utf-16le'
  if ((bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x3c)) encoding = 'utf-16be'
  return new TextDecoder(encoding, { fatal: true }).decode(bytes)
}

const entryPath = (reference: string, basePath = '') => {
  const base = new URL(basePath.split('/').map(encodeURIComponent).join('/'), archiveRoot)
  const url = new URL(reference, base)
  if (url.origin !== archiveRoot.origin || !url.pathname.startsWith(archiveRoot.pathname) || url.search ||
      /^(?:[a-z][a-z\d+.-]*:|\/)|[\\\t\r\n]/i.test(reference.trim())) throw invalidBook()

  const segments = url.pathname.slice(archiveRoot.pathname.length).split('/').map(decodeURIComponent)
  if (segments.some((segment) => !segment || segment.includes('/') || segment.includes('\\') || segment.includes('\0'))) throw invalidBook()
  return segments.join('/')
}

const xmlParser = () => new SaxesParser({ xmlns: true })

const readMetadata = (xml: string, visit: (tag: SaxesTagNS, ancestors: SaxesTagNS[]) => void) => {
  const parser = xmlParser()
  const ancestors: SaxesTagNS[] = []
  parser.on('opentag', (tag) => {
    if (ancestors.length === 256) throw invalidBook()
    visit(tag, ancestors)
    ancestors.push(tag)
  })
  parser.on('closetag', () => { ancestors.pop() })
  parser.write(xml).close()
}

const findPackagePath = (xml: string) => {
  let path: string | undefined
  readMetadata(xml, (tag, [root, parent, extra]) => {
    if (!path && !extra && isTag(root, containerNamespace, 'container') && isTag(parent, containerNamespace, 'rootfiles') &&
        isTag(tag, containerNamespace, 'rootfile') && attribute(tag, 'media-type') === 'application/oebps-package+xml') {
      path = attribute(tag, 'full-path')
    }
  })
  if (!path) throw invalidBook()
  return entryPath(path)
}

type ManifestItem = { href: string; type: string; fallback: string | undefined }

const readSpine = (xml: string) => {
  const manifest = new Map<string, ManifestItem>()
  const spine: string[] = []
  readMetadata(xml, (tag, [root, parent, extra]) => {
    if (extra || !isTag(root, packageNamespace, 'package')) return
    if (isTag(parent, packageNamespace, 'manifest') && isTag(tag, packageNamespace, 'item')) {
      const id = attribute(tag, 'id')
      const href = attribute(tag, 'href')
      const type = attribute(tag, 'media-type')
      if (!id || !href || !type || manifest.has(id)) throw invalidBook()
      manifest.set(id, { href, type, fallback: attribute(tag, 'fallback') })
    }
    if (isTag(parent, packageNamespace, 'spine') && isTag(tag, packageNamespace, 'itemref') && attribute(tag, 'linear') !== 'no') {
      const id = attribute(tag, 'idref')
      if (!id || spine.length === maxSpineItems) throw invalidBook()
      spine.push(id)
    }
  })
  if (!spine.length) throw invalidBook()

  return spine.map((id) => {
    const visited = new Set<string>()
    let item = manifest.get(id)
    while (item && item.type !== xhtmlType && item.type !== svgType) {
      if (!item.fallback || visited.has(item.fallback)) throw invalidBook()
      visited.add(item.fallback)
      item = manifest.get(item.fallback)
    }
    if (!item) throw invalidBook()
    for (const fallback of visited) manifest.set(fallback, item)
    manifest.set(id, item)
    return item
  })
}

const extractChapterText = (xml: string, type: string) => {
  const parser = xmlParser()
  const xhtml = type === xhtmlType
  const rootNamespace = xhtml ? xhtmlNamespace : svgNamespace
  const parts: string[] = []
  const svgVisibility: boolean[] = []
  const xmlSpacePreserved: boolean[] = []
  let depth = 0
  let bodyDepth = 0
  let svgDepth = 0
  let svgHasText = false
  let svgWhitespace: 'horizontal' | 'lineBreak' | 'indentation' | undefined
  let svgText: { depth: number; baseline: SvgCoordinate | undefined; pendingSpace: boolean } | undefined
  let ignoredDepth = 0
  let bodyFound = false

  if (xhtml) {
    // NOTE: Resolve common EPUB 2 XHTML entities locally. Saxes never loads a DTD or external entity.
    parser.ENTITIES = new Proxy(parser.ENTITIES, {
      get(entities, name: string) {
        if (entities[name] !== undefined) return entities[name]
        const reference = `&${name};`
        const decoded = decodeHTMLStrict(reference)
        return decoded === reference ? undefined : decoded
      },
    })
  }

  parser.on('opentag', (tag) => {
    depth++
    if (depth > 256 || (depth === 1 && !isTag(tag, rootNamespace, xhtml ? 'html' : 'svg'))) throw invalidBook()
    if (ignoredDepth) return
    const space = attribute(tag, 'xml:space')
    xmlSpacePreserved[depth] = space === 'preserve' || (space !== 'default' && Boolean(xmlSpacePreserved[depth - 1]))
    if (xhtml && depth === 2 && isTag(tag, xhtmlNamespace, 'body')) {
      bodyDepth = depth
      bodyFound = true
    }

    if (!svgDepth && (!xhtml || bodyDepth) && isTag(tag, svgNamespace, 'svg')) svgDepth = depth
    const namespace = svgDepth ? svgNamespace : xhtmlNamespace
    if (tag.uri !== namespace || ignoredElements.has(tag.local) || attribute(tag, 'hidden') !== undefined ||
        (svgDepth && ignoredSvgElements.has(tag.local))) {
      ignoredDepth = depth
      return
    }

    if (svgDepth) {
      const { display, opacity, visibility } = svgPresentation(tag)
      if (display === 'none' || zeroOpacity.test(opacity ?? '')) {
        ignoredDepth = depth
        return
      }
      const inheritedVisibility = depth === svgDepth || svgVisibility[depth - 1]
      svgVisibility[depth] = visibility === 'visible' || visibility === 'initial' ||
        (visibility !== 'hidden' && visibility !== 'collapse' && inheritedVisibility)

      if (!svgText && tag.local === 'text') {
        const { baseline } = svgPlacement(tag, initialSvgBaseline)
        svgText = { depth, baseline, pendingSpace: true }
      } else if (svgText && tag.local === 'tspan') {
        const { baseline, startsRow } = svgPlacement(tag, svgText.baseline)
        if (startsRow) svgText.pendingSpace = true
        svgText.baseline = baseline
      }
    } else if (bodyDepth && blockElements.has(tag.local)) parts.push(' ')
  })
  parser.on('closetag', (tag) => {
    if (ignoredDepth === depth) ignoredDepth = 0
    else if (!ignoredDepth && !svgDepth && bodyDepth && blockElements.has(tag.local)) parts.push(' ')
    if (svgText?.depth === depth) svgText = undefined
    if (svgDepth === depth) {
      if (svgHasText) parts.push(' ')
      svgHasText = false
      svgWhitespace = undefined
      svgDepth = 0
    }
    if (bodyDepth === depth) bodyDepth = 0
    depth--
  })

  const deferSvgWhitespace = (space: string) => {
    if (!space) return
    svgWhitespace ??= space[0] === ' ' || space[0] === '\t' ? 'horizontal' : 'lineBreak'
    if (svgWhitespace === 'lineBreak' && /[\t ]/.test(space)) svgWhitespace = 'indentation'
  }

  const appendText = (text: string) => {
    if (ignoredDepth || !text) return
    if (svgDepth) {
      if (!svgText || !svgVisibility[depth]) return
      let trailing = ''
      if (!xmlSpacePreserved[depth]) {
        const leading = leadingXmlWhitespace.exec(text)?.[0]
        if (leading) {
          deferSvgWhitespace(leading)
          text = text.slice(leading.length)
          if (!text) return
        }
        let end = text.length
        while (isXmlWhitespace(text[end - 1])) end--
        trailing = text.slice(end)
        // NOTE: Default SVG XML spacing removes line breaks while preserving horizontal spaces between glyphs.
        text = text.slice(0, end).replace(/[\n\r]/g, '')
      }
      const startsRow = svgText.pendingSpace
      const authoredSpace = svgWhitespace === 'horizontal' || (svgWhitespace === 'indentation' && !startsRow)
      const rowBoundary = startsRow && (!svgHasText || !parts.at(-1)?.endsWith(softHyphen))
      if (rowBoundary || (svgHasText && authoredSpace)) parts.push(' ')
      parts.push(text)
      svgText.pendingSpace = false
      svgHasText = true
      svgWhitespace = undefined
      deferSvgWhitespace(trailing)
    } else if (bodyDepth) parts.push(text)
  }
  parser.on('text', appendText)
  parser.on('cdata', appendText)
  parser.write(xml).close()
  if (xhtml && !bodyFound) throw invalidBook()
  return parts.join('').replaceAll(softHyphen, '')
}

export const readEpubText = async (file: File) => {
  const read = await openEpubArchive(file)
  if (new TextDecoder().decode(await read('mimetype')) !== 'application/epub+zip') throw invalidBook()
  const packagePath = findPackagePath(decodeXml(await read('META-INF/container.xml')))
  const chapters: string[] = []
  for (const { href, type } of readSpine(decodeXml(await read(packagePath)))) {
    chapters.push(extractChapterText(decodeXml(await read(entryPath(href, packagePath))), type))
  }
  return chapters.join(' ')
}
