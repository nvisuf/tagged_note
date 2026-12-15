import { describe, it, expect, vi, afterEach } from 'vitest'
import { dataUrlToBlob, uploadDataUrlImage, uploadImageFile } from './asset-storage'

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

describe('asset-storage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('parses valid image data URL into Blob and mimeType', () => {
    const parsed = dataUrlToBlob(SAMPLE_PNG_DATA_URL)
    expect(parsed).not.toBeNull()
    expect(parsed?.mimeType).toBe('image/png')
    expect(parsed?.blob.type).toBe('image/png')
    expect(parsed?.blob.size).toBeGreaterThan(0)
  })

  it('returns null for non-image or malformed data URLs', () => {
    expect(dataUrlToBlob('https://example.com/a.png')).toBeNull()
    expect(dataUrlToBlob('data:text/plain;base64,SGVsbG8=')).toBeNull()
    expect(dataUrlToBlob('data:image/png;base64,!!!invalid!!!')).toBeNull()
  })

  it('uploads File to /api/assets and returns local asset url and mediaId', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        id: 'a'.repeat(64) + '.png',
        url: '/api/assets/' + 'a'.repeat(64) + '.png',
      }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const file = new File([new Uint8Array([1, 2, 3])], 'test image.png', { type: 'image/png' })
    const result = await uploadImageFile(file)

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/assets')
    expect(init.method).toBe('POST')
    expect(init.headers['Content-Type']).toBe('image/png')
    expect(init.headers['X-Filename']).toBe(encodeURIComponent('test image.png'))
    expect(result).toEqual({
      src: '/api/assets/' + 'a'.repeat(64) + '.png',
      mediaId: 'a'.repeat(64) + '.png',
    })
  })

  it('falls back to Base64 data URL when /api/assets is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')))

    const file = new File([new Uint8Array([137, 80, 78, 71])], 'fallback.png', {
      type: 'image/png',
    })
    const result = await uploadImageFile(file)

    expect(result.mediaId).toBeNull()
    expect(result.src.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('uploadDataUrlImage returns null without Base64 fallback when upload fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))

    const result = await uploadDataUrlImage(SAMPLE_PNG_DATA_URL)
    expect(result).toBeNull()
  })

  it('uploadDataUrlImage uploads decoded blob and returns url + mediaId', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        id: 'b'.repeat(64) + '.png',
        url: '/api/assets/' + 'b'.repeat(64) + '.png',
      }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const result = await uploadDataUrlImage(SAMPLE_PNG_DATA_URL)
    expect(result).toEqual({
      src: '/api/assets/' + 'b'.repeat(64) + '.png',
      mediaId: 'b'.repeat(64) + '.png',
    })
  })
})
