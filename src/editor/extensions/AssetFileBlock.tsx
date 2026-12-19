import React from 'react'
import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { Box, ExternalLink, File, FileText, Film, FolderSearch, Music } from 'lucide-react'
import { useBoxEditorContext } from '../components/BoxEditorContext'

function formatFileSize(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function getAssetKindIcon(assetKind?: string) {
  switch (assetKind) {
    case 'video':
      return <Film className="w-4 h-4 text-sky-500 shrink-0" />
    case 'audio':
      return <Music className="w-4 h-4 text-amber-500 shrink-0" />
    case 'document':
      return <FileText className="w-4 h-4 text-emerald-500 shrink-0" />
    case 'model_3d':
      return <Box className="w-4 h-4 text-violet-500 shrink-0" />
    default:
      return <File className="w-4 h-4 text-muted-foreground shrink-0" />
  }
}

const AssetFileNodeView: React.FC<NodeViewProps> = ({ node, selected }) => {
  const ctx = useBoxEditorContext()
  const assetId = typeof node.attrs.assetId === 'string' ? node.attrs.assetId : ''
  const name = typeof node.attrs.name === 'string' && node.attrs.name ? node.attrs.name : '未命名文件'
  const ext = typeof node.attrs.ext === 'string' ? node.attrs.ext.toUpperCase() : ''
  const sizeLabel = formatFileSize(
    typeof node.attrs.sizeBytes === 'number' ? node.attrs.sizeBytes : null
  )
  const assetKind = typeof node.attrs.assetKind === 'string' ? node.attrs.assetKind : 'other'
  const src = typeof node.attrs.src === 'string' ? node.attrs.src : ''

  return (
    <NodeViewWrapper
      data-asset-file="true"
      data-asset-id={assetId || undefined}
      contentEditable={false}
      className="my-1.5 select-none"
    >
      <div
        className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border bg-muted/40 hover:bg-muted/60 transition-colors ${
          selected ? 'border-primary/70 ring-1 ring-primary/30' : 'border-border/80'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {getAssetKindIcon(assetKind)}
          <div className="min-w-0">
            <div className="text-xs font-medium text-foreground truncate">{name}</div>
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
              {ext && <span className="font-mono uppercase px-1 py-0.2 rounded bg-background/80 border border-border/60">{ext}</span>}
              {sizeLabel && <span>{sizeLabel}</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {src && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                window.open(src, '_blank', 'noopener,noreferrer')
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              title="打开文件"
            >
              <ExternalLink className="w-3 h-3" />
              <span>打开</span>
            </button>
          )}
          {assetId && ctx.onOpenAssetById && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                ctx.onOpenAssetById?.(assetId)
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-cyan-500 hover:bg-cyan-500/10 transition-colors"
              title="在素材库定位"
            >
              <FolderSearch className="w-3 h-3" />
              <span>定位</span>
            </button>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  )
}

export const AssetFileBlock = Node.create({
  name: 'assetFile',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      assetId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-asset-id') || null,
        renderHTML: (attrs) => (attrs.assetId ? { 'data-asset-id': String(attrs.assetId) } : {}),
      },
      name: {
        default: '未命名文件',
        parseHTML: (el) => el.getAttribute('data-name') || el.textContent || '未命名文件',
        renderHTML: (attrs) => (attrs.name ? { 'data-name': String(attrs.name) } : {}),
      },
      ext: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-ext') || '',
        renderHTML: (attrs) => (attrs.ext ? { 'data-ext': String(attrs.ext) } : {}),
      },
      mimeType: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-mime-type') || '',
        renderHTML: (attrs) => (attrs.mimeType ? { 'data-mime-type': String(attrs.mimeType) } : {}),
      },
      sizeBytes: {
        default: null,
        parseHTML: (el) => {
          const v = el.getAttribute('data-size-bytes')
          const n = v ? Number(v) : NaN
          return Number.isFinite(n) ? n : null
        },
        renderHTML: (attrs) =>
          typeof attrs.sizeBytes === 'number' && Number.isFinite(attrs.sizeBytes)
            ? { 'data-size-bytes': String(attrs.sizeBytes) }
            : {},
      },
      assetKind: {
        default: 'other',
        parseHTML: (el) => el.getAttribute('data-asset-kind') || 'other',
        renderHTML: (attrs) =>
          attrs.assetKind ? { 'data-asset-kind': String(attrs.assetKind) } : {},
      },
      src: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-src') || '',
        renderHTML: (attrs) => (attrs.src ? { 'data-src': String(attrs.src) } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-asset-file="true"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-asset-file': 'true' }),
      String(HTMLAttributes['data-name'] || '附件文件'),
    ]
  },

  addNodeView() {
    return ReactNodeViewRenderer(AssetFileNodeView)
  },
})
