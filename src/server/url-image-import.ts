import path from 'node:path'

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_BYTES = 30 * 1024 * 1024 // 30 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
}

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
}

const KNOWN_IMAGE_EXTS = new Set(Object.keys(EXT_TO_MIME))

export function parseAndValidateImageUrl(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) {
    return { ok: false, error: '请输入图片 URL' }
  }
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return { ok: false, error: 'URL 格式无效，请输入完整的 http(s) 图片地址' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: '仅支持 http:// 或 https:// 图片地址' }
  }
  return { ok: true, url }
}

function detectFormatFromMagicBytes(
  buffer: Buffer
): { ext: string; mimeType: string } | null {
  if (buffer.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return { ext: 'png', mimeType: 'image/png' }
    }
  }

  if (buffer.length >= 3) {
    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { ext: 'jpg', mimeType: 'image/jpeg' }
    }
  }

  if (buffer.length >= 6) {
    const header6 = buffer.subarray(0, 6).toString('ascii')
    if (header6 === 'GIF87a' || header6 === 'GIF89a') {
      return { ext: 'gif', mimeType: 'image/gif' }
    }
  }

  if (buffer.length >= 12) {
    // WebP: RIFF....WEBP
    if (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return { ext: 'webp', mimeType: 'image/webp' }
    }
    // AVIF / HEIC via ISO BMFF ftyp box
    if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brand = buffer.subarray(8, 12).toString('ascii').toLowerCase()
      if (brand === 'avif' || brand === 'avis') {
        return { ext: 'avif', mimeType: 'image/avif' }
      }
      if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'mif1') {
        return { ext: 'heic', mimeType: 'image/heic' }
      }
    }
  }

  if (buffer.length >= 2) {
    // BMP: BM
    if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
      return { ext: 'bmp', mimeType: 'image/bmp' }
    }
  }

  if (buffer.length >= 4) {
    // ICO: 00 00 01 00
    if (
      buffer[0] === 0x00 &&
      buffer[1] === 0x00 &&
      buffer[2] === 0x01 &&
      buffer[3] === 0x00
    ) {
      return { ext: 'ico', mimeType: 'image/x-icon' }
    }
  }

  // SVG: text starting with <svg or <?xml ... <svg
  const sample = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('utf-8').trimStart()
  const sampleLower = sample.toLowerCase()
  if (
    sampleLower.startsWith('<svg') ||
    (sampleLower.startsWith('<?xml') && sampleLower.includes('<svg'))
  ) {
    return { ext: 'svg', mimeType: 'image/svg+xml' }
  }

  return null
}

export function detectImageFormat(params: {
  buffer: Buffer
  contentType?: string | null
  urlPathname?: string
}): { ext: string; mimeType: string } | null {
  const { buffer, contentType, urlPathname } = params

  const byMagic = detectFormatFromMagicBytes(buffer)
  if (byMagic) return byMagic

  const rawMime = (contentType || '').split(';')[0].trim().toLowerCase()
  if (rawMime && MIME_TO_EXT[rawMime]) {
    return { ext: MIME_TO_EXT[rawMime], mimeType: rawMime }
  }

  // Only trust URL extension when Content-Type is missing or generic octet-stream
  if ((!rawMime || rawMime === 'application/octet-stream') && urlPathname) {
    const extRaw = path.posix.extname(urlPathname).replace(/^\.+/, '').toLowerCase()
    if (extRaw && KNOWN_IMAGE_EXTS.has(extRaw)) {
      const normalizedExt = extRaw === 'jpeg' ? 'jpg' : extRaw
      return { ext: normalizedExt, mimeType: EXT_TO_MIME[extRaw] || 'application/octet-stream' }
    }
  }

  return null
}

export function extractFilenameFromImageUrl(url: URL, ext: string): string {
  const cleanExt = (ext || 'png').replace(/^\.+/, '').toLowerCase() || 'png'
  let base = ''
  try {
    base = decodeURIComponent(path.posix.basename(url.pathname || ''))
  } catch {
    base = path.posix.basename(url.pathname || '')
  }

  base = base.replace(/[/\\:*?"<>|\x00-\x1f]/g, '_').trim()
  if (!base || base === '.' || base === '..') {
    return `image.${cleanExt}`
  }

  const dotIdx = base.lastIndexOf('.')
  if (dotIdx > 0 && dotIdx < base.length - 1) {
    const existingExt = base.slice(dotIdx + 1).toLowerCase()
    if (KNOWN_IMAGE_EXTS.has(existingExt)) {
      return base
    }
  }

  return `${base}.${cleanExt}`
}

export type FetchImageUrlResult =
  | {
      ok: true
      buffer: Buffer
      ext: string
      mimeType: string
      originalName: string
      sourceUrl: string
    }
  | {
      ok: false
      status: number
      error: string
    }

export async function fetchImageBufferFromUrl(
  rawUrl: string,
  options?: {
    fetchImpl?: typeof fetch
    timeoutMs?: number
    maxBytes?: number
  }
): Promise<FetchImageUrlResult> {
  const validated = parseAndValidateImageUrl(rawUrl)
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error }
  }

  const fetchImpl = options?.fetchImpl ?? fetch
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const res = await fetchImpl(validated.url.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        Accept: 'image/*,*/*;q=0.8',
        'User-Agent': 'Mozilla/5.0 TaggedNote/1.0',
      },
    })

    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        error: `远程服务器返回错误 (HTTP ${res.status})，可改用「仅存外链」`,
      }
    }

    const contentLengthRaw = res.headers.get('content-length')
    if (contentLengthRaw) {
      const parsedLen = Number(contentLengthRaw)
      if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
        return {
          ok: false,
          status: 413,
          error: `图片体积超过上限 (${Math.round(maxBytes / (1024 * 1024))}MB)`,
        }
      }
    }

    const arrayBuffer = await res.arrayBuffer()
    if (arrayBuffer.byteLength === 0) {
      return {
        ok: false,
        status: 422,
        error: '远程返回的响应内容为空',
      }
    }
    if (arrayBuffer.byteLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `图片体积超过上限 (${Math.round(maxBytes / (1024 * 1024))}MB)`,
      }
    }

    const buffer = Buffer.from(arrayBuffer)
    const finalUrl = (() => {
      try {
        return res.url ? new URL(res.url) : validated.url
      } catch {
        return validated.url
      }
    })()

    const format = detectImageFormat({
      buffer,
      contentType: res.headers.get('content-type'),
      urlPathname: finalUrl.pathname,
    })
    if (!format) {
      return {
        ok: false,
        status: 422,
        error: '该地址返回的不是有效图片（可能触发防盗链或为网页链接），可改用「仅存外链」',
      }
    }

    const originalName = extractFilenameFromImageUrl(finalUrl, format.ext)
    return {
      ok: true,
      buffer,
      ext: format.ext,
      mimeType: format.mimeType,
      originalName,
      sourceUrl: validated.url.toString(),
    }
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
      return {
        ok: false,
        status: 504,
        error: '下载图片超时，请检查网络或改用「仅存外链」',
      }
    }
    const msg = err instanceof Error ? err.message : '未知网络错误'
    return {
      ok: false,
      status: 502,
      error: `下载图片失败：${msg}，可改用「仅存外链」`,
    }
  } finally {
    clearTimeout(timer)
  }
}
