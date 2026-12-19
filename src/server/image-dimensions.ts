import fs from 'node:fs'

export interface ImageDimensions {
  width: number
  height: number
}

const MAX_HEADER_BYTES = 65536

function readPngDimensions(buf: Buffer, len: number): ImageDimensions | null {
  if (len < 24) return null
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  return width > 0 && height > 0 ? { width, height } : null
}

function readGifDimensions(buf: Buffer, len: number): ImageDimensions | null {
  if (len < 10) return null
  const sig = buf.toString('ascii', 0, 6)
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null
  const width = buf.readUInt16LE(6)
  const height = buf.readUInt16LE(8)
  return width > 0 && height > 0 ? { width, height } : null
}

function readBmpDimensions(buf: Buffer, len: number): ImageDimensions | null {
  if (len < 26) return null
  if (buf[0] !== 0x42 || buf[1] !== 0x4d) return null
  const width = buf.readInt32LE(18)
  const height = Math.abs(buf.readInt32LE(22))
  return width > 0 && height > 0 ? { width, height } : null
}

function readWebpDimensions(buf: Buffer, len: number): ImageDimensions | null {
  if (len < 25) return null
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null
  }
  const chunk = buf.toString('ascii', 12, 16)
  if (chunk === 'VP8 ') {
    if (len < 30) return null
    const width = buf.readUInt16LE(26) & 0x3fff
    const height = buf.readUInt16LE(28) & 0x3fff
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (chunk === 'VP8L') {
    if (len < 25) return null
    const bits = buf.readUInt32LE(21)
    const width = (bits & 0x3fff) + 1
    const height = ((bits >> 14) & 0x3fff) + 1
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (chunk === 'VP8X') {
    if (len < 30) return null
    const width = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1
    const height = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1
    return width > 0 && height > 0 ? { width, height } : null
  }
  return null
}

function isSofMarker(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  )
}

function readJpegDimensions(buf: Buffer, len: number): ImageDimensions | null {
  if (len < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let offset = 2
  while (offset + 3 < len) {
    if (buf[offset] !== 0xff) {
      offset++
      continue
    }
    while (offset < len && buf[offset] === 0xff) offset++
    if (offset >= len) break
    const marker = buf[offset]
    offset++

    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue
    }
    if (offset + 1 >= len) break
    const segLen = buf.readUInt16BE(offset)
    if (segLen < 2) break

    if (isSofMarker(marker)) {
      if (offset + 6 >= len) break
      const height = buf.readUInt16BE(offset + 3)
      const width = buf.readUInt16BE(offset + 5)
      return width > 0 && height > 0 ? { width, height } : null
    }
    offset += segLen
  }
  return null
}

function readSvgDimensions(buf: Buffer, len: number): ImageDimensions | null {
  const head = buf.toString('utf8', 0, Math.min(len, 4096))
  if (!head.includes('<svg')) return null
  const viewBoxMatch = /viewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(head)
  if (viewBoxMatch) {
    const width = Math.round(Number(viewBoxMatch[1]))
    const height = Math.round(Number(viewBoxMatch[2]))
    if (width > 0 && height > 0) return { width, height }
  }
  const wMatch = /\bwidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(head)
  const hMatch = /\bheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(head)
  if (wMatch && hMatch) {
    const width = Math.round(Number(wMatch[1]))
    const height = Math.round(Number(hMatch[1]))
    if (width > 0 && height > 0) return { width, height }
  }
  return null
}

/**
 * Reads image pixel dimensions from the file header without external dependencies.
 */
export function readImageDimensions(absPath: string, ext: string): ImageDimensions | null {
  const normalizedExt = ext.trim().toLowerCase().replace(/^\./, '')
  let fd: number | null = null
  try {
    fd = fs.openSync(absPath, 'r')
    const buf = Buffer.allocUnsafe(MAX_HEADER_BYTES)
    const bytesRead = fs.readSync(fd, buf, 0, MAX_HEADER_BYTES, 0)
    if (bytesRead <= 0) return null

    switch (normalizedExt) {
      case 'png':
        return readPngDimensions(buf, bytesRead)
      case 'gif':
        return readGifDimensions(buf, bytesRead)
      case 'bmp':
        return readBmpDimensions(buf, bytesRead)
      case 'webp':
        return readWebpDimensions(buf, bytesRead)
      case 'jpg':
      case 'jpeg':
        return readJpegDimensions(buf, bytesRead)
      case 'svg':
        return readSvgDimensions(buf, bytesRead)
      default:
        return (
          readPngDimensions(buf, bytesRead) ||
          readJpegDimensions(buf, bytesRead) ||
          readWebpDimensions(buf, bytesRead) ||
          readGifDimensions(buf, bytesRead) ||
          readBmpDimensions(buf, bytesRead)
        )
    }
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        // Ignore close failure
      }
    }
  }
}
