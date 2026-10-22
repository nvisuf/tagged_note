import React, { useState } from 'react'
import { TagPropertyPopover } from './TagPropertyPopover'
import type { Tag, TagProperty, BlockTagValue } from '../../types/domain'

interface TagBadgeProps {
  tag: Tag
  properties?: TagProperty[]
  values?: BlockTagValue[]
  onUpdateValue?: (propertyId: string, rawVal: any, numMin?: number, numMax?: number) => void
  onRemove?: () => void
}

export const TagBadge: React.FC<TagBadgeProps> = ({
  tag,
  properties = [],
  values = [],
  onUpdateValue,
  onRemove,
}) => {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <div className="relative inline-block select-none">
      <button
        data-testid={`tag-badge-${tag.id}`}
        onClick={() => setIsOpen(!isOpen)}
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-blue-500/10 text-blue-500 hover:bg-blue-500/20 border border-blue-500/30 transition-all cursor-pointer"
        style={tag.color ? { color: tag.color, borderColor: `${tag.color}40`, backgroundColor: `${tag.color}15` } : undefined}
      >
        <span className="opacity-60">#</span>
        {tag.icon && <span>{tag.icon}</span>}
        <span>{tag.name}</span>
      </button>

      {isOpen && (
        <TagPropertyPopover
          tag={tag}
          properties={properties}
          values={values}
          onUpdateValue={(propId, val, numMin, numMax) => {
            onUpdateValue?.(propId, val, numMin, numMax)
          }}
          onClose={() => setIsOpen(false)}
          onRemoveTag={onRemove}
        />
      )}
    </div>
  )
}
