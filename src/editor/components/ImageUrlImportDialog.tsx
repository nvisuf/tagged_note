import React, { useEffect, useState } from 'react'
import { Globe, Loader2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { importImageFromUrl } from '../../services/asset-storage'
import { useAppStore } from '../../store/useAppStore'

export interface ImageUrlImportConfirmPayload {
  src: string
  alt: string
  mediaId: string | null
  matched?: boolean
}

interface ImageUrlImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: 'insert' | 'replace'
  initialUrl?: string
  onConfirm: (payload: ImageUrlImportConfirmPayload) => void
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function deriveAltFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    const segments = parsed.pathname.split('/').filter(Boolean)
    const last = segments[segments.length - 1]
    if (last) {
      return decodeURIComponent(last)
    }
  } catch {
    // Ignore invalid URL decoding errors
  }
  return '网络图片'
}

export const ImageUrlImportDialog: React.FC<ImageUrlImportDialogProps> = ({
  open,
  onOpenChange,
  mode,
  initialUrl = '',
  onConfirm,
}) => {
  const [urlText, setUrlText] = useState(initialUrl)
  const [saveToLibrary, setSaveToLibrary] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [canFallbackExternal, setCanFallbackExternal] = useState(false)
  const [previewError, setPreviewError] = useState(false)

  useEffect(() => {
    if (open) {
      setUrlText(initialUrl)
      setSaveToLibrary(true)
      setLoading(false)
      setError(null)
      setCanFallbackExternal(false)
      setPreviewError(false)
    }
  }, [open, initialUrl])

  const trimmedUrl = urlText.trim()
  const showPreview = isValidHttpUrl(trimmedUrl)

  const handleFallbackExternal = () => {
    if (!isValidHttpUrl(trimmedUrl)) return
    onConfirm({
      src: trimmedUrl,
      alt: deriveAltFromUrl(trimmedUrl),
      mediaId: null,
    })
    onOpenChange(false)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!trimmedUrl) {
      setError('请输入图片 URL')
      setCanFallbackExternal(false)
      return
    }
    if (!isValidHttpUrl(trimmedUrl)) {
      setError('请输入有效的 http:// 或 https:// 图片地址')
      setCanFallbackExternal(false)
      return
    }

    if (!saveToLibrary) {
      onConfirm({
        src: trimmedUrl,
        alt: deriveAltFromUrl(trimmedUrl),
        mediaId: null,
      })
      onOpenChange(false)
      return
    }

    setLoading(true)
    setError(null)
    setCanFallbackExternal(false)
    const targetFolderId = useAppStore.getState().editorImageUploadFolderId
    const res = await importImageFromUrl(trimmedUrl, { targetFolderId })
    setLoading(false)

    if (!res.ok) {
      setError(res.error)
      setCanFallbackExternal(true)
      return
    }

    onConfirm({
      src: res.asset.src,
      alt: res.asset.originalName || deriveAltFromUrl(trimmedUrl),
      mediaId: res.asset.mediaId,
      matched: res.asset.matched,
    })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!loading ? onOpenChange(next) : undefined)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-1.5">
            <Globe className="w-4 h-4 text-sky-500" />
            <span>{mode === 'replace' ? '从 URL 替换图片' : '从 URL 导入图片'}</span>
          </DialogTitle>
          <DialogDescription>
            {mode === 'replace'
              ? '输入新的图片链接，默认下载保存到本机素材库后再替换。'
              : '输入图片链接，默认下载保存到本机素材库后插入。'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="image-url-import-input">图片 URL</Label>
            <Input
              id="image-url-import-input"
              type="url"
              value={urlText}
              disabled={loading}
              onChange={(e) => {
                setUrlText(e.target.value)
                setError(null)
                setCanFallbackExternal(false)
                setPreviewError(false)
              }}
              placeholder="https://example.com/image.png"
              autoFocus
            />
          </div>

          <div className="space-y-1">
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveToLibrary}
                disabled={loading}
                onChange={(e) => {
                  setSaveToLibrary(e.target.checked)
                  setError(null)
                  setCanFallbackExternal(false)
                }}
                className="rounded border-border"
              />
              <span>下载并保存到本机素材库（防外链失效）</span>
            </label>
            {!saveToLibrary && (
              <p className="pl-5 text-[11px] text-muted-foreground">
                将直接引用原网址，不下载到本地。
              </p>
            )}
          </div>

          {showPreview && (
            <div className="rounded-lg border border-border bg-muted/30 p-2 flex items-center justify-center min-h-[110px] max-h-[180px] overflow-hidden">
              {previewError ? (
                <span className="text-[11px] text-muted-foreground">
                  浏览器预览失败（部分防盗链站点仍可能通过后端下载）
                </span>
              ) : (
                <img
                  src={trimmedUrl}
                  alt="URL 图片预览"
                  className="max-h-[160px] max-w-full object-contain rounded"
                  onError={() => setPreviewError(true)}
                />
              )}
            </div>
          )}

          {error && (
            <p className="text-xs text-destructive leading-relaxed">{error}</p>
          )}

          <DialogFooter className="gap-2 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            {canFallbackExternal && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={loading}
                onClick={handleFallbackExternal}
              >
                仅存外链继续
              </Button>
            )}
            <Button type="submit" size="sm" disabled={loading}>
              {loading && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              {mode === 'replace' ? '确认替换' : '确认导入'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
