import React, { useRef } from 'react'
import type { Editor } from '@tiptap/core'
import {
  Heading1,
  Heading2,
  Heading3,
  Bold,
  Italic,
  Strikethrough,
  Code,
  List,
  ListOrdered,
  Quote,
  Undo2,
  Redo2,
  Split,
  Image as ImageIcon,
} from 'lucide-react'
import { splitBlockContainerAtSelection } from './commands'
import { Button, Separator } from '@/components/ui'

export interface FormattingToolbarProps {
  editor: Editor
}

export const FormattingToolbar: React.FC<FormattingToolbarProps> = ({ editor }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const handleInsertImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : ''
      if (src) {
        editor
          .chain()
          .focus()
          .insertContent({ type: 'image', attrs: { src, alt: file.name, mediaType: 'image' } })
          .run()
      }
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1 p-1.5 bg-card border border-border rounded-lg shadow-sm">
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('heading', { level: 1 }) ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="一级标题 (H1 / # )"
      >
        <Heading1 className="w-4 h-4 text-blue-500" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('heading', { level: 2 }) ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="二级标题 (H2 / ## )"
      >
        <Heading2 className="w-4 h-4 text-blue-400" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('heading', { level: 3 }) ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="三级标题 (H3 / ### )"
      >
        <Heading3 className="w-4 h-4 text-blue-300" />
      </button>

      <Separator orientation="vertical" className="mx-1" />

      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBold().run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('bold') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="加粗 (Ctrl+B)"
      >
        <Bold className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleItalic().run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('italic') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="斜体 (Ctrl+I)"
      >
        <Italic className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleStrike().run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('strike') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="删除线"
      >
        <Strikethrough className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleCode().run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('code') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="行内代码"
      >
        <Code className="w-4 h-4 text-amber-500" />
      </button>

      <Separator orientation="vertical" className="mx-1" />

      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBulletList().run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('bulletList') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="无序列表 (- )"
      >
        <List className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('orderedList') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="有序列表 (1. )"
      >
        <ListOrdered className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
        className={`p-1.5 rounded hover:bg-accent text-xs ${
          editor.isActive('blockquote') ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
        }`}
        title="引用块 (> )"
      >
        <Quote className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="p-1.5 rounded hover:bg-accent text-muted-foreground text-xs"
        title="插入图片"
      >
        <ImageIcon className="w-4 h-4 text-emerald-500" />
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleInsertImageFile}
        className="hidden"
      />

      <Separator orientation="vertical" className="mx-1" />

      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => splitBlockContainerAtSelection(editor)}
        className="gap-1 px-2 py-1 h-auto text-muted-foreground"
        title="在光标处拆出新的独立 Block (Ctrl+Enter)"
      >
        <Split className="w-3.5 h-3.5 text-violet-400" />
        <span>拆块</span>
      </Button>

      <Separator orientation="vertical" className="mx-1" />

      <button
        type="button"
        onClick={() => editor.chain().focus().undo().run()}
        disabled={!editor.can().undo()}
        className="p-1.5 rounded hover:bg-accent text-muted-foreground disabled:opacity-40 text-xs"
        title="撤销 (Ctrl+Z)"
      >
        <Undo2 className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().redo().run()}
        disabled={!editor.can().redo()}
        className="p-1.5 rounded hover:bg-accent text-muted-foreground disabled:opacity-40 text-xs"
        title="重做 (Ctrl+Y)"
      >
        <Redo2 className="w-4 h-4" />
      </button>
    </div>
  )
}
