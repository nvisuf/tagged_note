import { describe, it, expect, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Mathematics from '@tiptap/extension-mathematics'
import { RawHtmlBlock } from './RawHtmlBlock'
import { BlockMetadata } from './block-metadata'
import { DateDivider, BoxTimelineDocument } from './DateDivider'
import { createSqliteAdapter } from '../../db/sqlite-adapter'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { BlockRepository } from '../../db/repositories/block-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { BoxImage, InlineImage } from './InlineImage'
import { collectDocumentImages } from '../components/ImageLightbox'
import { loadBoxDocFromSqlite, saveBoxDocToSqlite } from '../box-sqlite-sync'
import {
  BoxBlock,
  BoxDocument,
  DEFAULT_BOX_HEIGHT,
  MIN_BOX_HEIGHT,
  PreventTabFocusEscape,
  clampBoxHeightDrag,
  getBoxSummaryText,
  getImageSideCursor,
  moveBoxBlockRelative,
  normalizeBoxHeight,
  resolveBoxHeightDoubleClick,
  snapBoxWidth,
  unwrapNearestBlockquote,
} from './BoxBlock'

function createBoxEditor(content: string) {
  return new Editor({
    extensions: [
      BoxDocument,
      BoxBlock,
      StarterKit.configure({ document: false }),
      Image,
      RawHtmlBlock,
    ],
    content,
  })
}

describe('snapBoxWidth', () => {
  it('clamps out-of-range and non-finite values', () => {
    expect(snapBoxWidth(5)).toBe(20)
    expect(snapBoxWidth(130)).toBe(100)
    expect(snapBoxWidth(Number.NaN)).toBe(100)
  })

  it('snaps to standard column percentages within threshold', () => {
    expect(snapBoxWidth(23.5)).toBe(25)
    expect(snapBoxWidth(34.5)).toBe(33)
    expect(snapBoxWidth(48.2)).toBe(50)
    expect(snapBoxWidth(52.4)).toBe(50)
    expect(snapBoxWidth(64.5)).toBe(66)
    expect(snapBoxWidth(76.5)).toBe(75)
    expect(snapBoxWidth(98.0)).toBe(100)
  })

  it('skips snapping and rounds when disableSnap is true', () => {
    expect(snapBoxWidth(48.2, true)).toBe(48)
    expect(snapBoxWidth(52.4, true)).toBe(52)
    expect(snapBoxWidth(12, true)).toBe(20)
  })
})

describe('getBoxSummaryText', () => {
  it('extracts first line for paragraph and multi-line text', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block"><p>第一行内容</p><p>第二行内容</p></div>
      <div data-type="box-block"><p><br/>  第二行才是正文<br/>第三行</p></div>
      <div data-type="box-block"><p>   </p></div>
    `)

    expect(getBoxSummaryText(editor.state.doc.child(0))).toBe('第一行内容')
    expect(getBoxSummaryText(editor.state.doc.child(1))).toBe('第二行才是正文')
    expect(getBoxSummaryText(editor.state.doc.child(2))).toBe('空盒子')

    editor.destroy()
  })

  it('formats image, rawHtmlBlock, horizontalRule, and nested boxBlock summaries', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block"><img src="https://example.com/a.png" alt="架构图" /></div>
      <div data-type="box-block"><img src="https://example.com/b.png" /></div>
      <div data-type="box-block"><div data-type="raw-html-block" data-html="<p></p><div>HTML 第一行</div><p>第二行</p>"></div></div>
      <div data-type="box-block"><div data-type="raw-html-block" data-html="<span></span>"></div></div>
      <div data-type="box-block"><hr /></div>
      <div data-type="box-block"><div data-type="box-block"><p>内层标题</p></div></div>
      <div data-type="box-block"><div data-type="box-block"><p></p></div></div>
    `)

    expect(getBoxSummaryText(editor.state.doc.child(0))).toBe('[图片] 架构图')
    expect(getBoxSummaryText(editor.state.doc.child(1))).toBe('[图片] 未命名图片')
    expect(getBoxSummaryText(editor.state.doc.child(2))).toBe('HTML 第一行')
    expect(getBoxSummaryText(editor.state.doc.child(3))).toBe('[HTML 块]')
    expect(getBoxSummaryText(editor.state.doc.child(4))).toBe('[分割线]')
    expect(getBoxSummaryText(editor.state.doc.child(5))).toBe('↳ 内层标题')
    expect(getBoxSummaryText(editor.state.doc.child(6))).toBe('嵌套盒子')

    editor.destroy()
  })
})

describe('BoxBlock TipTap schema and commands', () => {
  it('parses width, collapsed, and nested boxBlocks accurately', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block" data-width="50" data-collapsed="true">
        <p>父盒子</p>
        <div data-type="box-block" data-width="33">
          <p>子盒子</p>
        </div>
      </div>
    `)

    const outerDoc = editor.state.doc.child(0)
    expect(outerDoc.type.name).toBe('boxBlock')
    expect(outerDoc.attrs.width).toBe(50)
    expect(outerDoc.attrs.collapsed).toBe(true)

    const innerDoc = outerDoc.child(1)
    expect(innerDoc.type.name).toBe('boxBlock')
    expect(innerDoc.attrs.width).toBe(33)
    expect(innerDoc.attrs.collapsed).toBe(false)

    editor.destroy()
  })

  it('inserts sibling and nested boxes with commands', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block" data-width="50" data-collapsed="true"><p>初始内容</p></div>'
    )

    editor.commands.setTextSelection(2)
    expect(editor.commands.insertSiblingBox()).toBe(true)
    expect(editor.state.doc.childCount).toBe(2)

    editor.commands.setTextSelection(2)
    expect(editor.commands.insertNestedBox()).toBe(true)

    const firstBox = editor.state.doc.child(0)
    expect(firstBox.attrs.collapsed).toBe(false)
    expect(firstBox.childCount).toBe(2)
    expect(firstBox.child(1).type.name).toBe('boxBlock')

    editor.destroy()
  })

  it('inserts nested box right after the current child block instead of bottom', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block"><p>第一段</p><p>第二段</p></div>'
    )

    // 光标停留在第一段末尾（pos = 5）
    editor.commands.setTextSelection(5)
    expect(editor.commands.insertNestedBox()).toBe(true)

    const firstBox = editor.state.doc.child(0)
    expect(firstBox.childCount).toBe(3)
    expect(firstBox.child(0).type.name).toBe('paragraph')
    expect(firstBox.child(0).textContent).toBe('第一段')
    expect(firstBox.child(1).type.name).toBe('boxBlock')
    expect(firstBox.child(2).type.name).toBe('paragraph')
    expect(firstBox.child(2).textContent).toBe('第二段')

    editor.destroy()
  })

  it('prioritizes BoxBlock Mod-Enter over HardBreak to insert sibling box', () => {
    expect(BoxBlock.config.priority).toBeGreaterThan(100)

    const editor = createBoxEditor(
      '<div data-type="box-block"><p>测试快捷键</p></div>'
    )
    editor.commands.setTextSelection(4)

    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, event))

    expect(handled).toBe(true)
    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).textContent).toBe('测试')
    expect(editor.state.doc.child(1).textContent).toBe('快捷键')

    editor.destroy()
  })

  it('exits from nested box to next line of parent box on Alt-Enter', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block"><p>父段落</p><div data-type="box-block"><p>子盒内容</p></div></div>'
    )

    // 光标放在子盒内容中
    let innerCursor = 0
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === '子盒内容') {
        innerCursor = pos + 2
        return false
      }
      return true
    })
    editor.commands.setTextSelection(innerCursor)

    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      altKey: true,
      bubbles: true,
      cancelable: true,
    })
    const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, event))
    expect(handled).toBe(true)

    const parentBox = editor.state.doc.child(0)
    expect(parentBox.childCount).toBe(3)
    expect(parentBox.child(1).type.name).toBe('boxBlock')
    expect(parentBox.child(2).type.name).toBe('paragraph')
    expect(parentBox.child(2).textContent).toBe('')

    // 光标现在位于父盒第 3 个子块（新段落）内
    const { $from } = editor.state.selection
    expect($from.depth).toBe(2)
    expect($from.parent.type.name).toBe('paragraph')
    expect($from.index(1)).toBe(2)

    // 顶层盒子无父盒，Alt-Enter 返回 false
    editor.commands.setTextSelection(3)
    expect(editor.commands.exitToParentBoxNextLine()).toBe(false)

    editor.destroy()
  })

  it('keeps nested box intact when converting inner paragraph to heading without clearNodes', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block"><p>父块</p><div data-type="box-block"><p>子块标题</p></div></div>'
    )

    let innerCursor = 0
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === '子块标题') {
        innerCursor = pos + 1
        return false
      }
      return true
    })
    editor.commands.setTextSelection(innerCursor)
    editor.chain().setHeading({ level: 1 }).run()

    const parentBox = editor.state.doc.child(0)
    expect(parentBox.childCount).toBe(2)
    expect(parentBox.child(1).type.name).toBe('boxBlock')
    expect(parentBox.child(1).child(0).type.name).toBe('heading')
    expect(parentBox.child(1).child(0).attrs.level).toBe(1)
    expect(parentBox.child(1).child(0).textContent).toBe('子块标题')

    editor.destroy()
  })

  it('wraps paragraph at start into a nested box on Tab and ignores non-start or list items', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block">
        <p>第一段</p>
        <p>待转子盒段落</p>
        <ul><li><p>列表项</p></li></ul>
      </div>
    `)

    let targetStart = 0
    let listItemStart = 0
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === '待转子盒段落') {
        targetStart = pos
      }
      if (node.isText && node.text === '列表项') {
        listItemStart = pos
      }
      return true
    })

    // 1. 不在段首时 Tab 返回 false
    editor.commands.setTextSelection(targetStart + 2)
    expect(editor.commands.wrapParagraphInNestedBox()).toBe(false)

    // 2. 在列表项段首时 Tab 返回 false（不抢占列表缩进）
    editor.commands.setTextSelection(listItemStart)
    expect(editor.commands.wrapParagraphInNestedBox()).toBe(false)

    // 3. 在父盒内普通段落段首按 Tab 转为子盒
    editor.commands.setTextSelection(targetStart)
    const tabEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    })
    const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, tabEvent))
    expect(handled).toBe(true)

    const rootBox = editor.state.doc.child(0)
    expect(rootBox.childCount).toBe(3)
    expect(rootBox.child(1).type.name).toBe('boxBlock')
    expect(rootBox.child(1).textContent).toBe('待转子盒段落')

    editor.destroy()
  })

  it('moves boxBlock before/after another sibling box and rejects invalid targets', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block"><p>A</p><div data-type="box-block"><p>A-子盒</p></div></div>
      <div data-type="box-block"><p>B</p></div>
      <div data-type="box-block"><p>C</p></div>
    `)

    const posA = 0
    const boxA = editor.state.doc.child(0)
    const posAInner = posA + 1 + boxA.child(0).nodeSize
    const posB = posA + boxA.nodeSize
    const boxB = editor.state.doc.child(1)
    const posC = posB + boxB.nodeSize

    // 非法：不能拖到自己或自己的子盒
    expect(moveBoxBlockRelative(editor.state, posA, posA, 'before')).toBeNull()
    expect(moveBoxBlockRelative(editor.state, posA, posAInner, 'after')).toBeNull()

    // 把 A 移动到 C 之后
    const trAfterC = moveBoxBlockRelative(editor.state, posA, posC, 'after')
    expect(trAfterC).not.toBeNull()
    editor.view.dispatch(trAfterC!)
    expect(editor.state.doc.child(0).textContent).toBe('B')
    expect(editor.state.doc.child(1).textContent).toBe('C')
    expect(editor.state.doc.child(2).firstChild?.textContent).toBe('A')

    // 把最后一个盒子（原 A）移动到第一个盒子（B）之前
    const newPosB = 0
    const newPosA =
      editor.state.doc.child(0).nodeSize + editor.state.doc.child(1).nodeSize
    const trBeforeB = moveBoxBlockRelative(editor.state, newPosA, newPosB, 'before')
    expect(trBeforeB).not.toBeNull()
    editor.view.dispatch(trBeforeB!)
    expect(editor.state.doc.child(0).firstChild?.textContent).toBe('A')
    expect(editor.state.doc.child(1).textContent).toBe('B')
    expect(editor.state.doc.child(2).textContent).toBe('C')

    editor.destroy()
  })

  it('supports block resizable Image and InlineImage coexisting inside paragraphs', () => {
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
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
      ],
      content: `
        <div data-type="box-block">
          <img src="https://example.com/block.png" alt="块级图" />
          <p>文字前<img data-inline-image="true" src="https://example.com/inline.png" alt="行内图" width="32" height="32" />文字后</p>
        </div>
      `,
    })

    const box = editor.state.doc.child(0)
    expect(box.child(0).type.name).toBe('image')
    expect(box.child(0).type.isBlock).toBe(true)

    const para = box.child(1)
    expect(para.type.name).toBe('paragraph')
    expect(para.childCount).toBe(3)
    expect(para.child(0).text).toBe('文字前')
    expect(para.child(1).type.name).toBe('inlineImage')
    expect(para.child(1).type.isInline).toBe(true)
    expect(para.child(1).attrs.width).toBe(32)
    expect(para.child(2).text).toBe('文字后')

    // 使用 setInlineImage 命令在纯文本段落中间插入行内图片
    editor.commands.setContent('<div data-type="box-block"><p>你好世界</p></div>')
    let textStart = 0
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === '你好世界') {
        textStart = pos
        return false
      }
      return true
    })
    editor.commands.setTextSelection(textStart + 2)
    expect(
      editor.commands.setInlineImage({
        src: 'data:image/png;base64,iVBORw0KGgo=',
        alt: '表情',
        height: 24,
      })
    ).toBe(true)

    const updatedPara = editor.state.doc.child(0).child(0)
    expect(updatedPara.childCount).toBe(3)
    expect(updatedPara.child(0).text).toBe('你好')
    expect(updatedPara.child(1).type.name).toBe('inlineImage')
    expect(updatedPara.child(2).text).toBe('世界')

    editor.destroy()
  })

  it('collects block and inline images in document order for lightbox navigation', () => {
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        Image.configure({ allowBase64: true }),
        InlineImage,
      ],
      content: `
        <div data-type="box-block">
          <img src="https://example.com/1.png" alt="图1" />
          <p>文内<img data-inline-image="true" src="https://example.com/2.png" alt="内图" />结束</p>
          <div data-type="box-block">
            <img src="https://example.com/3.png" />
          </div>
        </div>
      `,
    })

    const items = collectDocumentImages(editor.state.doc)
    expect(items).toEqual([
      { src: 'https://example.com/1.png', alt: '图1', isInline: false },
      { src: 'https://example.com/2.png', alt: '内图', isInline: true },
      { src: 'https://example.com/3.png', alt: undefined, isInline: false },
    ])

    editor.destroy()
  })

  it('detects left/right GapCursor around block image and wraps image into sub-box on Tab', () => {
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        Image.configure({ allowBase64: true }),
      ],
      content: `
        <div data-type="box-block">
          <img src="https://example.com/1.png" alt="大图" />
          <p>后续说明</p>
        </div>
      `,
    })

    try {
      // 1. 光标放在块级图片右侧（pos = 2）时应识别为 right 侧光标
      editor.view.dispatch(
        editor.state.tr.setSelection(new GapCursor(editor.state.doc.resolve(2)))
      )
      expect(getImageSideCursor(editor.state)).toEqual({ pos: 1, side: 'right' })

      // 2. 光标放在块级图片左侧（pos = 1）时应识别为 left 侧光标，按 Tab 包裹成子盒
      editor.view.dispatch(
        editor.state.tr.setSelection(new GapCursor(editor.state.doc.resolve(1)))
      )
      expect(getImageSideCursor(editor.state)).toEqual({ pos: 1, side: 'left' })

      const tabEvent = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      })
      const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, tabEvent))
      expect(handled).toBe(true)

      const rootBox = editor.state.doc.child(0)
      expect(rootBox.childCount).toBe(2)
      expect(rootBox.child(0).type.name).toBe('boxBlock')
      expect(rootBox.child(0).child(0).type.name).toBe('image')
      expect(rootBox.child(1).type.name).toBe('paragraph')

      // 光标留在新子盒内图片左侧
      expect(editor.state.selection instanceof GapCursor).toBe(true)
      expect(editor.state.selection.$from.nodeAfter?.type.name).toBe('image')
      expect(editor.state.selection.$from.parent.type.name).toBe('boxBlock')
      expect(getImageSideCursor(editor.state)).toEqual({ pos: 2, side: 'left' })
    } finally {
      editor.destroy()
    }
  })

  it('wraps inlineImage into a new sub-box when Tab is pressed on its left', () => {
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        Image.configure({ allowBase64: true }),
        InlineImage,
      ],
      content: `
        <div data-type="box-block">
          <p>前面<img data-inline-image="true" src="https://example.com/in.png" alt="行内" />后面</p>
        </div>
      `,
    })

    let inlineImgPos = 0
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'inlineImage') {
        inlineImgPos = pos
        return false
      }
      return true
    })

    editor.commands.setTextSelection(inlineImgPos)
    const tabEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    })
    const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, tabEvent))
    expect(handled).toBe(true)

    const rootBox = editor.state.doc.child(0)
    expect(rootBox.childCount).toBe(2)
    expect(rootBox.child(0).type.name).toBe('paragraph')
    expect(rootBox.child(0).textContent).toBe('前面后面')
    expect(rootBox.child(1).type.name).toBe('boxBlock')
    expect(rootBox.child(1).child(0).type.name).toBe('paragraph')
    expect(rootBox.child(1).child(0).child(0).type.name).toBe('inlineImage')

    editor.destroy()
  })

  it('supports inlineMath and blockMath nodes and extracts blockMath summary text', () => {
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        Mathematics.configure({ katexOptions: { throwOnError: false } }),
      ],
      content: `
        <div data-type="box-block">
          <div data-type="block-math" data-latex="E = mc^2"></div>
          <p>行内：<span data-type="inline-math" data-latex="a^2 + b^2 = c^2"></span></p>
        </div>
      `,
    })

    try {
      const box = editor.state.doc.child(0)
      expect(box.child(0).type.name).toBe('blockMath')
      expect(box.child(0).attrs.latex).toBe('E = mc^2')
      expect(getBoxSummaryText(box)).toBe('[公式] E = mc^2')

      const para = box.child(1)
      expect(para.child(1).type.name).toBe('inlineMath')
      expect(para.child(1).attrs.latex).toBe('a^2 + b^2 = c^2')
    } finally {
      editor.destroy()
    }
  })

  it('splits at mid-text, line-end, and first-line-start into sibling box on Ctrl+Enter', () => {
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        BlockMetadata.configure({ types: ['boxBlock'] }),
      ],
      content: `
        <div data-type="box-block" data-block-id="b_orig" data-width="50" data-tags='["tag_a"]'>
          <p>第一行保留</p>
          <p>前半段后半段</p>
          <div data-type="box-block" data-block-id="b_child"><p>跟随子盒</p></div>
        </div>
      `,
    })

    try {
      // 1. 段落文字中间按 Ctrl+Enter：劈开当前行，后半段及下方子盒进入新同级盒
      let midPos = 0
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '前半段后半段') {
          midPos = pos + 3
          return false
        }
        return true
      })

      editor.commands.setTextSelection(midPos)
      expect(editor.commands.insertSiblingBox()).toBe(true)

      expect(editor.state.doc.childCount).toBe(2)

      const firstBox = editor.state.doc.child(0)
      expect(firstBox.attrs.blockId).toBe('b_orig')
      expect(firstBox.attrs.tags).toEqual(['tag_a'])
      expect(firstBox.childCount).toBe(2)
      expect(firstBox.child(0).textContent).toBe('第一行保留')
      expect(firstBox.child(1).textContent).toBe('前半段')

      const secondBox = editor.state.doc.child(1)
      expect(secondBox.attrs.blockId).not.toBe('b_orig')
      expect(secondBox.attrs.tags).toEqual([])
      expect(secondBox.attrs.width).toBe(50)
      expect(secondBox.childCount).toBe(2)
      expect(secondBox.child(0).textContent).toBe('后半段')
      expect(secondBox.child(1).type.name).toBe('boxBlock')
      expect(secondBox.child(1).textContent).toBe('跟随子盒')

      // 2. 段落行尾按 Ctrl+Enter（无后续内容）：当前行保留，下方新建空同级盒
      let endOfFirstLine = 0
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '第一行保留') {
          endOfFirstLine = pos + node.nodeSize
          return false
        }
        return true
      })
      editor.commands.setTextSelection(endOfFirstLine)
      expect(editor.commands.insertSiblingBox()).toBe(true)
      expect(editor.state.doc.childCount).toBe(3)
      expect(editor.state.doc.child(0).childCount).toBe(1)
      expect(editor.state.doc.child(0).child(0).textContent).toBe('第一行保留')
      expect(editor.state.doc.child(1).childCount).toBe(1)
      expect(editor.state.doc.child(1).child(0).textContent).toBe('前半段')

      // 3. 首行行首按 Ctrl+Enter：原盒留空段落，原内容推入新同级盒
      editor.commands.setTextSelection(2)
      expect(editor.commands.insertSiblingBox()).toBe(true)
      expect(editor.state.doc.childCount).toBe(4)
      expect(editor.state.doc.child(0).textContent).toBe('')
      expect(editor.state.doc.child(1).textContent).toBe('第一行保留')
    } finally {
      editor.destroy()
    }
  })

  it('round-trips boxBlock tree through SQLite preserving interleaved order, attrs, tags, and mediaId', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)

    docRepo.createDocument({ id: 'doc_box_test', title: 'Box Sync Test' })
    tagRepo.createTag({ id: 'tag_1', name: '重点', color: '#8b5cf6' })

    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        BlockMetadata.configure({ types: ['boxBlock'] }),
        BoxImage.configure({ allowBase64: true }),
      ],
      content: `
        <div data-type="box-block" data-block-id="box_root" data-width="100">
          <p>段落1</p>
          <div data-type="box-block" data-block-id="box_sub" data-width="50" data-collapsed="true" data-tags='["tag_1"]'>
            <p>子盒A内容</p>
          </div>
          <p>段落2</p>
          <img src="https://example.com/a.png" alt="配图" data-media-id="media_99" />
        </div>
      `,
    })

    try {
      // 将 tag_1 显式挂到 box_sub
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'boxBlock' && node.attrs.blockId === 'box_sub') {
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              tags: ['tag_1'],
            })
          )
          return false
        }
        return true
      })

      await saveBoxDocToSqlite('doc_box_test', editor, blockRepo, tagRepo)
    } finally {
      editor.destroy()
    }

    const loadedJson = await loadBoxDocFromSqlite('doc_box_test', blockRepo, tagRepo)
    const reloadedEditor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        BlockMetadata.configure({ types: ['boxBlock'] }),
        BoxImage.configure({ allowBase64: true }),
      ],
      content: loadedJson,
    })

    try {
      const root = reloadedEditor.state.doc.child(0)
      expect(root.attrs.blockId).toBe('box_root')
      expect(root.childCount).toBe(4)
      expect(root.child(0).type.name).toBe('paragraph')
      expect(root.child(0).textContent).toBe('段落1')
      expect(root.child(1).type.name).toBe('boxBlock')
      expect(root.child(1).attrs.blockId).toBe('box_sub')
      expect(root.child(1).attrs.width).toBe(50)
      expect(root.child(1).attrs.collapsed).toBe(true)
      expect(root.child(1).attrs.tags).toEqual(['tag_1'])
      expect(root.child(2).type.name).toBe('paragraph')
      expect(root.child(2).textContent).toBe('段落2')
      expect(root.child(3).type.name).toBe('image')
      expect(root.child(3).attrs.mediaId).toBe('media_99')
    } finally {
      reloadedEditor.destroy()
    }
  })

  it('merges next sibling box when pressing Delete in an empty box or at box end', () => {
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        BlockMetadata.configure({ types: ['boxBlock'] }),
      ],
      content: `
        <div data-type="box-block" data-block-id="b_empty"><p></p></div>
        <div data-type="box-block" data-block-id="b_next" data-width="50" data-tags='["tag_next"]'>
          <p>下一盒正文</p>
          <div data-type="box-block" data-block-id="b_next_child"><p>子盒内容</p></div>
        </div>
      `,
    })

    try {
      // 1. 空盒中按 Delete：空盒被消除，下方盒子带着内容和属性上移合并
      editor.commands.setTextSelection(2)
      const deleteEvent = new KeyboardEvent('keydown', {
        key: 'Delete',
        bubbles: true,
        cancelable: true,
      })
      const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, deleteEvent))
      expect(handled).toBe(true)

      expect(editor.state.doc.childCount).toBe(1)
      const merged = editor.state.doc.child(0)
      expect(merged.attrs.blockId).toBe('b_next')
      expect(merged.attrs.width).toBe(50)
      expect(merged.attrs.tags).toEqual(['tag_next'])
      expect(merged.childCount).toBe(2)
      expect(merged.child(0).textContent).toBe('下一盒正文')
      expect(merged.child(1).type.name).toBe('boxBlock')
      expect(merged.child(1).textContent).toBe('子盒内容')

      // 2. 光标不在末尾时 Delete 不拦截正常删字
      editor.commands.setContent(`
        <div data-type="box-block" data-block-id="b1" data-tags='["t1"]'><p>前段</p></div>
        <div data-type="box-block" data-block-id="b2" data-tags='["t2"]'><p>后段</p></div>
      `)
      editor.commands.setTextSelection(3) // 处于 '前' 和 '段' 之间
      expect(editor.commands.mergeNextBoxForward()).toBe(false)

      // 3. 非空盒末尾按 Delete：将下一盒内容合并进当前盒且标签取并集
      editor.commands.setTextSelection(4) // 处于 '前段' 末尾
      expect(editor.commands.mergeNextBoxForward()).toBe(true)
      expect(editor.state.doc.childCount).toBe(1)
      expect(editor.state.doc.child(0).textContent).toBe('前段后段')
      expect(editor.state.doc.child(0).attrs.tags).toEqual(['t1', 't2'])
    } finally {
      editor.destroy()
    }
  })

  it('keeps both child boxes inside parent when pressing Enter twice between nested boxes', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block">
        <div data-type="box-block"><p>子盒一</p></div>
        <div data-type="box-block"><p>子盒二</p></div>
      </div>
    `)

    try {
      const parentBox = editor.state.doc.child(0)
      const firstChildBox = parentBox.child(0)
      // GapCursor between child(0) and child(1) inside parentBox
      const betweenPos = 1 + firstChildBox.nodeSize
      editor.view.dispatch(
        editor.state.tr.setSelection(new GapCursor(editor.state.doc.resolve(betweenPos)))
      )

      const pressEnter = () => {
        const event = new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        })
        return editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, event))
      }

      expect(pressEnter()).toBe(true)
      expect(editor.state.doc.childCount).toBe(1)
      expect(editor.state.doc.child(0).childCount).toBe(3)
      expect(editor.state.doc.child(0).child(1).type.name).toBe('paragraph')

      // Second Enter on the empty paragraph between the two child boxes must NOT split parentBox
      expect(pressEnter()).toBe(true)
      expect(editor.state.doc.childCount).toBe(1)
      const updatedParent = editor.state.doc.child(0)
      expect(updatedParent.childCount).toBe(4)
      expect(updatedParent.child(0).type.name).toBe('boxBlock')
      expect(updatedParent.child(1).type.name).toBe('paragraph')
      expect(updatedParent.child(2).type.name).toBe('paragraph')
      expect(updatedParent.child(3).type.name).toBe('boxBlock')
      expect(updatedParent.child(3).textContent).toBe('子盒二')
    } finally {
      editor.destroy()
    }
  })

  it('still lifts out of blockquote when pressing Enter on an empty paragraph inside blockquote', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block">
        <blockquote><p>引用内容</p><p></p></blockquote>
      </div>
    `)

    try {
      // Position inside the second empty paragraph of the blockquote
      let emptyParaPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph' && node.content.size === 0) {
          emptyParaPos = pos + 1
          return false
        }
        return true
      })
      expect(emptyParaPos).toBeGreaterThan(0)
      editor.commands.setTextSelection(emptyParaPos)

      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      })
      const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, event))
      expect(handled).toBe(true)

      const box = editor.state.doc.child(0)
      expect(box.childCount).toBe(2)
      expect(box.child(0).type.name).toBe('blockquote')
      expect(box.child(1).type.name).toBe('paragraph')
    } finally {
      editor.destroy()
    }
  })

  it('wraps heading in a nested box when pressing Tab at heading start', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block">
        <h1>一级标题</h1>
        <h2>二级标题</h2>
      </div>
    `)

    try {
      let h1Start = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading' && node.attrs.level === 1) {
          h1Start = pos + 1
          return false
        }
        return true
      })
      editor.commands.setTextSelection(h1Start)

      const tabEvent = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      })
      const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, tabEvent))
      expect(handled).toBe(true)

      const root = editor.state.doc.child(0)
      expect(root.childCount).toBe(2)
      expect(root.child(0).type.name).toBe('boxBlock')
      expect(root.child(0).firstChild?.type.name).toBe('heading')
      expect(root.child(0).firstChild?.attrs.level).toBe(1)
      expect(root.child(0).textContent).toBe('一级标题')
      expect(root.child(1).type.name).toBe('heading')
    } finally {
      editor.destroy()
    }
  })

  it('consumes unhandled Tab and Shift-Tab via PreventTabFocusEscape without modifying doc', () => {
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        PreventTabFocusEscape,
        StarterKit.configure({ document: false }),
      ],
      content: '<div data-type="box-block"><p>普通段落</p></div>',
    })

    try {
      // 光标在段落中间（offset > 0），wrapParagraphInNestedBox 返回 false，由 PreventTabFocusEscape 兜底消费
      editor.commands.setTextSelection(4)
      const beforeJson = editor.getJSON()
      const beforeFrom = editor.state.selection.from

      const tabHandled = editor.view.someProp('handleKeyDown', (fn) =>
        fn(editor.view, new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      )
      expect(tabHandled).toBe(true)
      expect(editor.getJSON()).toEqual(beforeJson)
      expect(editor.state.selection.from).toBe(beforeFrom)

      const shiftTabHandled = editor.view.someProp('handleKeyDown', (fn) =>
        fn(
          editor.view,
          new KeyboardEvent('keydown', {
            key: 'Tab',
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          })
        )
      )
      expect(shiftTabHandled).toBe(true)
      expect(editor.getJSON()).toEqual(beforeJson)
      expect(editor.state.selection.from).toBe(beforeFrom)
    } finally {
      editor.destroy()
    }
  })

  it('wraps paragraph, heading, and blockquote at pos into nested box via wrapBlockAtPosInNestedBox', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block">
        <p>段落</p>
        <h2>标题</h2>
        <blockquote><p>引用</p></blockquote>
      </div>
    `)

    try {
      const findChildPos = (typeName: string) => {
        const root = editor.state.doc.child(0)
        let pos = 1
        for (let i = 0; i < root.childCount; i++) {
          const child = root.child(i)
          if (child.type.name === typeName) return pos
          pos += child.nodeSize
        }
        return -1
      }

      expect(editor.commands.wrapBlockAtPosInNestedBox(findChildPos('paragraph'))).toBe(true)
      expect(editor.commands.wrapBlockAtPosInNestedBox(findChildPos('heading'))).toBe(true)
      expect(editor.commands.wrapBlockAtPosInNestedBox(findChildPos('blockquote'))).toBe(true)

      const root = editor.state.doc.child(0)
      expect(root.childCount).toBe(3)
      expect(root.child(0).type.name).toBe('boxBlock')
      expect(root.child(0).firstChild?.type.name).toBe('paragraph')
      expect(root.child(1).type.name).toBe('boxBlock')
      expect(root.child(1).firstChild?.type.name).toBe('heading')
      expect(root.child(2).type.name).toBe('boxBlock')
      expect(root.child(2).firstChild?.type.name).toBe('blockquote')

      // Cannot wrap another boxBlock
      expect(editor.commands.wrapBlockAtPosInNestedBox(1)).toBe(false)
    } finally {
      editor.destroy()
    }
  })

  it('keeps child box intact when converting blockquote inside nested box via unwrapNearestBlockquote + setParagraph', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block">
        <p>父盒</p>
        <div data-type="box-block">
          <blockquote><p>子盒引用</p></blockquote>
        </div>
      </div>
    `)

    try {
      let quoteTextPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '子盒引用') {
          quoteTextPos = pos + 1
          return false
        }
        return true
      })
      editor.commands.setTextSelection(quoteTextPos)

      expect(unwrapNearestBlockquote(editor)).toBe(true)
      // Simulate BlockActionMenu / BoxActionMenu calling setParagraph() on the already-paragraph node
      editor.chain().focus().setParagraph().run()

      expect(editor.state.doc.childCount).toBe(1)
      const parentBox = editor.state.doc.child(0)
      expect(parentBox.childCount).toBe(2)
      const childBox = parentBox.child(1)
      expect(childBox.type.name).toBe('boxBlock')
      expect(childBox.childCount).toBe(1)
      expect(childBox.firstChild?.type.name).toBe('paragraph')
      expect(childBox.textContent).toBe('子盒引用')
    } finally {
      editor.destroy()
    }
  })

  it('keeps nested box intact when calling setParagraph or setHeading on already-matching nodes', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block">
        <div data-type="box-block"><p>子盒段落</p></div>
        <div data-type="box-block"><h1>子盒标题</h1></div>
      </div>
    `)

    try {
      let paraPos = -1
      let h1Pos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '子盒段落') paraPos = pos + 1
        if (node.isText && node.text === '子盒标题') h1Pos = pos + 1
        return true
      })

      editor.commands.setTextSelection(paraPos)
      editor.chain().focus().setParagraph().run()

      editor.commands.setTextSelection(h1Pos)
      editor.chain().focus().setHeading({ level: 1 }).run()

      const parentBox = editor.state.doc.child(0)
      expect(parentBox.childCount).toBe(2)
      expect(parentBox.child(0).type.name).toBe('boxBlock')
      expect(parentBox.child(0).firstChild?.type.name).toBe('paragraph')
      expect(parentBox.child(1).type.name).toBe('boxBlock')
      expect(parentBox.child(1).firstChild?.type.name).toBe('heading')
      expect(parentBox.child(1).firstChild?.attrs.level).toBe(1)
    } finally {
      editor.destroy()
    }
  })

  it('unwraps enclosing blockquote without lifting inner boxBlock', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block">
        <blockquote>
          <div data-type="box-block"><p>引用里的子盒</p></div>
        </blockquote>
      </div>
    `)

    try {
      let innerTextPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '引用里的子盒') {
          innerTextPos = pos + 1
          return false
        }
        return true
      })
      editor.commands.setTextSelection(innerTextPos)

      expect(unwrapNearestBlockquote(editor)).toBe(true)

      const parentBox = editor.state.doc.child(0)
      expect(parentBox.childCount).toBe(1)
      const childBox = parentBox.firstChild
      expect(childBox?.type.name).toBe('boxBlock')
      expect(childBox?.firstChild?.type.name).toBe('paragraph')
      expect(childBox?.firstChild?.textContent).toBe('引用里的子盒')
    } finally {
      editor.destroy()
    }
  })

  it('merges first child box into parent box on Backspace instead of merging parent into previous sibling box', () => {
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        BlockMetadata.configure({ types: ['boxBlock'] }),
      ],
      content: `
        <div data-type="box-block" data-block-id="box_a"><p>A盒</p></div>
        <div data-type="box-block" data-block-id="box_b" data-tags='["t_b"]'>
          <div data-type="box-block" data-block-id="box_c" data-tags='["t_c"]'>
            <p>子盒首行</p>
            <p>子盒次行</p>
          </div>
          <p>B盒后续</p>
        </div>
      `,
    })

    try {
      let startPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '子盒首行') {
          startPos = pos
          return false
        }
        return true
      })
      editor.commands.setTextSelection(startPos)

      const bsEvent = new KeyboardEvent('keydown', {
        key: 'Backspace',
        bubbles: true,
        cancelable: true,
      })
      const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, bsEvent))
      expect(handled).toBe(true)

      expect(editor.state.doc.childCount).toBe(2)
      const boxA = editor.state.doc.child(0)
      const boxB = editor.state.doc.child(1)
      expect(boxA.attrs.blockId).toBe('box_a')
      expect(boxA.textContent).toBe('A盒')

      expect(boxB.attrs.blockId).toBe('box_b')
      expect(boxB.attrs.tags).toEqual(expect.arrayContaining(['t_b', 't_c']))
      expect(boxB.childCount).toBe(3)
      expect(boxB.child(0).type.name).toBe('paragraph')
      expect(boxB.child(0).textContent).toBe('子盒首行')
      expect(boxB.child(1).type.name).toBe('paragraph')
      expect(boxB.child(1).textContent).toBe('子盒次行')
      expect(boxB.child(2).type.name).toBe('paragraph')
      expect(boxB.child(2).textContent).toBe('B盒后续')
    } finally {
      editor.destroy()
    }
  })

  it('unwraps multi-level first child boxes one level at a time on Backspace', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block">
        <div data-type="box-block">
          <div data-type="box-block"><p>最内层</p></div>
        </div>
      </div>
    `)

    try {
      let innerPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '最内层') {
          innerPos = pos
          return false
        }
        return true
      })
      editor.commands.setTextSelection(innerPos)

      const pressBackspace = () =>
        editor.view.someProp('handleKeyDown', (fn) =>
          fn(
            editor.view,
            new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
          )
        )

      // 1st Backspace: grandChildBox merges into childBox
      expect(pressBackspace()).toBe(true)
      const rootAfterFirst = editor.state.doc.child(0)
      expect(rootAfterFirst.childCount).toBe(1)
      expect(rootAfterFirst.firstChild?.type.name).toBe('boxBlock')
      expect(rootAfterFirst.firstChild?.firstChild?.type.name).toBe('paragraph')
      expect(rootAfterFirst.firstChild?.textContent).toBe('最内层')

      // 2nd Backspace: childBox merges into boxB (root)
      expect(pressBackspace()).toBe(true)
      const rootAfterSecond = editor.state.doc.child(0)
      expect(rootAfterSecond.childCount).toBe(1)
      expect(rootAfterSecond.firstChild?.type.name).toBe('paragraph')
      expect(rootAfterSecond.firstChild?.textContent).toBe('最内层')
    } finally {
      editor.destroy()
    }
  })
})

function dispatchComposition(target: HTMLElement, type: 'compositionstart' | 'compositionend', data = '') {
  let ev: Event
  if (typeof CompositionEvent !== 'undefined') {
    ev = new CompositionEvent(type, { bubbles: true, cancelable: true, data })
  } else {
    ev = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'data', { value: data })
  }
  target.dispatchEvent(ev)
}

describe('Chinese IME composition & Backspace cursor guards', () => {
  it('restores cursor position when compositionend cancels with empty data and selection jumps spuriously', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block"><p>第一段内容</p></div>
      <div data-type="box-block"><p>第二段内容</p></div>
    `)

    try {
      let secondStartPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '第二段内容') {
          secondStartPos = pos + 2
          return false
        }
        return true
      })
      expect(secondStartPos).toBeGreaterThan(0)

      editor.commands.setTextSelection(secondStartPos)
      const expectedBeforePos = editor.state.selection.from

      dispatchComposition(editor.view.dom, 'compositionstart', '')
      // Simulate temporary pinyin insertion & deletion back to original doc size
      editor.view.dispatch(editor.state.tr.insertText('ni', expectedBeforePos))
      editor.view.dispatch(editor.state.tr.delete(expectedBeforePos, expectedBeforePos + 2))
      dispatchComposition(editor.view.dom, 'compositionend', '')

      // Simulate Chrome/ProseMirror spurious selection jump to start of box 1
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2))
      )

      expect(editor.state.selection.from).toBe(expectedBeforePos)
      expect(editor.state.selection.to).toBe(expectedBeforePos)
    } finally {
      editor.destroy()
    }
  })

  it('does not trigger mergePrevBoxBackward on Backspace immediately after compositionend', () => {
    const editor = new Editor({
      extensions: [
        BoxTimelineDocument,
        BoxBlock,
        DateDivider,
        StarterKit.configure({ document: false }),
      ],
      content: `
        <div data-type="box-block"><p>第一盒</p></div>
        <div data-type="date-divider" data-level="day" data-date="2026-12-18"></div>
        <div data-type="box-block"><p>第二盒</p></div>
      `,
    })

    try {
      let secondStartPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '第二盒') {
          secondStartPos = pos
          return false
        }
        return true
      })
      editor.commands.setTextSelection(secondStartPos)

      dispatchComposition(editor.view.dom, 'compositionstart', '')
      dispatchComposition(editor.view.dom, 'compositionend', '')

      editor.view.someProp('handleKeyDown', (fn) =>
        fn(
          editor.view,
          new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
        )
      )

      // Within the post-compositionend guard window, boxes must NOT merge
      let boxCount = 0
      editor.state.doc.forEach((n) => {
        if (n.type.name === 'boxBlock') boxCount += 1
      })
      expect(boxCount).toBe(2)
      expect(editor.state.doc.textContent).toContain('第一盒')
      expect(editor.state.doc.textContent).toContain('第二盒')
    } finally {
      editor.destroy()
    }
  })

  it('does not pull cursor back when compositionend commits text or user clicks/presses a real key', () => {
    const editor = createBoxEditor(`
      <div data-type="box-block"><p>第一段内容</p></div>
      <div data-type="box-block"><p>第二段内容</p></div>
    `)

    try {
      let secondStartPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '第二段内容') {
          secondStartPos = pos + 2
          return false
        }
        return true
      })
      editor.commands.setTextSelection(secondStartPos)

      // Case 1: real Chinese text committed -> compositionend has non-empty data
      dispatchComposition(editor.view.dom, 'compositionstart', '')
      editor.view.dispatch(editor.state.tr.insertText('你好', secondStartPos))
      dispatchComposition(editor.view.dom, 'compositionend', '你好')

      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2))
      )
      expect(editor.state.selection.from).toBe(2)

      // Case 2: cancelled compositionend followed by pointerdown clears pending restore
      editor.commands.setTextSelection(secondStartPos)
      dispatchComposition(editor.view.dom, 'compositionstart', '')
      dispatchComposition(editor.view.dom, 'compositionend', '')
      editor.view.dom.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2))
      )
      expect(editor.state.selection.from).toBe(2)

      // Case 3: cancelled compositionend followed by non-IME keydown clears pending restore
      editor.commands.setTextSelection(secondStartPos)
      dispatchComposition(editor.view.dom, 'compositionstart', '')
      dispatchComposition(editor.view.dom, 'compositionend', '')
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })
      )
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2))
      )
      expect(editor.state.selection.from).toBe(2)
    } finally {
      editor.destroy()
    }
  })

  it('skips BlockMetadata updatedAt mutation while editor.view.composing is true and updates once composing ends', async () => {
    const oldTs = Date.now() - 10_000
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        BlockMetadata.configure({ types: ['boxBlock'] }),
        StarterKit.configure({ document: false }),
      ],
      content: `<div data-type="box-block" data-block-id="b_ime_meta" data-created-at="${oldTs}" data-updated-at="${oldTs}"><p>初始文本</p></div>`,
    })

    try {
      const boxView = editor.view as unknown as { input: { composing: boolean } }
      boxView.input.composing = true

      editor.view.dispatch(editor.state.tr.insertText('a', 2))
      await Promise.resolve()
      expect(editor.state.doc.child(0).attrs.updatedAt).toBe(oldTs)

      boxView.input.composing = false
      editor.view.dispatch(editor.state.tr.insertText('b', 3))
      await Promise.resolve()
      expect(editor.state.doc.child(0).attrs.updatedAt).toBeGreaterThan(oldTs)
    } finally {
      editor.destroy()
    }
  })

  it('allows Heading InputRule to complete when # is committed via IME and Space follows with stale updatedAt', async () => {
    const oldTs = Date.now() - 10_000
    const editor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        BlockMetadata.configure({ types: ['boxBlock'] }),
        StarterKit.configure({ document: false }),
      ],
      content: `<div data-type="box-block" data-block-id="b_qq_ime" data-created-at="${oldTs}" data-updated-at="${oldTs}"><p></p></div>`,
    })

    try {
      const boxView = editor.view as unknown as { input: { composing: boolean } }
      // Step 1: QQ Pinyin inserts '#' inside composition while updatedAt stays stale
      boxView.input.composing = true
      editor.view.dispatch(editor.state.tr.insertText('#', 2))
      boxView.input.composing = false
      expect(editor.state.doc.child(0).attrs.updatedAt).toBe(oldTs)

      // Step 2: Normal Space fires handleTextInput with isComposing === false
      const { from, to } = editor.state.selection
      const handled = editor.view.someProp('handleTextInput', (f) =>
        f(editor.view, from, to, ' ', () => editor.state.tr.insertText(' ', from, to))
      )
      expect(handled).toBe(true)

      // Heading conversion must happen synchronously (not aborted by updatedAt mutation)
      const firstChild = editor.state.doc.child(0).child(0)
      expect(firstChild.type.name).toBe('heading')
      expect(firstChild.attrs.level).toBe(1)

      // Deferred updatedAt still flushes on the next microtask
      await Promise.resolve()
      expect(editor.state.doc.child(0).attrs.updatedAt).toBeGreaterThan(oldTs)
    } finally {
      editor.destroy()
    }
  })

  it('recovers DOM focus and caret when cancelled compositionend blurs view.dom and clears native selection', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const editor = new Editor({
      element: host,
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
      ],
      content: `<div data-type="box-block"><p>第一段内容</p></div>`,
    })

    const hasFocusSpy = vi.spyOn(document, 'hasFocus').mockReturnValue(true)

    try {
      let targetPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '第一段内容') {
          targetPos = pos + 2
          return false
        }
        return true
      })
      expect(targetPos).toBeGreaterThan(0)

      editor.view.dom.focus()
      editor.commands.setTextSelection(targetPos)
      expect(document.activeElement).toBe(editor.view.dom)

      dispatchComposition(editor.view.dom, 'compositionstart', '')
      editor.view.dispatch(editor.state.tr.insertText('ni', targetPos))
      editor.view.dispatch(editor.state.tr.delete(targetPos, targetPos + 2))
      dispatchComposition(editor.view.dom, 'compositionend', '')

      // Simulate Chrome losing native DOM focus & clearing Selection after Backspace cancels IME
      window.getSelection()?.removeAllRanges()
      editor.view.dom.blur()
      expect(document.activeElement).not.toBe(editor.view.dom)

      await new Promise((resolve) => setTimeout(resolve, 60))

      expect(document.activeElement).toBe(editor.view.dom)
      const sel = window.getSelection()
      expect(sel?.rangeCount).toBe(1)
      expect(sel?.focusNode && editor.view.dom.contains(sel.focusNode)).toBe(true)
    } finally {
      hasFocusSpy.mockRestore()
      editor.destroy()
      host.remove()
    }
  })

  it('does not steal focus back when user deliberately clicks an external input during IME composition', async () => {
    const host = document.createElement('div')
    const externalInput = document.createElement('input')
    document.body.appendChild(host)
    document.body.appendChild(externalInput)

    const editor = new Editor({
      element: host,
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
      ],
      content: `<div data-type="box-block"><p>正文内容</p></div>`,
    })

    try {
      editor.view.dom.focus()
      editor.commands.setTextSelection(2)
      dispatchComposition(editor.view.dom, 'compositionstart', '')

      window.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      externalInput.focus()
      dispatchComposition(editor.view.dom, 'compositionend', '')

      await new Promise((resolve) => setTimeout(resolve, 60))
      expect(document.activeElement).toBe(externalInput)
    } finally {
      editor.destroy()
      host.remove()
      externalInput.remove()
    }
  })
})

describe('Block image Backspace and Delete handling', () => {
  const pressKey = (editor: Editor, key: 'Backspace' | 'Delete') =>
    editor.view.someProp('handleKeyDown', (fn) =>
      fn(editor.view, new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    )

  it('deletes only-child image on GapCursor-after or NodeSelection and leaves an empty paragraph', () => {
    const editor = createBoxEditor(
      `<div data-type="box-block"><img src="https://example.com/a.png" alt="A" /></div>`
    )
    try {
      let imgPos = -1
      let imgSize = 0
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          imgPos = pos
          imgSize = node.nodeSize
          return false
        }
        return true
      })
      expect(imgPos).toBeGreaterThan(0)

      // GapCursor after image + Backspace
      editor.view.dispatch(
        editor.state.tr.setSelection(new GapCursor(editor.state.doc.resolve(imgPos + imgSize)))
      )
      expect(pressKey(editor, 'Backspace')).toBe(true)
      expect(editor.state.doc.child(0).childCount).toBe(1)
      expect(editor.state.doc.child(0).firstChild?.type.name).toBe('paragraph')
      expect(editor.state.selection instanceof TextSelection).toBe(true)

      // Undo and test NodeSelection + Backspace
      editor.commands.undo()
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, imgPos))
      )
      expect(pressKey(editor, 'Backspace')).toBe(true)
      expect(editor.state.doc.child(0).firstChild?.type.name).toBe('paragraph')

      // Undo and test NodeSelection + Delete
      editor.commands.undo()
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, imgPos))
      )
      expect(pressKey(editor, 'Delete')).toBe(true)
      expect(editor.state.doc.child(0).firstChild?.type.name).toBe('paragraph')
    } finally {
      editor.destroy()
    }
  })

  it('deletes image after a paragraph and moves cursor to the end of that paragraph', () => {
    const editor = createBoxEditor(
      `<div data-type="box-block"><p>前文</p><img src="https://example.com/a.png" alt="A" /></div>`
    )
    try {
      let imgPos = -1
      let imgSize = 0
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          imgPos = pos
          imgSize = node.nodeSize
          return false
        }
        return true
      })

      editor.view.dispatch(
        editor.state.tr.setSelection(new GapCursor(editor.state.doc.resolve(imgPos + imgSize)))
      )
      expect(pressKey(editor, 'Backspace')).toBe(true)
      expect(editor.state.doc.child(0).childCount).toBe(1)
      expect(editor.state.doc.child(0).firstChild?.textContent).toBe('前文')
      expect(editor.state.selection instanceof TextSelection).toBe(true)
      expect(editor.state.selection.$from.parentOffset).toBe(2)
    } finally {
      editor.destroy()
    }
  })

  it('deletes the first image when Backspace is pressed on GapCursor between two consecutive images', () => {
    const editor = createBoxEditor(
      `<div data-type="box-block"><img src="https://example.com/1.png" alt="第一张" /><img src="https://example.com/2.png" alt="第二张" /></div>`
    )
    try {
      const positions: number[] = []
      let firstSize = 0
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          positions.push(pos)
          if (positions.length === 1) firstSize = node.nodeSize
        }
        return true
      })
      expect(positions).toHaveLength(2)

      // GapCursor between img1 and img2
      editor.view.dispatch(
        editor.state.tr.setSelection(new GapCursor(editor.state.doc.resolve(positions[0] + firstSize)))
      )
      expect(pressKey(editor, 'Backspace')).toBe(true)
      const box = editor.state.doc.child(0)
      expect(box.childCount).toBe(1)
      expect(box.firstChild?.attrs.alt).toBe('第二张')
      expect(editor.state.selection instanceof GapCursor).toBe(true)
    } finally {
      editor.destroy()
    }
  })

  it('removes empty paragraph immediately after image on 1st Backspace and deletes image on 2nd', () => {
    const editor = createBoxEditor(
      `<div data-type="box-block"><img src="https://example.com/a.png" alt="A" /><p></p></div>`
    )
    try {
      let emptyParaTextPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph') {
          emptyParaTextPos = pos + 1
          return false
        }
        return true
      })
      editor.commands.setTextSelection(emptyParaTextPos)

      expect(pressKey(editor, 'Backspace')).toBe(true)
      expect(editor.state.doc.child(0).childCount).toBe(1)
      expect(editor.state.doc.child(0).firstChild?.type.name).toBe('image')
      expect(editor.state.selection instanceof GapCursor).toBe(true)

      expect(pressKey(editor, 'Backspace')).toBe(true)
      expect(editor.state.doc.child(0).childCount).toBe(1)
      expect(editor.state.doc.child(0).firstChild?.type.name).toBe('paragraph')
    } finally {
      editor.destroy()
    }
  })

  it('handles Backspace on GapCursor before image after empty paragraph and non-empty paragraph', () => {
    const editor1 = createBoxEditor(
      `<div data-type="box-block"><p></p><img src="https://example.com/a.png" alt="A" /></div>`
    )
    try {
      let imgPos = -1
      editor1.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          imgPos = pos
          return false
        }
        return true
      })
      editor1.view.dispatch(
        editor1.state.tr.setSelection(new GapCursor(editor1.state.doc.resolve(imgPos)))
      )
      expect(pressKey(editor1, 'Backspace')).toBe(true)
      expect(editor1.state.doc.child(0).childCount).toBe(1)
      expect(editor1.state.doc.child(0).firstChild?.type.name).toBe('image')
      expect(editor1.state.selection instanceof GapCursor).toBe(true)
    } finally {
      editor1.destroy()
    }

    const editor2 = createBoxEditor(
      `<div data-type="box-block"><p>标题文字</p><img src="https://example.com/a.png" alt="A" /></div>`
    )
    try {
      let imgPos = -1
      editor2.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          imgPos = pos
          return false
        }
        return true
      })
      editor2.view.dispatch(
        editor2.state.tr.setSelection(new GapCursor(editor2.state.doc.resolve(imgPos)))
      )
      expect(pressKey(editor2, 'Backspace')).toBe(true)
      expect(editor2.state.doc.child(0).childCount).toBe(2)
      expect(editor2.state.selection instanceof TextSelection).toBe(true)
      expect(editor2.state.selection.$from.parent.textContent).toBe('标题文字')
      expect(editor2.state.selection.$from.parentOffset).toBe(4)
    } finally {
      editor2.destroy()
    }
  })

  it('unwraps nested box on Backspace before its first-child image (both at index 0 and after a paragraph)', () => {
    const editorFirst = createBoxEditor(
      `<div data-type="box-block"><div data-type="box-block"><img src="https://example.com/a.png" alt="A" /></div></div>`
    )
    try {
      let imgPos = -1
      editorFirst.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          imgPos = pos
          return false
        }
        return true
      })
      editorFirst.view.dispatch(
        editorFirst.state.tr.setSelection(new GapCursor(editorFirst.state.doc.resolve(imgPos)))
      )
      expect(pressKey(editorFirst, 'Backspace')).toBe(true)
      expect(editorFirst.state.doc.child(0).childCount).toBe(1)
      expect(editorFirst.state.doc.child(0).firstChild?.type.name).toBe('image')
      expect(editorFirst.state.selection instanceof GapCursor).toBe(true)
    } finally {
      editorFirst.destroy()
    }

    const editorAfterPara = createBoxEditor(
      `<div data-type="box-block"><p>外层段落</p><div data-type="box-block"><img src="https://example.com/a.png" alt="A" /></div></div>`
    )
    try {
      let imgPos = -1
      editorAfterPara.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          imgPos = pos
          return false
        }
        return true
      })
      editorAfterPara.view.dispatch(
        editorAfterPara.state.tr.setSelection(new GapCursor(editorAfterPara.state.doc.resolve(imgPos)))
      )
      expect(pressKey(editorAfterPara, 'Backspace')).toBe(true)
      const outer = editorAfterPara.state.doc.child(0)
      expect(outer.childCount).toBe(2)
      expect(outer.child(0).type.name).toBe('paragraph')
      expect(outer.child(1).type.name).toBe('image')
      expect(editorAfterPara.state.selection instanceof GapCursor).toBe(true)
      expect(editorAfterPara.state.selection.$from.nodeAfter?.type.name).toBe('image')
    } finally {
      editorAfterPara.destroy()
    }
  })

  it('merges sibling box into previous box on Backspace before image (empty prev box & dateDivider)', () => {
    const editorEmptyPrev = createBoxEditor(
      `<div data-type="box-block"><p></p></div><div data-type="box-block"><img src="https://example.com/a.png" alt="A" /></div>`
    )
    try {
      let imgPos = -1
      editorEmptyPrev.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          imgPos = pos
          return false
        }
        return true
      })
      editorEmptyPrev.view.dispatch(
        editorEmptyPrev.state.tr.setSelection(new GapCursor(editorEmptyPrev.state.doc.resolve(imgPos)))
      )
      expect(pressKey(editorEmptyPrev, 'Backspace')).toBe(true)
      expect(editorEmptyPrev.state.doc.childCount).toBe(1)
      expect(editorEmptyPrev.state.doc.child(0).childCount).toBe(1)
      expect(editorEmptyPrev.state.doc.child(0).firstChild?.type.name).toBe('image')
      expect(editorEmptyPrev.state.selection instanceof GapCursor).toBe(true)
    } finally {
      editorEmptyPrev.destroy()
    }

    const editorDivider = new Editor({
      extensions: [
        BoxTimelineDocument,
        BoxBlock,
        DateDivider,
        StarterKit.configure({ document: false, trailingNode: false }),
        Image,
      ],
      content: {
        type: 'doc',
        content: [
          {
            type: 'boxBlock',
            attrs: { blockId: 'b1', width: 100, collapsed: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: '上盒' }] }],
          },
          {
            type: 'dateDivider',
            attrs: { blockId: 'd1', level: 'day', date: '2026-12-24', collapsed: false },
          },
          {
            type: 'boxBlock',
            attrs: { blockId: 'b2', width: 100, collapsed: false },
            content: [{ type: 'image', attrs: { src: 'https://example.com/a.png', alt: 'A' } }],
          },
        ],
      },
    })
    try {
      let imgPos = -1
      editorDivider.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          imgPos = pos
          return false
        }
        return true
      })
      editorDivider.view.dispatch(
        editorDivider.state.tr.setSelection(new GapCursor(editorDivider.state.doc.resolve(imgPos)))
      )
      expect(pressKey(editorDivider, 'Backspace')).toBe(true)
      expect(editorDivider.state.doc.childCount).toBe(1)
      expect(editorDivider.state.doc.child(0).type.name).toBe('boxBlock')
      expect(editorDivider.state.doc.child(0).childCount).toBe(2)
      expect(editorDivider.state.doc.child(0).child(0).textContent).toBe('上盒')
      expect(editorDivider.state.doc.child(0).child(1).type.name).toBe('image')
      expect(editorDivider.state.selection instanceof GapCursor).toBe(true)
      expect(editorDivider.state.selection.$from.nodeAfter?.type.name).toBe('image')
    } finally {
      editorDivider.destroy()
    }
  })
})

describe('box height helpers and schema attributes', () => {
  it('normalizes box height values correctly', () => {
    expect(normalizeBoxHeight(null)).toBeNull()
    expect(normalizeBoxHeight(undefined)).toBeNull()
    expect(normalizeBoxHeight('')).toBeNull()
    expect(normalizeBoxHeight(0)).toBeNull()
    expect(normalizeBoxHeight(-50)).toBeNull()
    expect(normalizeBoxHeight(Number.NaN)).toBeNull()
    expect(normalizeBoxHeight(40)).toBe(MIN_BOX_HEIGHT)
    expect(normalizeBoxHeight('240.6')).toBe(241)
  })

  it('clamps drag height between minHeight and naturalMaxHeight and snaps within 2px of max', () => {
    expect(clampBoxHeightDrag(40, 400)).toEqual({ height: MIN_BOX_HEIGHT, isAtMax: false })
    expect(clampBoxHeightDrag(250, 400)).toEqual({ height: 250, isAtMax: false })
    expect(clampBoxHeightDrag(398, 400)).toEqual({ height: 400, isAtMax: true })
    expect(clampBoxHeightDrag(520, 400)).toEqual({ height: 400, isAtMax: true })
    expect(clampBoxHeightDrag(Number.NaN, 400)).toEqual({ height: 400, isAtMax: true })
    // Short box where naturalMaxHeight < MIN_BOX_HEIGHT
    expect(clampBoxHeightDrag(20, 60)).toEqual({ height: 60, isAtMax: true })
  })

  it('toggles height on double-click with lastHeight memory and default fallback', () => {
    expect(resolveBoxHeightDoubleClick(220, 180)).toEqual({ height: null, lastHeight: 220 })
    expect(resolveBoxHeightDoubleClick(null, 220)).toEqual({ height: 220, lastHeight: 220 })
    expect(resolveBoxHeightDoubleClick(null, null)).toEqual({
      height: DEFAULT_BOX_HEIGHT,
      lastHeight: DEFAULT_BOX_HEIGHT,
    })
  })

  it('round-trips data-height and data-last-height through parseHTML and renderHTML', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block" data-height="260" data-last-height="320"><p>窗口盒子</p></div>'
    )
    try {
      const box = editor.state.doc.child(0)
      expect(box.attrs.height).toBe(260)
      expect(box.attrs.lastHeight).toBe(320)

      const html = editor.getHTML()
      expect(html).toContain('data-height="260"')
      expect(html).toContain('data-last-height="320"')

      editor.commands.setContent('<div data-type="box-block"><p>普通盒子</p></div>')
      expect(editor.state.doc.child(0).attrs.height).toBeNull()
      expect(editor.state.doc.child(0).attrs.lastHeight).toBeNull()
      expect(editor.getHTML()).not.toContain('data-height=')
      expect(editor.getHTML()).not.toContain('data-last-height=')
    } finally {
      editor.destroy()
    }
  })

  it('resets height and lastHeight on newly inserted sibling box', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block" data-height="220" data-last-height="220"><p>前半后半</p></div>'
    )
    try {
      editor.commands.setTextSelection(3)
      expect(editor.commands.insertSiblingBox()).toBe(true)
      expect(editor.state.doc.childCount).toBe(2)
      expect(editor.state.doc.child(0).attrs.height).toBe(220)
      expect(editor.state.doc.child(0).attrs.lastHeight).toBe(220)
      expect(editor.state.doc.child(1).attrs.height).toBeNull()
      expect(editor.state.doc.child(1).attrs.lastHeight).toBeNull()
    } finally {
      editor.destroy()
    }
  })
})
