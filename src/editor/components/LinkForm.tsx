import React, { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { normalizeLinkHref } from '../link-utils'

export interface LinkFormProps {
  initialHref?: string
  initialText?: string
  isEditing?: boolean
  onSubmit: (values: { href: string; text: string }) => void
  onCancel: () => void
  onRemove?: () => void
}

export const LinkForm: React.FC<LinkFormProps> = ({
  initialHref = '',
  initialText = '',
  isEditing = false,
  onSubmit,
  onCancel,
  onRemove,
}) => {
  const [href, setHref] = useState(initialHref)
  const [text, setText] = useState(initialText)
  const [error, setError] = useState<string | null>(null)
  const urlInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setHref(initialHref)
    setText(initialText)
    setError(null)
  }, [initialHref, initialText])

  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      urlInputRef.current?.focus()
      urlInputRef.current?.select()
    })
    return () => window.cancelAnimationFrame(id)
  }, [])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const normalized = normalizeLinkHref(href)
    if (!normalized) {
      setError('请输入有效的链接地址')
      return
    }
    setError(null)
    onSubmit({ href: normalized, text })
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
      className="w-72 space-y-2.5 text-xs"
      data-testid="link-form"
    >
      <div className="space-y-1">
        <label className="text-[11px] font-medium text-muted-foreground block">
          链接地址
        </label>
        <Input
          ref={urlInputRef}
          type="text"
          data-testid="link-url-input"
          value={href}
          onChange={(e) => {
            setHref(e.target.value)
            if (error) setError(null)
          }}
          placeholder="https://example.com"
          className="h-8 text-xs"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-medium text-muted-foreground block">
          显示文字
        </label>
        <Input
          type="text"
          data-testid="link-text-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="留空则显示链接地址"
          className="h-8 text-xs"
        />
      </div>

      {error && (
        <p className="text-[11px] text-destructive" role="alert">
          {error}
        </p>
      )}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div>
          {isEditing && onRemove && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="link-remove-btn"
              onClick={onRemove}
              className="h-7 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
            >
              取消链接
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            className="h-7 px-2.5 text-xs"
          >
            取消
          </Button>
          <Button
            type="submit"
            size="sm"
            data-testid="link-submit-btn"
            className="h-7 px-2.5 text-xs"
          >
            确定
          </Button>
        </div>
      </div>
    </form>
  )
}
