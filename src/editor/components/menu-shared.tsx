import React, { useId } from 'react'
import type { Editor } from '@tiptap/core'
import {
  ArrowRightLeft,
  Box,
  Code2,
  Globe,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Image as ImageIcon,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  PaintBucket,
  Pilcrow,
  PlusSquare,
  Quote,
  Sigma,
  Table,
  Upload,
} from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import type { BatchConvertTarget } from '../extensions/MultiSelect'

export const GradientPaintBucketIcon: React.FC<{ className?: string }> = ({ className }) => {
  const rawId = useId()
  const gradientId = `paint-bucket-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  return (
    <PaintBucket className={className} stroke={`url(#${gradientId})`} strokeWidth={2.2}>
      <defs>
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="2" y1="2" x2="22" y2="22">
          <stop offset="0%" stopColor="#ec4899" />
          <stop offset="35%" stopColor="#f59e0b" />
          <stop offset="70%" stopColor="#06b6d4" />
          <stop offset="100%" stopColor="#6366f1" />
        </linearGradient>
      </defs>
    </PaintBucket>
  )
}

export const OPEN_BLOCK_MENU_EVENT = 'tiptap:open-block-menu'
export const OPEN_BOX_MENU_EVENT = 'tiptap:open-box-menu'

export interface OpenBlockMenuDetail {
  pos: number
  anchor: { x: number; y: number }
}

export interface OpenBoxMenuDetail {
  boxPos: number
}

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

export const HEADING_LEVELS: Array<{
  level: 1 | 2 | 3 | 4
  target: 'h1' | 'h2' | 'h3' | 'h4'
  label: string
  shortcut: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { level: 1, target: 'h1', label: '标题 1', shortcut: '# ', icon: Heading1 },
  { level: 2, target: 'h2', label: '标题 2', shortcut: '## ', icon: Heading2 },
  { level: 3, target: 'h3', label: '标题 3', shortcut: '### ', icon: Heading3 },
  { level: 4, target: 'h4', label: '标题 4', shortcut: '#### ', icon: Heading4 },
]

export function buildTableNodeJSON(rows = 3, cols = 3): Record<string, unknown> {
  return {
    type: 'table',
    content: Array.from({ length: rows }, (_, rowIndex) => ({
      type: 'tableRow',
      content: Array.from({ length: cols }, () => ({
        type: rowIndex === 0 ? 'tableHeader' : 'tableCell',
        content: [{ type: 'paragraph' }],
      })),
    })),
  }
}

const NON_HEADING_CONVERT_ITEMS: Array<{
  target: Exclude<BatchConvertTarget, 'h1' | 'h2' | 'h3' | 'h4'>
  label: string
  shortcut: string
  icon: React.ComponentType<{ className?: string }>
  iconClassName?: string
  run: (editor: Editor) => void
  keepBlockquote?: boolean
}> = [
  {
    target: 'bulletList',
    label: '无序列表',
    shortcut: '- ',
    icon: List,
    run: (ed) => ed.chain().focus().toggleBulletList().run(),
  },
  {
    target: 'orderedList',
    label: '有序列表',
    shortcut: '1. ',
    icon: ListOrdered,
    run: (ed) => ed.chain().focus().toggleOrderedList().run(),
  },
  {
    target: 'taskList',
    label: '待办清单',
    shortcut: '[ ] ',
    icon: ListTodo,
    iconClassName: 'text-emerald-500',
    run: (ed) => ed.chain().focus().toggleTaskList().run(),
  },
  {
    target: 'blockquote',
    label: '引用块',
    shortcut: '> ',
    icon: Quote,
    iconClassName: 'text-amber-500',
    run: (ed) => ed.chain().focus().toggleBlockquote().run(),
    keepBlockquote: true,
  },
  {
    target: 'codeBlock',
    label: '代码块',
    shortcut: '```',
    icon: Code2,
    iconClassName: 'text-sky-500',
    run: (ed) => ed.chain().focus().toggleCodeBlock().run(),
  },
]

export const BlockConvertSubmenu: React.FC<{
  label: string
  editor: Editor
  onRun: (fn: () => void, options?: { keepBlockquote?: boolean }) => void
}> = ({ label, editor, onRun }) => (
  <DropdownMenuSub>
    <DropdownMenuSubTrigger>
      <ArrowRightLeft className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
      <span>{label}</span>
    </DropdownMenuSubTrigger>
    <DropdownMenuSubContent className="w-48">
      <DropdownMenuItem
        onSelect={() => onRun(() => editor.chain().focus().setParagraph().run())}
      >
        <Pilcrow className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
        <span>正文</span>
        <DropdownMenuShortcut>Ctrl+Alt+0</DropdownMenuShortcut>
      </DropdownMenuItem>

      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Heading className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
          <span>标题</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-40">
          {HEADING_LEVELS.map(({ level, label: hLabel, shortcut, icon: Icon }) => (
            <DropdownMenuItem
              key={level}
              onSelect={() => onRun(() => editor.chain().focus().setHeading({ level }).run())}
            >
              <Icon className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
              <span>{hLabel}</span>
              <DropdownMenuShortcut>{shortcut.trim()}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>

      {NON_HEADING_CONVERT_ITEMS.map(
        ({ target, label: itemLabel, shortcut, icon: Icon, iconClassName, run, keepBlockquote }) => (
          <DropdownMenuItem
            key={target}
            onSelect={() =>
              onRun(
                () => run(editor),
                keepBlockquote ? { keepBlockquote: true } : undefined
              )
            }
          >
            <Icon className={`w-3.5 h-3.5 mr-2 ${iconClassName ?? 'text-muted-foreground'}`} />
            <span>{itemLabel}</span>
            <DropdownMenuShortcut>{shortcut.trim()}</DropdownMenuShortcut>
          </DropdownMenuItem>
        )
      )}
    </DropdownMenuSubContent>
  </DropdownMenuSub>
)

export const BatchConvertSubmenu: React.FC<{
  label?: string
  onSelectTarget: (target: BatchConvertTarget) => void
}> = ({ label = '批量转换为', onSelectTarget }) => (
  <DropdownMenuSub>
    <DropdownMenuSubTrigger>
      <ArrowRightLeft className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
      <span>{label}</span>
    </DropdownMenuSubTrigger>
    <DropdownMenuSubContent className="w-48">
      <DropdownMenuItem onSelect={() => onSelectTarget('paragraph')}>
        <Pilcrow className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
        <span>正文</span>
        <DropdownMenuShortcut>Ctrl+Alt+0</DropdownMenuShortcut>
      </DropdownMenuItem>

      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Heading className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
          <span>标题</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-40">
          {HEADING_LEVELS.map(({ target, label: hLabel, shortcut, icon: Icon }) => (
            <DropdownMenuItem key={target} onSelect={() => onSelectTarget(target)}>
              <Icon className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
              <span>{hLabel}</span>
              <DropdownMenuShortcut>{shortcut.trim()}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>

      {NON_HEADING_CONVERT_ITEMS.map(
        ({ target, label: itemLabel, shortcut, icon: Icon, iconClassName }) => (
          <DropdownMenuItem key={target} onSelect={() => onSelectTarget(target)}>
            <Icon className={`w-3.5 h-3.5 mr-2 ${iconClassName ?? 'text-muted-foreground'}`} />
            <span>{itemLabel}</span>
            <DropdownMenuShortcut>{shortcut.trim()}</DropdownMenuShortcut>
          </DropdownMenuItem>
        )
      )}
    </DropdownMenuSubContent>
  </DropdownMenuSub>
)

export const InsertBlockSubmenu: React.FC<{
  editor: Editor
  onInsertNode: (content: Record<string, unknown>) => void
  onInsertImage: () => void
  onInsertImageFromUrl?: () => void
  onInsertBlockMath?: () => void
  onInsertNestedBox?: () => void
}> = ({
  editor,
  onInsertNode,
  onInsertImage,
  onInsertImageFromUrl,
  onInsertBlockMath,
  onInsertNestedBox,
}) => {
  const hasBlockMath = Boolean(editor.schema.nodes.blockMath)
  const hasTable = Boolean(editor.schema.nodes.table)
  const hasHorizontalRule = Boolean(editor.schema.nodes.horizontalRule)
  const hasMultipleImageSources = Boolean(onInsertImageFromUrl)

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <PlusSquare className="w-3.5 h-3.5 mr-2 text-emerald-500" />
        <span>新建块</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-52">
        <DropdownMenuItem onSelect={() => onInsertNode({ type: 'paragraph' })}>
          <Pilcrow className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
          <span>正文</span>
          <DropdownMenuShortcut>Enter</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Heading className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
            <span>标题</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-40">
            {HEADING_LEVELS.map(({ level, label: hLabel, shortcut, icon: Icon }) => (
              <DropdownMenuItem
                key={level}
                onSelect={() => onInsertNode({ type: 'heading', attrs: { level } })}
              >
                <Icon className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                <span>{hLabel}</span>
                <DropdownMenuShortcut>{shortcut.trim()}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuItem
          onSelect={() =>
            onInsertNode({
              type: 'bulletList',
              content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }],
            })
          }
        >
          <List className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
          <span>无序列表</span>
          <DropdownMenuShortcut>-</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuItem
          onSelect={() =>
            onInsertNode({
              type: 'orderedList',
              content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }],
            })
          }
        >
          <ListOrdered className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
          <span>有序列表</span>
          <DropdownMenuShortcut>1.</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuItem
          onSelect={() =>
            onInsertNode({
              type: 'taskList',
              content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] }],
            })
          }
        >
          <ListTodo className="w-3.5 h-3.5 mr-2 text-emerald-500" />
          <span>待办清单</span>
          <DropdownMenuShortcut>[ ]</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuItem
          onSelect={() =>
            onInsertNode({
              type: 'blockquote',
              content: [{ type: 'paragraph' }],
            })
          }
        >
          <Quote className="w-3.5 h-3.5 mr-2 text-amber-500" />
          <span>引用块</span>
          <DropdownMenuShortcut>&gt;</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuItem onSelect={() => onInsertNode({ type: 'codeBlock' })}>
          <Code2 className="w-3.5 h-3.5 mr-2 text-sky-500" />
          <span>代码块</span>
          <DropdownMenuShortcut>```</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        {hasMultipleImageSources ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ImageIcon className="w-3.5 h-3.5 mr-2 text-sky-500" />
              <span>图片</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-44">
              <DropdownMenuItem onSelect={onInsertImage}>
                <Upload className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                <span>从本机上传</span>
              </DropdownMenuItem>
              {onInsertImageFromUrl && (
                <DropdownMenuItem onSelect={onInsertImageFromUrl}>
                  <Globe className="w-3.5 h-3.5 mr-2 text-sky-500" />
                  <span>从 URL 导入</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : (
          <DropdownMenuItem onSelect={onInsertImage}>
            <ImageIcon className="w-3.5 h-3.5 mr-2 text-sky-500" />
            <span>图片</span>
          </DropdownMenuItem>
        )}

        {hasBlockMath && onInsertBlockMath && (
          <DropdownMenuItem onSelect={onInsertBlockMath}>
            <Sigma className="w-3.5 h-3.5 mr-2 text-fuchsia-500" />
            <span>块公式</span>
            <DropdownMenuShortcut>$$...$$</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}

        {hasTable && (
          <DropdownMenuItem onSelect={() => onInsertNode(buildTableNodeJSON(3, 3))}>
            <Table className="w-3.5 h-3.5 mr-2 text-teal-500" />
            <span>表格 (3×3)</span>
          </DropdownMenuItem>
        )}

        {hasHorizontalRule && (
          <DropdownMenuItem onSelect={() => onInsertNode({ type: 'horizontalRule' })}>
            <Minus className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
            <span>分割线</span>
            <DropdownMenuShortcut>---</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}

        {onInsertNestedBox && (
          <DropdownMenuItem onSelect={onInsertNestedBox}>
            <Box className="w-3.5 h-3.5 mr-2 text-violet-500" />
            <span>子盒</span>
            <DropdownMenuShortcut>Ctrl+Shift+↵</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
