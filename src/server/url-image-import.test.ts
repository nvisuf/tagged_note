import { describe, expect, it, vi } from 'vitest'
import {
  detectImageFormat,
  extractFilenameFromImageUrl,
  fetchImageBufferFromUrl,
  parseAndValidateImageUrl,
} from './url-image-import'

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const WEBP_MAGIC = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'binary')
const SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf-8')

describe('url-image-import', () => {
  it('validates http/https URLs and rejects unsafe or invalid ones', () => {
    expect(parseAndValidateImageUrl('https://example.com/a.png').ok).toBe(true)
    expect(parseAndValidateImageUrl('http://example.com/pic').ok).toBe(true)
    expect(parseAndValidateImageUrl('').ok).toBe(false)
    expect(parseAndValidateImageUrl('not-a-url').ok).toBe(false)
    expect(parseAndValidateImageUrl('file:///C:/a.png').ok).toBe(false)
    expect(parseAndValidateImageUrl('javascript:alert(1)').ok).toBe(false)
  })

  it('detects formats from magic bytes and rejects HTML disguised as .png', () => {
    expect(detectImageFormat({ buffer: PNG_MAGIC })).toEqual({ ext: 'png', mimeType: 'image/png' })
    expect(detectImageFormat({ buffer: JPEG_MAGIC })).toEqual({ ext: 'jpg', mimeType: 'image/jpeg' })
    expect(detectImageFormat({ buffer: WEBP_MAGIC })).toEqual({ ext: 'webp', mimeType: 'image/webp' })
    expect(detectImageFormat({ buffer: SVG_BYTES })).toEqual({ ext: 'svg', mimeType: 'image/svg+xml' })

    // HTML response must NOT be trusted even if URL ends with .png
    const htmlBuf = Buffer.from('<!doctype html><html><body>403</body></html>', 'utf-8')
    expect(
      detectImageFormat({
        buffer: htmlBuf,
        contentType: 'text/html; charset=utf-8',
        urlPathname: '/fake/image.png',
      })
    ).toBeNull()

    // Generic octet-stream can fall back to URL extension
    expect(
      detectImageFormat({
        buffer: Buffer.from([1, 2, 3, 4]),
        contentType: 'application/octet-stream',
        urlPathname: '/uploads/photo.jpeg',
      })
    ).toEqual({ ext: 'jpg', mimeType: 'image/jpeg' })
  })

  it('extracts clean filenames from URLs', () => {
    expect(extractFilenameFromImageUrl(new URL('https://example.com/path/cat%20pic.png?w=100'), 'png')).toBe(
      'cat pic.png'
    )
    expect(extractFilenameFromImageUrl(new URL('https://example.com/api/img?id=1'), 'webp')).toBe(
      'img.webp'
    )
    expect(extractFilenameFromImageUrl(new URL('https://example.com/'), 'jpg')).toBe('image.jpg')
  })

  it('fetches valid image buffer and handles HTTP errors and size limits', async () => {
    const okFetch = vi.fn().mockResolvedValue(
      new Response(PNG_MAGIC, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    )
    const okRes = await fetchImageBufferFromUrl('https://example.com/demo.png', {
      fetchImpl: okFetch as unknown as typeof fetch,
    })
    expect(okRes.ok).toBe(true)
    if (okRes.ok) {
      expect(okRes.ext).toBe('png')
      expect(okRes.originalName).toBe('demo.png')
      expect(okRes.sourceUrl).toBe('https://example.com/demo.png')
    }

    const errFetch = vi.fn().mockResolvedValue(new Response('forbidden', { status: 403 }))
    const errRes = await fetchImageBufferFromUrl('https://example.com/demo.png', {
      fetchImpl: errFetch as unknown as typeof fetch,
    })
    expect(errRes.ok).toBe(false)
    if (!errRes.ok) {
      expect(errRes.status).toBe(502)
      expect(errRes.error).toContain('403')
    }

    const bigFetch = vi.fn().mockResolvedValue(
      new Response(Buffer.alloc(64), {
        status: 200,
        headers: { 'content-type': 'image/png', 'content-length': '9999' },
      })
    )
    const bigRes = await fetchImageBufferFromUrl('https://example.com/big.png', {
      fetchImpl: bigFetch as unknown as typeof fetch,
      maxBytes: 100,
    })
    expect(bigRes.ok).toBe(false)
    if (!bigRes.ok) {
      expect(bigRes.status).toBe(413)
    }
  })
})
