import React, { useState, useEffect } from 'react'
import { Share2, ArrowRight, Trash2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import type { Tag, TagRelation } from '../../types/domain'

export interface TagRelationsSectionProps {
  selectedTag: Tag
  tags: Tag[]
  relations: TagRelation[]
  onAddRelation: (data: {
    name: string
    inverseName?: string
    targetTagId: string
    isBidirectional: boolean
  }) => void
  onDeleteRelation: (relationId: string) => void
}

export const TagRelationsSection: React.FC<TagRelationsSectionProps> = ({
  selectedTag,
  tags,
  relations,
  onAddRelation,
  onDeleteRelation,
}) => {
  const [newRelName, setNewRelName] = useState('')
  const [newRelInverse, setNewRelInverse] = useState('')
  const [newRelTargetId, setNewRelTargetId] = useState<string>('')
  const [isBidi, setIsBidi] = useState(false)

  const otherTags = tags.filter((t) => t.id !== selectedTag.id)

  useEffect(() => {
    if (!newRelTargetId || newRelTargetId === selectedTag.id) {
      if (otherTags.length > 0) {
        setNewRelTargetId(otherTags[0].id)
      } else {
        setNewRelTargetId('')
      }
    }
  }, [selectedTag.id, tags])

  const handleAdd = () => {
    if (!newRelName.trim()) return
    const targetId = newRelTargetId || (otherTags.length > 0 ? otherTags[0].id : '')
    if (!targetId) return

    onAddRelation({
      name: newRelName.trim(),
      inverseName: newRelInverse.trim() || undefined,
      targetTagId: targetId,
      isBidirectional: isBidi,
    })

    setNewRelName('')
    setNewRelInverse('')
  }

  const visibleRelations = relations.filter((r) => r.relation_name !== 'parent_category')

  return (
    <div className="space-y-3 pt-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <Share2 className="w-4 h-4 text-emerald-500" />
          <span>标签语义连线 (Knowledge Graph Relations)</span>
        </h3>
      </div>

      <div className="p-3 bg-muted/30 border border-border rounded-lg space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <input
            type="text"
            value={newRelName}
            onChange={(e) => setNewRelName(e.target.value)}
            placeholder="关系名称 (如: 弟弟, 宿敌)..."
            className="h-8 px-2.5 bg-background border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <input
            type="text"
            value={newRelInverse}
            onChange={(e) => setNewRelInverse(e.target.value)}
            placeholder="反向关系 (如: 哥哥)..."
            className="h-8 px-2.5 bg-background border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <select
            value={newRelTargetId}
            onChange={(e) => setNewRelTargetId(e.target.value)}
            className="h-8 px-2 bg-background border border-input rounded text-xs focus:outline-none"
          >
            {otherTags.map((t) => (
              <option key={t.id} value={t.id}>
                ➔ 目标标签: {t.name}
              </option>
            ))}
          </select>
          <Button size="sm" onClick={handleAdd} className="h-8 text-xs">
            添加关系连线
          </Button>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={isBidi}
              onChange={(e) => setIsBidi(e.target.checked)}
              className="rounded border-border text-primary"
            />
            <span>双向对称关系（如：好友、宿敌、双胞胎）</span>
          </label>
        </div>

        {/* Existing relations list */}
        <div className="space-y-1.5 pt-1">
          {visibleRelations.length === 0 ? (
            <div className="text-xs text-muted-foreground py-2 text-center">
              暂无与其它标签建立关系连线
            </div>
          ) : (
            visibleRelations.map((r, idx) => {
              const targetTag = tags.find((t) => t.id === r.target_tag_id)
              if (!targetTag) return null
              return (
                <div
                  key={`${r.id}-${r.relation_name}-${r.target_tag_id}-${idx}`}
                  className="group flex items-center justify-between px-3 py-2 bg-background border border-border rounded-lg text-xs hover:border-muted-foreground/30 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-emerald-500">{selectedTag.name}</span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 font-medium text-[11px] border border-emerald-500/20">
                      {r.relation_name}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
                    <span className="font-semibold text-foreground">
                      {targetTag?.name || r.target_tag_id}
                    </span>
                    {r.inverse_name && (
                      <span className="text-[10px] text-muted-foreground">
                        (反向: {r.inverse_name})
                      </span>
                    )}
                  </div>

                  <button
                    onClick={() => onDeleteRelation(r.id)}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-opacity"
                    title="删除此关系连线"
                    data-testid={`delete-rel-${r.id}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

