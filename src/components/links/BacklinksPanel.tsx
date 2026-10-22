import React, { useState } from 'react'
import { Link2, ChevronDown, ChevronRight, FileText } from 'lucide-react'
import type { Block } from '../../types/domain'

interface BacklinksPanelProps {
  currentTitle: string
  backlinkBlocks: Block[]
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
          {backlinkBlocks.map((b) => (
            <div
              key={b.id}
              onClick={() => onNavigate?.(b.document_id, b.id)}
              className="p-3 bg-card border border-border rounded-lg hover:border-primary/40 hover:bg-muted/40 transition-all cursor-pointer group"
            >
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground mb-1">
                <FileText className="w-3 h-3" />
                <span className="font-mono text-[10px]">{b.document_id}</span>
              </div>
              <p className="text-xs text-foreground line-clamp-2 leading-relaxed">
                {b.content_text}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
