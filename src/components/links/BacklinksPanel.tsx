import React, { useState } from 'react'
import { Link2, ChevronDown, ChevronRight, FileText, Tag as TagIcon, Zap } from 'lucide-react'
import type { Block } from '../../types/domain'
import { Badge, Card } from '@/components/ui'

export interface BacklinkBlock extends Block {
  refType?: 'wikilink' | 'tag_ref' | 'preset_ref'
  refPropertyName?: string
  refTagName?: string
  refPresetName?: string
}

interface BacklinksPanelProps {
  currentTitle: string
  backlinkBlocks: (Block | BacklinkBlock)[]
  onNavigate?: (documentId: string, blockId: string) => void
}

export const BacklinksPanel: React.FC<BacklinksPanelProps> = ({
  currentTitle,
  backlinkBlocks,
  onNavigate,
}) => {
  const [isExpanded, setIsExpanded] = useState(true)

  if (backlinkBlocks.length === 0) {
    return null
  }

  return (
    <div className="mt-12 pt-6 border-t border-border">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="flex items-center gap-2 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors mb-3"
      >
        {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        <Link2 className="w-3.5 h-3.5 text-blue-500" />
        <span>反向引用 (Backlinks) {currentTitle ? `➔ ${currentTitle}` : ''} ({backlinkBlocks.length})</span>
      </button>

      {isExpanded && (
        <div className="space-y-2">
          {backlinkBlocks.map((b) => {
            const item = b as BacklinkBlock
            const isPresetRef = item.refType === 'preset_ref' || Boolean(item.refPresetName)

            return (
              <Card
                key={b.id}
                variant="interactive"
                onClick={() => onNavigate?.(b.document_id, b.id)}
                className="p-3 rounded-lg group"
                data-testid={`backlink-item-${b.id}`}
              >
                <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
                  <div className="flex items-center gap-1.5">
                    <FileText className="w-3 h-3" />
                    <span className="font-mono text-[10px]">{b.document_id}</span>
                  </div>
                  {isPresetRef ? (
                    <Badge
                      variant="warning"
                      size="sm"
                      data-testid="backlink-badge-preset-ref"
                    >
                      <Zap className="w-2.5 h-2.5" />
                      <span>
                        属性引用
                        {item.refPropertyName ? `: ${item.refPropertyName}` : ''}
                        {item.refPresetName ? ` (⚡${item.refPresetName})` : ''}
                      </span>
                    </Badge>
                  ) : item.refType === 'tag_ref' ? (
                    <Badge
                      variant="accent"
                      size="sm"
                      data-testid="backlink-badge-tag-ref"
                    >
                      <TagIcon className="w-2.5 h-2.5" />
                      <span>
                        属性引用
                        {item.refPropertyName ? `: ${item.refPropertyName}` : ''}
                      </span>
                    </Badge>
                  ) : (
                    <Badge
                      variant="info"
                      size="sm"
                      data-testid="backlink-badge-wikilink"
                    >
                      <Link2 className="w-2.5 h-2.5" />
                      <span>双链引用</span>
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-foreground line-clamp-2 leading-relaxed">
                  {b.content_text}
                </p>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
