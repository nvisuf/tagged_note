import React, { useRef, useEffect, useLayoutEffect } from 'react'
import { DragHandle } from './components/DragHandle'
import type { Block } from '../types/domain'

interface BlockEditorItemProps {
  block: Block
  tags?: string[]
  isSelected: boolean
  onSelectToggle: () => void
  onChange: (updates: Partial<Block>) => void
  onSplit: (offset: number) => void
  onMergeWithPrevious: () => void
  onAddBelow: () => void
  onDelete: () => void
  onOpenTagMenu?: () => void
  onTagClick?: (tagId: string) => void
  autoFocus?: boolean
}

export const BlockEditorItem: React.FC<BlockEditorItemProps> = ({
  block,
  tags = [],
  isSelected,
  onSelectToggle,
  onChange,
  onSplit,
  onMergeWithPrevious,
  onAddBelow,
  onDelete,
  onOpenTagMenu,
  onTagClick,
  autoFocus,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Adjust textarea height automatically to fit multi-line content, font sizes, and type changes
  const adjustHeight = () => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`
      textareaRef.current.scrollTop = 0
    }
  }

  useLayoutEffect(() => {
    adjustHeight()
  }, [block.content_text, block.type])

  useEffect(() => {
    const handleResize = () => adjustHeight()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  useEffect(() => {
    if (autoFocus && textareaRef.current) {
      textareaRef.current.focus()
    }
  }, [autoFocus])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Shift+Enter: normal soft newline within the same block (preserved)
    if (e.key === 'Enter' && e.shiftKey) {
      return // allow native newline
    }

    // Normal Enter: split block!
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      const cursor = e.currentTarget.selectionStart
      onSplit(cursor)
      return
    }

    // Backspace at position 0: if empty heading/checklist, switch back to normal paragraph; otherwise merge!
    if (e.key === 'Backspace' && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
      if (block.type !== 'paragraph' && block.content_text === '') {
        e.preventDefault()
        onChange({ type: 'paragraph' })
        return
      }
      e.preventDefault()
      onMergeWithPrevious()
      return
    }
  }

  const getTypeStyle = (type: string) => {
    switch (type) {
      case 'heading1':
        return 'text-2xl font-bold tracking-tight text-foreground py-1 leading-snug min-h-[2.5rem]'
      case 'heading2':
        return 'text-xl font-semibold tracking-tight text-foreground py-0.5 leading-snug min-h-[2.25rem]'
      case 'heading3':
        return 'text-lg font-medium text-foreground py-0.5 leading-normal min-h-[2rem]'
      case 'checklist':
        return 'text-sm text-foreground leading-relaxed min-h-[1.5rem]'
      default:
        return 'text-sm text-foreground leading-relaxed min-h-[1.5rem]'
    }
  }

  const isChecked = block.type === 'checklist' && block.content_json.includes('"checked":true')

  const toggleCheck = () => {
    const nextChecked = !isChecked
    onChange({
      content_json: JSON.stringify({ checked: nextChecked }),
    })
  }

  return (
    <div
      data-testid={`block-${block.id}`}
      className={`group relative flex items-start gap-2 py-1 px-2 rounded-md transition-colors ${
        isSelected ? 'bg-primary/5 ring-1 ring-primary/20' : 'hover:bg-muted/30'
      }`}
    >
      {/* Block selection checkbox on left */}
      <input
        type="checkbox"
        checked={isSelected}
        onChange={onSelectToggle}
        className={`w-3.5 h-3.5 rounded border-border text-primary focus:ring-0 opacity-0 group-hover:opacity-60 checked:opacity-100 transition-opacity cursor-pointer shrink-0 ${
          block.type === 'heading1' ? 'mt-2.5' : block.type === 'heading2' ? 'mt-2' : 'mt-1.5'
        }`}
        title="选择此块"
      />

      {/* Drag & Action Handle */}
      <div className={`shrink-0 ${
        block.type === 'heading1' ? 'mt-1.5' : block.type === 'heading2' ? 'mt-1' : 'mt-0.5'
      }`}>
        <DragHandle
          onAddBelow={onAddBelow}
          onDelete={onDelete}
          onTypeChange={(type) => onChange({ type })}
          onOpenTagMenu={onOpenTagMenu}
        />
      </div>

      {/* Block Content Container */}
      <div className="flex-1 min-w-0">
        {/* Block Header Tags (as planned for testing and metadata) */}
        {tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 mb-1 select-none">
            {tags.map((tagId) => (
              <span
                key={tagId}
                onClick={() => onTagClick?.(tagId)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-500/10 text-blue-500 hover:bg-blue-500/20 border border-blue-500/20 cursor-pointer transition-colors"
              >
                <span>{tagId}</span>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-start gap-2">
          {block.type === 'checklist' && (
            <input
              type="checkbox"
              checked={isChecked}
              onChange={toggleCheck}
              className="mt-1 w-4 h-4 rounded border-border text-primary cursor-pointer shrink-0"
            />
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={block.content_text}
            onChange={(e) => {
              const text = e.target.value

              // Optional markdown prefix conversion at beginning of empty paragraph
              if (block.type === 'paragraph') {
                if (text === '# ') {
                  onChange({
                    type: 'heading1',
                    content_text: '',
                    content_json: JSON.stringify({ type: 'doc', content: [] }),
                  })
                  return
                }
                if (text === '## ') {
                  onChange({
                    type: 'heading2',
                    content_text: '',
                    content_json: JSON.stringify({ type: 'doc', content: [] }),
                  })
                  return
                }
                if (text === '### ') {
                  onChange({
                    type: 'heading3',
                    content_text: '',
                    content_json: JSON.stringify({ type: 'doc', content: [] }),
                  })
                  return
                }
                if (text === '[] ' || text === '- [ ] ') {
                  onChange({
                    type: 'checklist',
                    content_text: '',
                    content_json: JSON.stringify({ type: 'doc', content: [], checked: false }),
                  })
                  return
                }
              }

              onChange({
                content_text: text,
                content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text }] }),
              })
            }}
            onKeyDown={handleKeyDown}
            placeholder={block.type.startsWith('heading') ? '输入标题...' : '输入文字，按 Enter 换块，输入 # 打标...'}
            className={`w-full bg-transparent resize-none border-none outline-none overflow-hidden placeholder:text-muted-foreground/50 ${getTypeStyle(
              block.type
            )} ${isChecked ? 'line-through text-muted-foreground' : ''}`}
          />
        </div>
      </div>
    </div>
  )
}
