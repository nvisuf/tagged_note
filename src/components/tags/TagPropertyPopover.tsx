import React, { useRef, useEffect } from 'react'
import type { Tag, TagProperty, BlockTagValue } from '../../types/domain'

interface TagPropertyPopoverProps {
  tag: Tag
  properties: TagProperty[]
  values: BlockTagValue[]
  onUpdateValue: (propertyId: string, val: any, numMin?: number, numMax?: number) => void
  onClose: () => void
  onRemoveTag?: () => void
}

export const TagPropertyPopover: React.FC<TagPropertyPopoverProps> = ({
  tag,
  properties,
  values,
  onUpdateValue,
  onClose,
  onRemoveTag,
}) => {
  const popoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [onClose])

  const getValueForProp = (propId: string): BlockTagValue | undefined => {
    return values.find((v) => v.property_id === propId)
  }

  const parseValJson = (valJson?: string): any => {
    if (!valJson) return ''
    try {
      return JSON.parse(valJson)
    } catch {
      return valJson
    }
  }

  return (
    <div
      ref={popoverRef}
      className="absolute top-7 left-0 z-50 w-72 bg-popover text-popover-foreground rounded-xl shadow-xl border border-border p-3.5 text-xs space-y-3 animate-in fade-in zoom-in-95 duration-150"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border pb-2">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          {tag.icon && <span>{tag.icon}</span>}
          <span>{tag.name}</span>
          <span className="text-[10px] text-muted-foreground font-mono bg-muted px-1.5 py-0.5 rounded">
            {tag.id}
          </span>
        </div>
        {onRemoveTag && (
          <button
            onClick={onRemoveTag}
            className="text-[11px] text-destructive hover:underline"
          >
            移除此标签
          </button>
        )}
      </div>

      {/* Properties List */}
      <div className="space-y-2.5 max-h-60 overflow-y-auto">
        {properties.length === 0 ? (
          <div className="text-center py-3 text-muted-foreground text-[11px]">
            该标签暂无配置属性
          </div>
        ) : (
          properties.map((prop) => {
            const currentVal = getValueForProp(prop.id)
            const parsed = parseValJson(currentVal?.val_json)

            return (
              <div key={prop.id} className="space-y-1">
                <div className="flex items-center justify-between text-muted-foreground text-[11px]">
                  <span>{prop.name}</span>
                  <span className="text-[9px] text-muted-foreground/70 uppercase">{prop.type}</span>
                </div>

                {prop.type === 'range' ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      placeholder="Min"
                      defaultValue={currentVal?.val_num_min ?? ''}
                      onChange={(e) => {
                        const min = e.target.value ? parseFloat(e.target.value) : undefined
                        const max = currentVal?.val_num_max
                        onUpdateValue(
                          prop.id,
                          { type: 'range', min, max },
                          min,
                          max
                        )
                      }}
                      className="w-1/2 bg-muted/50 border border-input rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                    <span className="text-muted-foreground">-</span>
                    <input
                      type="number"
                      placeholder="Max"
                      defaultValue={currentVal?.val_num_max ?? ''}
                      onChange={(e) => {
                        const min = currentVal?.val_num_min
                        const max = e.target.value ? parseFloat(e.target.value) : undefined
                        onUpdateValue(
                          prop.id,
                          { type: 'range', min, max },
                          min,
                          max
                        )
                      }}
                      className="w-1/2 bg-muted/50 border border-input rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                ) : prop.type === 'number' ? (
                  <input
                    type="number"
                    defaultValue={parsed !== '' ? parsed : ''}
                    onChange={(e) => {
                      const num = parseFloat(e.target.value)
                      onUpdateValue(prop.id, num, num, num)
                    }}
                    className="w-full bg-muted/50 border border-input rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                ) : (
                  <input
                    type="text"
                    defaultValue={typeof parsed === 'string' ? parsed : ''}
                    onChange={(e) => onUpdateValue(prop.id, e.target.value, undefined, undefined)}
                    placeholder="输入属性值..."
                    className="w-full bg-muted/50 border border-input rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
