import { useRef, useState } from 'react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import { TextStyleKit } from '@tiptap/extension-text-style'
import { ListKit, TaskItem, TaskList } from '@tiptap/extension-list'
import DragHandle from '@tiptap/extension-drag-handle-react'
import Mathematics from '@tiptap/extension-mathematics'
import 'katex/dist/katex.min.css'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { useEditor, EditorContent } from '@tiptap/react'
import { Plus } from 'lucide-react'
import { Toolbar } from '../test_editor/EditorToolBar'
import { BlockActionMenu } from '../test_editor/BlockActionMenu'
import { RawHtmlBlock } from '../test_editor/RawHtmlBlock'
import { BoxBlock, BoxDocument } from './BoxBlock'
import { InlineImage } from './InlineImage'
import {
  collectDocumentImages,
  ImageLightbox,
  type LightboxImageItem,
} from './ImageLightbox'

const INNER_DRAG_HANDLE_POSITION = {
  placement: 'left-start' as const,
}

const INNER_BLOCK_NESTED_CONFIG = {
  defaultRules: true,
  edgeDetection: 'none' as const,
  rules: [
    {
      id: 'excludeBoxBlock',
      evaluate: ({ node }: { node: ProseMirrorNode }) =>
        node.type.name === 'boxBlock' ? 1000 : 0,
    },
  ],
}

const INITIAL_BOX_CONTENT = `
  <div data-type="box-block" data-width="100">
    <h1>通用盒子模型 MVP（思路 3）</h1>
    <p>每个模块都是独立盒子：支持<strong>拖动右边调宽</strong>（变窄后自动左右并排）、<strong>点击左侧折叠箭头</strong>（默认取第一行为摘要），以及<strong>任意层级嵌套</strong>。</p>
  </div>

  <div data-type="box-block" data-width="50">
    <h2>左栏：文本与任务</h2>
    <p>这个盒子宽度为 50%，与右侧盒子自动并排。</p>
    <ul data-type="taskList">
      <li data-type="taskItem" data-checked="true">所有块可折叠成一行摘要</li>
      <li data-type="taskItem" data-checked="true">拖窄宽度后自动并排</li>
      <li data-type="taskItem" data-checked="false">支持盒中套盒</li>
    </ul>
  </div>

  <div data-type="box-block" data-width="50">
    <h2>右栏：嵌套并排子盒</h2>
    <p>一个盒子里可以继续放入多个窄盒子，实现局部多栏排版：</p>
    <div data-type="box-block" data-width="50">
      <p><strong>子盒 A (50%)</strong></p>
      <p>嵌套盒子里也能放任意内容，甚至继续往下套。</p>
    </div>
    <div data-type="box-block" data-width="50">
      <p><strong>子盒 B (50%)</strong></p>
      <p>点击左侧 ⠿ 菜单可快速调宽、转换或删除。</p>
    </div>
  </div>

  <div data-type="box-block" data-width="100" data-collapsed="true">
    <h3>默认折叠示例：点击这一行或左侧箭头即可展开查看完整内容</h3>
    <p>折叠时仅显示第一行摘要文本；展开后可以看到内部包含的长段落与代码块，且不破坏编辑器选区。</p>
    <pre><code>// 快捷键：Ctrl+Enter 新建同级盒子 | Ctrl+Shift+Enter 在光标下一行插入嵌套子盒</code></pre>
  </div>

  <div data-type="box-block" data-width="100">
    <h2>表格与引用示例</h2>
    <blockquote>
      <p>普通段落、引用和表格在所属盒子内默认占满 100% 宽度，只有盒子节点本身会按百分比流式并排。</p>
    </blockquote>
    <table>
      <thead>
        <tr>
          <th>特性</th>
          <th>操作方式</th>
          <th>说明</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>单块折叠</td>
          <td>点击左侧折叠箭头</td>
          <td>默认截取第一行非空文本作为摘要</td>
        </tr>
        <tr>
          <td>调宽并排</td>
          <td>拖动右边框 / 点击左侧 ⠿ 菜单</td>
          <td>双击右边框快速恢复 100%</td>
        </tr>
      </tbody>
    </table>
  </div>

  <div data-type="box-block" data-width="50">
    <img src="https://unsplash.it/600/360" alt="示例图片" />
    <p>行内图片示例：文字中间可以插入 <img data-inline-image="true" src="https://unsplash.it/120/120" alt="行内小图" width="32" height="32" /> 并拖动右下角缩放。</p>
  </div>

  <div data-type="box-block" data-width="50">
    <h3>数学公式示例 (KaTeX)</h3>
    <p>行内公式：<span data-type="inline-math" data-latex="E = mc^2"></span>（点击公式可编辑，输入 <code>$$a^2+b^2$$</code> 自动转换）。</p>
    <div data-type="block-math" data-latex="\\int_{0}^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}"></div>
  </div>
`

export const BoxTestView: React.FC = () => {
  const editorRef = useRef<Editor | null>(null)
  const [hoveredPos, setHoveredPos] = useState<number | null>(null)
  const [lightboxState, setLightboxState] = useState<{
    images: LightboxImageItem[]
    initialIndex: number
  } | null>(null)

  const editor = useEditor({
    onCreate: ({ editor: e }) => {
      editorRef.current = e
    },
    extensions: [
      BoxDocument,
      BoxBlock,
      StarterKit.configure({
        document: false,
        dropcursor: {
          color: 'hsl(var(--primary))',
          width: 3,
        },
      }),
      Image.configure({
        allowBase64: true,
        resize: {
          enabled: true,
          directions: ['bottom-right', 'bottom-left', 'top-right', 'top-left'],
          minWidth: 60,
          minHeight: 40,
          alwaysPreserveAspectRatio: true,
        },
      }),
      InlineImage,
      TextStyleKit,
      TableKit,
      ListKit,
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Placeholder.configure({
        placeholder: '输入内容，或按 Ctrl+Enter 新建盒子...',
      }),
      Mathematics.configure({
        katexOptions: {
          throwOnError: false,
        },
        inlineOptions: {
          onClick: (node, pos) => {
            const next = window.prompt(
              '编辑行内 LaTeX 公式（清空后确定将删除）',
              String(node.attrs.latex ?? '')
            )
            if (next === null) return
            const trimmed = next.trim()
            if (!trimmed) {
              editorRef.current?.chain().focus().deleteInlineMath({ pos }).run()
            } else {
              editorRef.current?.chain().focus().updateInlineMath({ latex: trimmed, pos }).run()
            }
          },
        },
        blockOptions: {
          onClick: (node, pos) => {
            const next = window.prompt(
              '编辑块级 LaTeX 公式（清空后确定将删除）',
              String(node.attrs.latex ?? '')
            )
            if (next === null) return
            const trimmed = next.trim()
            if (!trimmed) {
              editorRef.current?.chain().focus().deleteBlockMath({ pos }).run()
            } else {
              editorRef.current?.chain().focus().updateBlockMath({ latex: trimmed, pos }).run()
            }
          },
        },
      }),
      RawHtmlBlock,
    ],
    content: INITIAL_BOX_CONTENT,
  })

  editorRef.current = editor

  if (!editor) return null

  const handleEditorDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target
    if (!(target instanceof HTMLImageElement) || !target.src) return

    const images = collectDocumentImages(editor.state.doc)
    if (images.length === 0) return

    const domImgs = Array.from(editor.view.dom.querySelectorAll('img'))
    const domIdx = domImgs.indexOf(target)
    const fallbackIdx = images.findIndex((item) => item.src === target.src)
    const initialIndex =
      domIdx >= 0 && domIdx < images.length
        ? domIdx
        : fallbackIdx >= 0
          ? fallbackIdx
          : 0

    setLightboxState({ images, initialIndex })
  }

  return (
    <div className="relative bg-card border border-border rounded-xl py-6 px-3 min-h-[480px] shadow-sm space-y-3">
      <DragHandle
        editor={editor}
        className="box-inner-drag-handle"
        computePositionConfig={INNER_DRAG_HANDLE_POSITION}
        nested={INNER_BLOCK_NESTED_CONFIG}
        onNodeChange={({ node, pos }) => {
          if (pos >= 0 && node?.type.name !== 'boxBlock') {
            setHoveredPos(pos)
          }
        }}
      >
        <BlockActionMenu editor={editor} pos={hoveredPos} />
      </DragHandle>

      <div className="sticky top-2 z-30 rounded-lg bg-card/95 backdrop-blur py-1 px-1 flex flex-wrap items-center justify-between gap-2">
        <Toolbar
          editor={editor}
          className="flex flex-wrap items-center gap-1 p-1.5 bg-card border border-border rounded-lg shadow-sm"
          extraActions={
            <>
              <div className="w-px h-4 bg-border mx-1" />
              <button
                type="button"
                onClick={() => editor.chain().focus().insertSiblingBox().run()}
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs font-medium text-foreground transition-colors"
                title="在当前盒子后新建同级盒子 (Ctrl+Enter)"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新建盒子</span>
              </button>
            </>
          }
        />

        <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 pr-1">
          <span>
            <kbd className="px-1 py-0.5 rounded bg-muted font-mono text-[10px]">Ctrl+Enter</kbd> 同级盒
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-muted font-mono text-[10px]">Ctrl+Shift+Enter</kbd> 下一行子盒
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-muted font-mono text-[10px]">Tab</kbd> 段首转子盒
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-muted font-mono text-[10px]">Alt+Enter</kbd> 父盒下一行
          </span>
          <span>盒外 ⠿ 调宽/删盒，盒内 ⠿ 拖/转普通块，拖右边调宽（双击恢复 100%）</span>
        </div>
      </div>

      <div onDoubleClick={handleEditorDoubleClick}>
        <EditorContent
          editor={editor}
          className="box-mvp-editor focus:outline-none min-h-[420px] text-foreground text-sm leading-relaxed [&_.tiptap]:outline-none [&_.tiptap]:min-h-[400px]"
        />
      </div>

      <ImageLightbox
        images={lightboxState?.images ?? []}
        initialIndex={lightboxState?.initialIndex ?? null}
        onClose={() => setLightboxState(null)}
      />
    </div>
  )
}
