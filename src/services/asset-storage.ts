export interface UploadedImageAsset {
  src: string
  mediaId: string | null
  matched?: boolean
}

export interface UploadImageOptions {
  targetFolderId?: string | null
}

/**
 * Parse a `data:image/...;base64,...` string into a Blob and MIME type.
 */
export function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } | null {
  const match = dataUrl.match(/^data:(image\/[^;,]+)(?:;[^,]*)?;base64,([\s\S]+)$/i)
  if (!match) return null

  const mimeType = match[1].toLowerCase()
  const base64Payload = match[2].replace(/\s+/g, '')

  try {
    const binary = atob(base64Payload)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return {
      blob: new Blob([bytes], { type: mimeType }),
      mimeType,
    }
  } catch {
    return null
  }
}

function readBlobAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '')
    }
    reader.onerror = () => reject(reader.error || new Error('Failed to read file as data URL'))
    reader.readAsDataURL(file)
  })
}

async function postBlobToAssets(
  blob: Blob,
  contentType: string,
  filename?: string,
  targetFolderId?: string | null
): Promise<UploadedImageAsset | null> {
  if (typeof fetch !== 'function') return null

  try {
    const headers: Record<string, string> = {
      'Content-Type': contentType || 'application/octet-stream',
    }
    if (filename) {
      headers['X-Filename'] = encodeURIComponent(filename)
    }
    if (targetFolderId && targetFolderId.trim()) {
      headers['X-Target-Folder-Id'] = targetFolderId.trim()
    }

    const res = await fetch('/api/assets', {
      method: 'POST',
      headers,
      body: blob,
    })
    if (!res.ok) return null

    const data = await res.json()
    const resolvedId =
      typeof data?.assetId === 'string' && data.assetId
        ? data.assetId
        : typeof data?.id === 'string' && data.id
        ? data.id
        : null
    if (typeof data?.url === 'string' && data.url && resolvedId) {
      const result: UploadedImageAsset = { src: data.url, mediaId: resolvedId }
      if (data?.matched === true) {
        result.matched = true
      }
      return result
    }
    return null
  } catch {
    return null
  }
}

/**
 * Upload an image file to `/api/assets` (SHA-256 deduplicated local storage or user-selected folder).
 * Falls back to Base64 data URL when the local asset server is unavailable.
 */
export async function uploadImageFile(
  file: File | Blob,
  filename?: string,
  options?: UploadImageOptions
): Promise<UploadedImageAsset> {
  const name = filename ?? (typeof File !== 'undefined' && file instanceof File ? file.name : undefined)
  const uploaded = await postBlobToAssets(
    file,
    file.type || 'application/octet-stream',
    name,
    options?.targetFolderId
  )
  if (uploaded) {
    return uploaded
  }

  const dataUrl = await readBlobAsDataUrl(file)
  return { src: dataUrl, mediaId: null }
}

/**
 * Upload an existing Base64 image data URL to `/api/assets`.
 * Returns null without Base64 fallback so migration can detect server availability.
 */
export async function uploadDataUrlImage(dataUrl: string): Promise<UploadedImageAsset | null> {
  const parsed = dataUrlToBlob(dataUrl)
  if (!parsed) return null
  return postBlobToAssets(parsed.blob, parsed.mimeType)
}

export type ImportImageFromUrlResult =
  | {
      ok: true
      asset: UploadedImageAsset & { originalName?: string; sourceUrl?: string }
    }
  | {
      ok: false
      error: string
    }

/**
 * Ask the local server to download an image URL and ingest it into the asset library.
 */
export async function importImageFromUrl(
  url: string,
  options?: UploadImageOptions
): Promise<ImportImageFromUrlResult> {
  if (typeof fetch !== 'function') {
    return { ok: false, error: '当前环境不支持网络请求' }
  }

  try {
    const res = await fetch('/api/assets/import-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        targetFolderId: options?.targetFolderId?.trim() || null,
      }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error:
          typeof data?.error === 'string' && data.error
            ? data.error
            : `下载图片失败 (HTTP ${res.status})`,
      }
    }

    const resolvedId =
      typeof data.assetId === 'string' && data.assetId
        ? data.assetId
        : typeof data.id === 'string' && data.id
        ? data.id
        : null
    if (typeof data.url !== 'string' || !data.url || !resolvedId) {
      return { ok: false, error: '服务端返回的素材信息不完整' }
    }

    return {
      ok: true,
      asset: {
        src: data.url,
        mediaId: resolvedId,
        matched: data.matched === true ? true : undefined,
        originalName: typeof data.originalName === 'string' ? data.originalName : undefined,
        sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined,
      },
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '网络异常'
    return { ok: false, error: `下载图片失败：${msg}` }
  }
}
