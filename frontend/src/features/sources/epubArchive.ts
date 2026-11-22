import { buf as crc32 } from 'crc-32'

const maxDirectoryBytes = 8 * 1024 * 1024
const maxEntryBytes = 8 * 1024 * 1024
const maxBookTextBytes = 32 * 1024 * 1024
const directoryEntrySize = 46
const localHeaderSize = 30
const endRecordSize = 22
const maxZipCommentBytes = 0xffff
const stored = 0
const deflate = 8
const dataDescriptorFlag = 0x0008
const unsupportedFlags = 0x2061
const fileNameDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

type ZipEntry = {
  flags: number
  method: number
  checksum: number
  compressedSize: number
  size: number
  offset: number
}

const invalidArchive = () => new Error('Invalid EPUB archive')
const readBytes = async (file: Blob, from: number, to: number) => new Uint8Array(await file.slice(from, to).arrayBuffer())
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

const readDirectory = async (file: Blob) => {
  const tailOffset = Math.max(0, file.size - endRecordSize - maxZipCommentBytes)
  const tail = viewOf(await readBytes(file, tailOffset, file.size))
  let end = tail.byteLength - endRecordSize
  for (; end >= 0; end--) {
    if (tail.getUint32(end, true) === 0x06054b50 && end + endRecordSize + tail.getUint16(end + 20, true) === tail.byteLength) break
  }
  if (end < 0 || tail.getUint32(end + 4, true) !== 0) throw invalidArchive()
  const count = tail.getUint16(end + 10, true)
  const directorySize = tail.getUint32(end + 12, true)
  const directoryOffset = tail.getUint32(end + 16, true)
  if (count === 0 || count === 0xffff || tail.getUint16(end + 8, true) !== count ||
      directorySize > maxDirectoryBytes || directoryOffset + directorySize !== tailOffset + end) throw invalidArchive()

  const bytes = await readBytes(file, directoryOffset, directoryOffset + directorySize)
  const data = viewOf(bytes)
  const entries = new Map<string, ZipEntry>()
  let position = 0

  for (let i = 0; i < count; i++) {
    const nameStart = position + directoryEntrySize
    if (nameStart > directorySize || data.getUint32(position, true) !== 0x02014b50 ||
        data.getUint16(position + 34, true) !== 0) throw invalidArchive()
    const nameEnd = nameStart + data.getUint16(position + 28, true)
    const next = nameEnd + data.getUint16(position + 30, true) + data.getUint16(position + 32, true)
    if (next > directorySize || nameEnd === nameStart) throw invalidArchive()

    const name = fileNameDecoder.decode(bytes.subarray(nameStart, nameEnd))
    if (entries.has(name)) throw invalidArchive()
    entries.set(name, {
      flags: data.getUint16(position + 8, true),
      method: data.getUint16(position + 10, true),
      checksum: data.getInt32(position + 16, true),
      compressedSize: data.getUint32(position + 20, true),
      size: data.getUint32(position + 24, true),
      offset: data.getUint32(position + 42, true),
    })
    position = next
  }
  if (position !== directorySize) throw invalidArchive()
  return { entries, directoryOffset }
}

const inflate = async (bytes: Uint8Array<ArrayBuffer>, size: number) => {
  let position = 0
  const input = new ReadableStream<BufferSource>({
    pull(controller) {
      // NOTE: Feed bounded chunks so malformed size declarations cannot cause a large allocation inside the decoder.
      const end = Math.min(position + 4096, bytes.length)
      controller.enqueue(bytes.subarray(position, end))
      position = end
      if (position === bytes.length) controller.close()
    },
  })
  const output = input.pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const decoded = new Uint8Array(size)
  let written = 0
  try {
    for (;;) {
      const { done, value } = await output.read()
      if (done) break
      if (written + value.length > size) throw invalidArchive()
      decoded.set(value, written)
      written += value.length
    }
    if (written !== size) throw invalidArchive()
    return decoded
  } finally {
    await output.cancel()
  }
}

export const openEpubArchive = async (file: Blob) => {
  const { entries, directoryOffset } = await readDirectory(file)
  let remainingBytes = maxBookTextBytes

  return async (path: string) => {
    const entry = entries.get(path)
    if (!entry || (entry.flags & unsupportedFlags) || (entry.method !== stored && entry.method !== deflate) ||
        entry.size > maxEntryBytes || entry.size > remainingBytes || entry.compressedSize > 2 * maxEntryBytes) throw invalidArchive()

    const headerEnd = entry.offset + localHeaderSize
    if (headerEnd > directoryOffset) throw invalidArchive()
    const header = viewOf(await readBytes(file, entry.offset, headerEnd))
    if (header.getUint32(0, true) !== 0x04034b50 || header.getUint16(6, true) !== entry.flags ||
        header.getUint16(8, true) !== entry.method) throw invalidArchive()
    if (!(entry.flags & dataDescriptorFlag) && (header.getInt32(14, true) !== entry.checksum ||
        header.getUint32(18, true) !== entry.compressedSize || header.getUint32(22, true) !== entry.size)) throw invalidArchive()

    const nameEnd = headerEnd + header.getUint16(26, true)
    const dataStart = nameEnd + header.getUint16(28, true)
    const dataEnd = dataStart + entry.compressedSize
    if (dataEnd > directoryOffset || fileNameDecoder.decode(await readBytes(file, headerEnd, nameEnd)) !== path) throw invalidArchive()

    remainingBytes -= entry.size
    const bytes = await readBytes(file, dataStart, dataEnd)
    const decoded = entry.method === stored ? bytes : await inflate(bytes, entry.size)
    if (decoded.length !== entry.size || crc32(decoded) !== entry.checksum) throw invalidArchive()
    return decoded
  }
}
