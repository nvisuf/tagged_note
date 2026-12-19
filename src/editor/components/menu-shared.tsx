import React from 'react'
import type { Editor } from '@tiptap/core'
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'

export function liftOutOfLists(editor: Editor): void {
  let maxDepth = 10
  while (
    maxDepth-- > 0 &&
    (editor.commands.liftListItem('listItem') || editor.commands.liftListItem('taskItem'))
  ) {
    // 循环直到完全脱离列表
  }
}

export function promptBlockMathLatex(): string | null {
  const latex = window.prompt('输入块级 LaTeX 公式', '\\sum_{i=1}^{n} x_i = X')
  const trimmed = latex?.trim()
  return trimmed ? trimmed : null
}

const BLOCK_CONVERT_ITEMS: Array<{
  label: string
  run: (editor: Editor) => void
  keepBlockquote?: boolean
}> = [
  { label: '正文 (Text)', run: (ed) => ed.chain().focus().setParagraph().run() },
  { label: '标题 1 (H1)', run: (ed) => ed.chain().focus().setHeading({ level: 1 }).run() },
  { label: '标题 2 (H2)', run: (ed) => ed.chain().focus().setHeading({ level: 2 }).run() },
  { label: '无序列表', run: (ed) => ed.chain().focus().toggleBulletList().run() },
  { label: '有序列表', run: (ed) => ed.chain().focus().toggleOrderedList().run() },
  { label: '待办清单 (Check list)', run: (ed) => ed.chain().focus().toggleTaskList().run() },
  {
    label: '引用块',
    run: (ed) => ed.chain().focus().toggleBlockquote().run(),
    keepBlockquote: true,
  },
  { label: '代码块', run: (ed) => ed.chain().focus().toggleCodeBlock().run() },
]

export const BlockConvertSubmenu: React.FC<{
  label: string
  editor: Editor
  onRun: (fn: () => void, options?: { keepBlockquote?: boolean }) => void
}> = ({ label, editor, onRun }) => (
  <DropdownMenuSub>
    <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
    <DropdownMenuSubContent>
      {BLOCK_CONVERT_ITEMS.map((item) => (
        <DropdownMenuItem
          key={item.label}
          onSelect={() =>
            onRun(
              () => item.run(editor),
              item.keepBlockquote ? { keepBlockquote: true } : undefined
            )
          }
        >
          {item.label}
        </DropdownMenuItem>
      ))}
    </DropdownMenuSubContent>
  </DropdownMenuSub>
)
