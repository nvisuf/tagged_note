import React, { useEffect, useState } from 'react'
import { FileText, Folder as FolderIcon, Image as ImageIcon, Layers } from 'lucide-react'
import { Badge, Card } from '@/components/ui'
import type { Block, EntityType, TagPreset } from '../../types/domain'
import type { EntityQueryResult, QueryRepository } from '../../db/repositories/query-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'

export interface EntityQueryTabProps {
  mode: 'tag' | 'preset'
  tagId?: string
  preset?: TagPreset
  queryRepo?: MaybeAsyncRepo<QueryRepository>
  onNavigateToDocument?: (documentId: string, blockId?: string) => void
  onOpenAssetById?: (assetId: string) => void
}

const ENTITY_OPTIONS: Array<{ type: EntityType; label: string }> = [
  { type: 'block', label: '内容块' },
  { type: 'document', label: '文档' },
  { type: 'folder', label: '文件夹' },
  { type: 'asset', label: '素材' },
]

export const EntityQueryTab: React.FC<EntityQueryTabProps> = ({
  mode,
  tagId,
  preset,
  queryRepo,
  onNavigateToDocument,
  onOpenAssetById,
}) => {
  const [includeDescendants, setIncludeDescendants] = useState(true)
  const [selectedTypes, setSelectedTypes] = useState<EntityType[]>(['block', 'document', 'asset'])
  const [tagResults, setTagResults] = useState<EntityQueryResult[]>([])
  const [presetBlocks, setPresetBlocks] = useState<Block[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!queryRepo) return
    let cancelled = false
    setLoading(true)

    const run = async () => {
      if (mode === 'tag' && tagId) {
        const rows = await Promise.resolve(
          queryRepo.queryEntities({
            tagId,
            includeTagDescendants: includeDescendants,
            entityTypes: selectedTypes.length > 0 ? selectedTypes : ['block'],
          })
        )
        if (!cancelled) setTagResults(rows)
      } else if (mode === 'preset' && preset) {
        const blocks = await Promise.resolve(
          queryRepo.queryBlocksByPreset(preset, undefined, { includeDescendants })
        )
        if (!cancelled) setPresetBlocks(blocks)
      }
    }

    run()
      .catch(() => {
        if (!cancelled) {
          setTagResults([])
          setPresetBlocks([])
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [queryRepo, mode, tagId, preset, includeDescendants, selectedTypes])

  const toggleType = (type: EntityType) => {
    setSelectedTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    )
  }

  const renderIcon = (et: EntityType) => {
    if (et === 'document') return <FileText className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
    if (et === 'folder') return <FolderIcon className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
    if (et === 'asset') return <ImageIcon className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
    return <Layers className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
  }

  if (!queryRepo) {
    return (
      <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
        当前环境未挂载查询引擎
      </div>
    )
  }

  return (
    <div className="space-y-3" data-testid="entity-query-tab">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-border bg-secondary/40 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeDescendants}
            onChange={(e) => setIncludeDescendants(e.target.checked)}
            className="accent-primary"
          />
          <span>{mode === 'preset' ? '包含后代标签穿透（同共享属性）' : '包含后代标签'}</span>
        </label>

        {mode === 'tag' && (
          <div className="flex flex-wrap items-center gap-1">
            {ENTITY_OPTIONS.map((opt) => {
              const active = selectedTypes.includes(opt.type)
              return (
                <button
                  key={opt.type}
                  type="button"
                  onClick={() => toggleType(opt.type)}
                  className={`px-2 py-1 rounded-md border text-xs cursor-pointer transition ${
                    active
                      ? 'border-primary bg-primary/15 text-foreground font-medium'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {loading ? (
        <div className="py-8 text-center text-xs text-muted-foreground">正在检索...</div>
      ) : mode === 'tag' ? (
        tagResults.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
            暂无匹配的引用内容
          </div>
        ) : (
          <div className="space-y-2">
            {tagResults.map((item) => (
              <Card
                key={`${item.entityType}:${item.entityId}`}
                className="p-3 hover:border-primary/60 transition cursor-pointer"
                onClick={() => {
                  if (item.entityType === 'document') {
                    onNavigateToDocument?.(item.entityId)
                  } else if (item.entityType === 'block' && item.documentId) {
                    onNavigateToDocument?.(item.documentId, item.entityId)
                  } else if (item.entityType === 'asset') {
                    onOpenAssetById?.(item.entityId)
                  }
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {renderIcon(item.entityType)}
                    <span className="text-xs font-medium text-foreground truncate">
                      {item.title || item.entityId}
                    </span>
                  </div>
                  <Badge variant="muted" size="sm" className="shrink-0">
                    {item.entityType}
                  </Badge>
                </div>
                {item.subtitle && (
                  <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2">
                    {item.subtitle}
                  </p>
                )}
              </Card>
            ))}
          </div>
        )
      ) : presetBlocks.length === 0 ? (
        <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
          暂无匹配此预设的内容块
        </div>
      ) : (
        <div className="space-y-2">
          {presetBlocks.map((block) => (
            <Card
              key={block.id}
              data-testid={`preset-query-block-${block.id}`}
              className="p-3 hover:border-primary/60 transition cursor-pointer"
              onClick={() => onNavigateToDocument?.(block.document_id, block.id)}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Layers className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span className="text-xs font-medium text-foreground truncate">
                    {block.content_text || '(空白内容块)'}
                  </span>
                </div>
                <span className="text-[11px] text-muted-foreground font-mono shrink-0">
                  {new Date(block.updated_at).toISOString().slice(0, 10)}
                </span>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
