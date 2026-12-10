/**
 * Minimal zero-dependency ZIP archive builder using Node's built-in `node:zlib`
 * (`crc32` and `deflateRawSync`) for generating OOXML (`.docx`, `.xlsx`, `.pptx`) files.
 */

import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

export interface ZipEntry {
  name: string
  data: string | Uint8Array
}

/** Escape XML special characters for OOXML text and attributes. */
export function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/** Build a standard PKZIP archive buffer from UTF-8 text or binary entries. */
export function buildZip(entries: ZipEntry[]): Buffer {
  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const rawBuf = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : Buffer.from(entry.data)
    const crc = crc32(rawBuf) >>> 0
    const compressed = deflateRawSync(rawBuf)
    const useDeflate = compressed.length < rawBuf.length
    const payload = useDeflate ? compressed : rawBuf
    const method = useDeflate ? 8 : 0

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0) // Local file header signature
    localHeader.writeUInt16LE(20, 4) // Version needed to extract (2.0)
    localHeader.writeUInt16LE(0x0800, 6) // General purpose bit flag (UTF-8)
    localHeader.writeUInt16LE(method, 8) // Compression method
    localHeader.writeUInt16LE(0, 10) // Last mod file time
    localHeader.writeUInt16LE(0x5421, 12) // Last mod file date
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(payload.length, 18)
    localHeader.writeUInt32LE(rawBuf.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28) // Extra field length

    localChunks.push(localHeader, nameBuf, payload)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0) // Central file header signature
    centralHeader.writeUInt16LE(20, 4) // Version made by
    centralHeader.writeUInt16LE(20, 6) // Version needed to extract
    centralHeader.writeUInt16LE(0x0800, 8) // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0x5421, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(payload.length, 20)
    centralHeader.writeUInt32LE(rawBuf.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // Extra field length
    centralHeader.writeUInt16LE(0, 32) // File comment length
    centralHeader.writeUInt16LE(0, 34) // Disk number start
    centralHeader.writeUInt16LE(0, 36) // Internal file attributes
    centralHeader.writeUInt32LE(0, 38) // External file attributes
    centralHeader.writeUInt32LE(offset, 42)

    centralChunks.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + payload.length
  }

  const centralDir = Buffer.concat(centralChunks)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0) // End of central dir signature
  eocd.writeUInt16LE(0, 4) // Disk number
  eocd.writeUInt16LE(0, 6) // Start disk
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20) // Comment length

  return Buffer.concat([...localChunks, centralDir, eocd])
}

/** Extract entries from a standard PKZIP buffer (supports stored method 0 and deflate method 8). */
export function extractZipEntries(zipBuf: Buffer): Array<{ name: string; data: Buffer }> {
  const entries: Array<{ name: string; data: Buffer }> = []
  let offset = 0
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset)
    if (sig !== 0x04034b50) break
    const method = zipBuf.readUInt16LE(offset + 8)
    const compressedSize = zipBuf.readUInt32LE(offset + 18)
    const nameLen = zipBuf.readUInt16LE(offset + 26)
    const extraLen = zipBuf.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > zipBuf.length) break
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const raw = zipBuf.subarray(dataStart, dataEnd)
    const data = method === 8 ? inflateRawSync(raw) : raw
    if (!name.endsWith('/')) {
      entries.push({ name, data })
    }
    offset = dataEnd
  }
  return entries
}
