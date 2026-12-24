import type { Editor } from '@tiptap/core'
import { Extension, Node, mergeAttributes } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state'
import { liftTarget } from '@tiptap/pm/transform'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { BoxNodeView } from '../components/BoxNodeView'
import {
  getBoxTagBindings,
  getTagIdsFromBindings,
  mergeBoxTagBindings,
  type BoxTagBinding,
} from '../../utils/tag-instance'
import {
  createBoxDropAssistPlugin,
  createImageSideCursorPlugin,
  createImeCompositionGuardPlugin,
  isImeComposingOrJustEnded,
} from './box-block-plugins'

export {
  boxDropAssistPluginKey,
  getImageSideCursor,
  imageSideCursorPluginKey,
  imeCompositionGuardPluginKey,
  isImeComposingOrJustEnded,
  moveBoxBlockRelative,
  resolveBoxShellTarget,
} from './box-block-plugins'

export const SNAP_WIDTHS = [25, 33, 50, 66, 75, 100] as const
const SNAP_THRESHOLD = 2.5
const MIN_BOX_WIDTH = 20
const MAX_BOX_WIDTH = 100
export const MIN_BOX_HEIGHT = 80
export const DEFAULT_BOX_HEIGHT = 300

/**
 * Normalize a persisted or attribute box height in px.
 * Returns null for unset/invalid/non-positive values (meaning auto-expanding).
 */
export function normalizeBoxHeight(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const parsed = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  return Math.max(MIN_BOX_HEIGHT, Math.round(parsed))
}

/**
 * Clamp a dragged box height between minHeight and naturalMaxHeight.
 * Within 2px of naturalMaxHeight snaps to unconstrained max (isAtMax: true).
 */
export function clampBoxHeightDrag(
  rawHeight: number,
  naturalMaxHeight: number,
  minHeight = MIN_BOX_HEIGHT
): { height: number; isAtMax: boolean } {
  const effectiveMax = Math.max(1, Math.round(naturalMaxHeight))
  const effectiveMin = Math.min(minHeight, effectiveMax)
  if (!Number.isFinite(rawHeight)) {
    return { height: effectiveMax, isAtMax: true }
  }
  const clamped = Math.min(effectiveMax, Math.max(effectiveMin, Math.round(rawHeight)))
  const isAtMax = clamped >= effectiveMax - 2
  return {
    height: isAtMax ? effectiveMax : clamped,
    isAtMax,
  }
}

/**
 * Toggle box height on double-click of the bottom resize handle.
 */
export function resolveBoxHeightDoubleClick(
  attrHeight: number | null,
  attrLastHeight: number | null
): { height: number | null; lastHeight: number | null } {
  if (attrHeight != null) {
    return { height: null, lastHeight: attrHeight }
  }
  const target = attrLastHeight ?? DEFAULT_BOX_HEIGHT
  return { height: target, lastHeight: target }
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    boxBlock: {
      insertSiblingBox: () => ReturnType
      insertNestedBox: () => ReturnType
      exitToParentBoxNextLine: () => ReturnType
      wrapParagraphInNestedBox: () => ReturnType
      wrapBlockAtPosInNestedBox: (pos: number) => ReturnType
      mergeNextBoxForward: () => ReturnType
      mergePrevBoxBackward: () => ReturnType
      handleImageBackspace: () => ReturnType
      handleImageDelete: () => ReturnType
    }
  }
}

/**
 * Clamp width percentage to [20, 100] and snap to common column fractions unless disabled.
 */
export function snapBoxWidth(rawPercent: number, disableSnap = false): number {
  if (!Number.isFinite(rawPercent)) return MAX_BOX_WIDTH
  const clamped = Math.min(MAX_BOX_WIDTH, Math.max(MIN_BOX_WIDTH, rawPercent))
  if (!disableSnap) {
    for (const target of SNAP_WIDTHS) {
      if (Math.abs(clamped - target) <= SNAP_THRESHOLD) {
        return target
      }
    }
  }
  return Math.round(clamped)
}

function firstNonEmptyLine(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed) return trimmed
  }
  return null
}

/**
 * Extract a single-line summary from the first child of a boxBlock.
 */
export function getBoxSummaryText(node: ProseMirrorNode): string {
  const firstChild = node.firstChild
  if (!firstChild) return '空盒子'

  const typeName = firstChild.type.name

  if (typeName === 'columnLayout') {
    const firstCol = firstChild.firstChild
    if (firstCol && firstCol.type.name === 'column' && firstCol.firstChild) {
      return getBoxSummaryText(firstCol)
    }
    return '空盒子'
  }

  if (typeName === 'boxBlock') {
    const nested = getBoxSummaryText(firstChild)
    return nested === '空盒子' ? '嵌套盒子' : `↳ ${nested}`
  }

  if (typeName === 'image') {
    const alt = typeof firstChild.attrs?.alt === 'string' ? firstChild.attrs.alt.trim() : ''
    return `[图片] ${alt || '未命名图片'}`
  }

  if (typeName === 'assetFile') {
    const name = typeof firstChild.attrs?.name === 'string' ? firstChild.attrs.name.trim() : ''
    return `[文件] ${name || '未命名文件'}`
  }

  if (typeName === 'rawHtmlBlock') {
    const rawHtml = typeof firstChild.attrs?.html === 'string' ? firstChild.attrs.html : ''
    const plain = rawHtml
      .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, '')
    return firstNonEmptyLine(plain) || '[HTML 块]'
  }

  if (typeName === 'horizontalRule') {
    return '[分割线]'
  }

  if (typeName === 'blockMath') {
    const latex = typeof firstChild.attrs?.latex === 'string' ? firstChild.attrs.latex.trim() : ''
    return latex ? `[公式] ${latex}` : '[公式]'
  }

  const text = firstChild.textBetween(0, firstChild.content.size, '\n', '\n')
  return firstNonEmptyLine(text) || '空盒子'
}

function findClosestBoxBlockDepth($pos: ResolvedPos): number | null {
  for (let d = $pos.depth; d >= 1; d--) {
    if ($pos.node(d).type.name === 'boxBlock') {
      return d
    }
  }
  return null
}

function mergeBoxTagAttrs(
  firstBox: ProseMirrorNode,
  secondBox: ProseMirrorNode
): { tags: string[]; tagInstances: BoxTagBinding[] } {
  const firstTags: string[] = Array.isArray(firstBox.attrs.tags) ? firstBox.attrs.tags : []
  const secondTags: string[] = Array.isArray(secondBox.attrs.tags) ? secondBox.attrs.tags : []
  const tagInstances = mergeBoxTagBindings(
    getBoxTagBindings(firstBox.attrs),
    getBoxTagBindings(secondBox.attrs)
  )
  const tags = Array.from(
    new Set([...firstTags, ...secondTags, ...getTagIdsFromBindings(tagInstances)])
  )
  return { tags, tagInstances }
}

function isEmptySingleTextblockBox(box: ProseMirrorNode): boolean {
  return (
    box.childCount === 1 &&
    Boolean(box.firstChild?.isTextblock) &&
    box.firstChild!.content.size === 0
  )
}

function commitMergedBox(
  tr: Transaction,
  from: number,
  to: number,
  mergedBox: ProseMirrorNode,
  interveningDividers: ProseMirrorNode[],
  cursorPos: number,
  bias = 1
): void {
  tr.replaceWith(
    from,
    to,
    interveningDividers.length > 0 ? [mergedBox, ...interveningDividers] : mergedBox
  )
  tr.setSelection(
    TextSelection.near(tr.doc.resolve(Math.min(cursorPos, tr.doc.content.size)), bias)
  )
  tr.setMeta('blockContainerMerged', true)
  tr.setMeta('skipAutoDateDivider', true)
}

function isGapCursorBlockNode(node: ProseMirrorNode | null | undefined): boolean {
  if (!node) return false
  return node.type.name === 'image' || (node.isAtom && !node.isTextblock)
}

function deleteBlockImageAtPos(
  state: Editor['state'],
  tr: Transaction,
  imgPos: number,
  imgNode: ProseMirrorNode
): void {
  const $imgPos = state.doc.resolve(imgPos)
  const parent = $imgPos.parent
  const childIndex = $imgPos.index($imgPos.depth)
  const paragraphType = state.schema.nodes.paragraph

  if (
    parent.childCount === 1 &&
    paragraphType &&
    parent.type.contentMatch.matchType(paragraphType)
  ) {
    tr.replaceWith(imgPos, imgPos + imgNode.nodeSize, paragraphType.create())
    tr.setSelection(TextSelection.create(tr.doc, imgPos + 1))
    return
  }

  tr.delete(imgPos, imgPos + imgNode.nodeSize)
  const clampedPos = Math.min(imgPos, tr.doc.content.size)
  if (childIndex > 0) {
    const prevSibling = parent.child(childIndex - 1)
    if (isGapCursorBlockNode(prevSibling)) {
      tr.setSelection(new GapCursor(tr.doc.resolve(clampedPos)))
    } else {
      tr.setSelection(TextSelection.near(tr.doc.resolve(clampedPos), -1))
    }
  } else {
    const nextSibling = tr.doc.nodeAt(clampedPos)
    if (isGapCursorBlockNode(nextSibling)) {
      tr.setSelection(new GapCursor(tr.doc.resolve(clampedPos)))
    } else {
      tr.setSelection(TextSelection.near(tr.doc.resolve(clampedPos), 1))
    }
  }
}

export const BoxDocument = Document.extend({
  content: 'boxBlock+',
})

export const BoxBlock = Node.create({
  name: 'boxBlock',
  priority: 1000,
  group: 'block',
  content: 'block+',
  defining: true,
  draggable: true,

  addAttributes() {
    return {
      width: {
        default: 100,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-width')
          if (!raw) return 100
          const parsed = Number(raw)
          return Number.isFinite(parsed)
            ? Math.min(MAX_BOX_WIDTH, Math.max(MIN_BOX_WIDTH, Math.round(parsed)))
            : 100
        },
        renderHTML: (attributes) => {
          return { 'data-width': String(attributes.width ?? 100) }
        },
      },
      collapsed: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-collapsed') === 'true',
        renderHTML: (attributes) => {
          if (!attributes.collapsed) return {}
          return { 'data-collapsed': 'true' }
        },
      },
      backgroundColor: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-bg-color') || null,
        renderHTML: (attributes) => {
          if (!attributes.backgroundColor) return {}
          return { 'data-bg-color': String(attributes.backgroundColor) }
        },
      },
      height: {
        default: null,
        parseHTML: (element) => normalizeBoxHeight(element.getAttribute('data-height')),
        renderHTML: (attributes) => {
          if (attributes.height == null) return {}
          return { 'data-height': String(attributes.height) }
        },
      },
      lastHeight: {
        default: null,
        parseHTML: (element) => normalizeBoxHeight(element.getAttribute('data-last-height')),
        renderHTML: (attributes) => {
          if (attributes.lastHeight == null) return {}
          return { 'data-last-height': String(attributes.lastHeight) }
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="box-block"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'box-block' }), 0]
  },

  addNodeView() {
    return ReactNodeViewRenderer(BoxNodeView)
  },

  addExtensions() {
    return [BoxSafeClearNodes]
  },

  addProseMirrorPlugins() {
    return [
      createBoxDropAssistPlugin(),
      createImageSideCursorPlugin(),
      createImeCompositionGuardPlugin(),
    ]
  },

  addCommands() {
    return {
      insertSiblingBox:
        () =>
        ({ state, tr, dispatch }) => {
          if (
            tr.selection instanceof NodeSelection &&
            tr.selection.node.type.name === 'rawHtmlBlock'
          ) {
            return false
          }

          const boxType = state.schema.nodes.boxBlock
          const paragraphType = state.schema.nodes.paragraph
          if (!boxType || !paragraphType) return false

          if (!tr.selection.empty) {
            tr.deleteSelection()
          }

          const { $from } = tr.selection
          const depth = findClosestBoxBlockDepth($from)

          if (depth !== null) {
            const boxNode = $from.node(depth)
            const boxPos = $from.before(depth)
            const boxEndPos = $from.after(depth)
            const childIndex = $from.index(depth)

            const headChildren: ProseMirrorNode[] = []
            const tailChildren: ProseMirrorNode[] = []

            if ($from.depth === depth + 1 && $from.parent.isTextblock) {
              const textBlock = $from.parent
              const offset = $from.parentOffset
              const size = textBlock.content.size

              for (let i = 0; i < childIndex; i++) {
                headChildren.push(boxNode.child(i))
              }

              if (offset > 0 && offset < size) {
                headChildren.push(
                  textBlock.type.create(
                    textBlock.attrs,
                    textBlock.content.cut(0, offset),
                    textBlock.marks
                  )
                )
                tailChildren.push(
                  textBlock.type.create(
                    textBlock.attrs,
                    textBlock.content.cut(offset, size),
                    textBlock.marks
                  )
                )
              } else if (offset === 0) {
                tailChildren.push(textBlock)
              } else {
                headChildren.push(textBlock)
              }

              for (let i = childIndex + 1; i < boxNode.childCount; i++) {
                tailChildren.push(boxNode.child(i))
              }
            } else if ($from.depth === depth) {
              for (let i = 0; i < boxNode.childCount; i++) {
                if (i < childIndex) headChildren.push(boxNode.child(i))
                else tailChildren.push(boxNode.child(i))
              }
            } else {
              for (let i = 0; i < boxNode.childCount; i++) {
                if (i <= childIndex) headChildren.push(boxNode.child(i))
                else tailChildren.push(boxNode.child(i))
              }
            }

            if (headChildren.length === 0) headChildren.push(paragraphType.create())
            if (tailChildren.length === 0) tailChildren.push(paragraphType.create())

            const updatedFirstBox = boxType.create(boxNode.attrs, headChildren)
            const newSiblingBox = boxType.create(
              {
                ...boxNode.attrs,
                blockId: null,
                syncGroupId: null,
                createdAt: null,
                updatedAt: null,
                customCreatedAt: null,
                customCreatedAtHasTime: true,
                timestampSource: 'auto',
                tags: [],
                tagInstances: [],
                collapsed: false,
                backgroundColor: null,
                height: null,
                lastHeight: null,
                width: boxNode.attrs.width ?? 100,
              },
              tailChildren
            )

            if (dispatch) {
              tr.replaceWith(boxPos, boxEndPos, [updatedFirstBox, newSiblingBox])
              const newBoxStart = boxPos + updatedFirstBox.nodeSize
              const cursorPos = Math.min(newBoxStart + 1, tr.doc.content.size)
              tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos), 1))
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          const insertPos = tr.doc.content.size
          const newBox = boxType.create(
            { width: 100, collapsed: false },
            paragraphType.create()
          )

          if (dispatch) {
            tr.insert(insertPos, newBox)
            const cursorPos = Math.min(insertPos + 2, tr.doc.content.size)
            tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos)))
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      insertNestedBox:
        () =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          const paragraphType = state.schema.nodes.paragraph
          if (!boxType || !paragraphType) return false

          const { $from } = state.selection
          const depth = findClosestBoxBlockDepth($from)
          if (depth === null) return false

          const parentPos = $from.before(depth)
          const parentNode = $from.node(depth)
          const insertPos =
            $from.depth >= depth + 1 ? $from.after(depth + 1) : $from.end(depth)
          const newBox = boxType.create(
            { width: 100, collapsed: false },
            paragraphType.create()
          )

          if (dispatch) {
            if (parentNode.attrs.collapsed) {
              tr.setNodeMarkup(parentPos, undefined, {
                ...parentNode.attrs,
                collapsed: false,
              })
            }
            tr.insert(insertPos, newBox)
            const cursorPos = Math.min(insertPos + 2, tr.doc.content.size)
            tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos)))
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      exitToParentBoxNextLine:
        () =>
        ({ state, tr, dispatch }) => {
          if (
            tr.selection instanceof NodeSelection &&
            tr.selection.node.type.name === 'rawHtmlBlock'
          ) {
            return false
          }

          const paragraphType = state.schema.nodes.paragraph
          if (!paragraphType) return false

          const { $from } = state.selection
          let innerDepth: number | null = null
          let parentDepth: number | null = null
          for (let d = $from.depth; d >= 1; d--) {
            if ($from.node(d).type.name === 'boxBlock') {
              if (innerDepth === null) innerDepth = d
              else {
                parentDepth = d
                break
              }
            }
          }

          if (innerDepth === null || parentDepth === null) return false

          const afterInnerPos = $from.after(innerDepth)
          const nextNode = state.doc.nodeAt(afterInnerPos)

          if (dispatch) {
            if (
              !nextNode ||
              nextNode.type.name !== 'paragraph' ||
              nextNode.content.size !== 0
            ) {
              tr.insert(afterInnerPos, paragraphType.create())
            }
            tr.setSelection(TextSelection.near(tr.doc.resolve(afterInnerPos + 1)))
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      wrapParagraphInNestedBox:
        () =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          const paragraphType = state.schema.nodes.paragraph
          if (!boxType || !paragraphType) return false

          const { selection } = state
          const { $from } = selection

          // 情况 1：块级图片左侧（GapCursor 或 empty）按 Tab 将图片原地包裹进子盒
          if (
            (selection instanceof GapCursor || selection.empty) &&
            $from.parent.type.name === 'boxBlock' &&
            $from.nodeAfter?.type.name === 'image'
          ) {
            const imgPos = $from.pos
            const imgNode = $from.nodeAfter
            const newBox = boxType.create({ width: 100, collapsed: false }, imgNode)
            if (dispatch) {
              tr.replaceWith(imgPos, imgPos + imgNode.nodeSize, newBox)
              tr.setSelection(new GapCursor(tr.doc.resolve(imgPos + 1)))
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          if (!selection.empty) return false
          if (
            $from.parent.type.name !== 'paragraph' &&
            $from.parent.type.name !== 'heading'
          ) {
            return false
          }
          if ($from.depth < 2 || $from.node($from.depth - 1)?.type.name !== 'boxBlock') {
            return false
          }

          // 情况 2a：段落或标题行首按 Tab 将整块包裹进子盒
          if ($from.parentOffset === 0) {
            const paraPos = $from.before($from.depth)
            const paraNode = $from.parent
            const newBox = boxType.create({ width: 100, collapsed: false }, paraNode)

            if (dispatch) {
              tr.replaceWith(paraPos, paraPos + paraNode.nodeSize, newBox)
              tr.setSelection(
                TextSelection.near(
                  tr.doc.resolve(Math.min(paraPos + 2, tr.doc.content.size))
                )
              )
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          // 情况 2b：段落中间的行内图片左侧按 Tab 将该行内图抽离包裹成新子盒
          const inlineImgNode = $from.nodeAfter
          if (inlineImgNode?.type.name === 'inlineImage') {
            const inlineImgPos = $from.pos
            const afterParaPos = $from.after($from.depth)
            const newBox = boxType.create(
              { width: 100, collapsed: false },
              paragraphType.create(null, inlineImgNode)
            )

            if (dispatch) {
              tr.delete(inlineImgPos, inlineImgPos + inlineImgNode.nodeSize)
              const mappedAfterPara = tr.mapping.map(afterParaPos)
              tr.insert(mappedAfterPara, newBox)
              tr.setSelection(
                TextSelection.near(
                  tr.doc.resolve(Math.min(mappedAfterPara + 2, tr.doc.content.size))
                )
              )
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          return false
        },

      wrapBlockAtPosInNestedBox:
        (pos: number) =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          if (!boxType || !Number.isInteger(pos) || pos < 0 || pos >= state.doc.content.size) {
            return false
          }

          const node = state.doc.nodeAt(pos)
          if (!node || node.type.name === 'boxBlock' || node.type.name === 'dateDivider') {
            return false
          }

          const $pos = state.doc.resolve(pos)
          if ($pos.parent.type.name !== 'boxBlock') {
            return false
          }

          const newBox = boxType.create({ width: 100, collapsed: false }, node)
          if (dispatch) {
            tr.replaceWith(pos, pos + node.nodeSize, newBox)
            if (node.type.name === 'image') {
              tr.setSelection(new GapCursor(tr.doc.resolve(pos + 1)))
            } else {
              tr.setSelection(
                TextSelection.near(
                  tr.doc.resolve(Math.min(pos + 1, tr.doc.content.size)),
                  1
                )
              )
            }
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      mergeNextBoxForward:
        () =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          if (!boxType) return false

          const { selection } = state
          if (!selection.empty) return false

          const { $from } = selection
          const depth = findClosestBoxBlockDepth($from)
          if (depth === null) return false

          const curBox = $from.node(depth)
          if (
            $from.depth !== depth + 1 ||
            $from.index(depth) !== curBox.childCount - 1 ||
            !$from.parent.isTextblock ||
            $from.parentOffset !== $from.parent.content.size
          ) {
            return false
          }

          const curPos = $from.before(depth)
          const curEndPos = $from.after(depth)
          let nextPos = curEndPos
          let nextNode = state.doc.nodeAt(nextPos)
          const interveningDividers: ProseMirrorNode[] = []
          while (nextNode && nextNode.type.name === 'dateDivider') {
            interveningDividers.push(nextNode)
            nextPos += nextNode.nodeSize
            nextNode = state.doc.nodeAt(nextPos)
          }

          if (!nextNode || nextNode.type.name !== 'boxBlock') {
            // Do not let default joinForward pull a trailing dateDivider into curBox
            return nextPos > curEndPos
          }

          const mergedTagAttrs = mergeBoxTagAttrs(curBox, nextNode)

          if (isEmptySingleTextblockBox(curBox)) {
            const mergedBox = boxType.create(
              { ...nextNode.attrs, ...mergedTagAttrs, updatedAt: Date.now() },
              nextNode.content
            )
            if (dispatch) {
              commitMergedBox(tr, curPos, nextPos + nextNode.nodeSize, mergedBox, interveningDividers, curPos + 1)
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          const mergedChildren: ProseMirrorNode[] = []
          for (let i = 0; i < curBox.childCount - 1; i++) {
            mergedChildren.push(curBox.child(i))
          }

          const lastCurChild = curBox.lastChild!
          const firstNextChild = nextNode.firstChild
          let nextStartIndex = 0
          if (
            lastCurChild.type.name === 'paragraph' &&
            firstNextChild?.type.name === 'paragraph'
          ) {
            mergedChildren.push(
              lastCurChild.type.create(
                lastCurChild.attrs,
                lastCurChild.content.append(firstNextChild.content),
                lastCurChild.marks
              )
            )
            nextStartIndex = 1
          } else {
            mergedChildren.push(lastCurChild)
          }
          for (let i = nextStartIndex; i < nextNode.childCount; i++) {
            mergedChildren.push(nextNode.child(i))
          }

          const mergedBox = boxType.create(
            { ...curBox.attrs, ...mergedTagAttrs, updatedAt: Date.now() },
            mergedChildren
          )
          if (dispatch) {
            commitMergedBox(tr, curPos, nextPos + nextNode.nodeSize, mergedBox, interveningDividers, $from.pos, 1)
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      mergePrevBoxBackward:
        () =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          if (!boxType) return false

          const { selection } = state
          if (!selection.empty) return false

          const { $from } = selection
          const depth = findClosestBoxBlockDepth($from)
          if (depth === null) return false

          const curBox = $from.node(depth)
          if (
            $from.depth !== depth + 1 ||
            $from.index(depth) !== 0 ||
            !$from.parent.isTextblock ||
            $from.parentOffset !== 0
          ) {
            return false
          }

          const parentNode = $from.node(depth - 1)
          const indexInParent = $from.index(depth - 1)
          if (indexInParent === 0) {
            if (parentNode.type.name === 'boxBlock' && $from.parent.type.name !== 'codeBlock') {
              const parentPos = $from.before(depth - 1)
              const parentEndPos = $from.after(depth - 1)
              const mergedChildren: ProseMirrorNode[] = []
              for (let i = 0; i < curBox.childCount; i++) mergedChildren.push(curBox.child(i))
              for (let i = 1; i < parentNode.childCount; i++) mergedChildren.push(parentNode.child(i))

              const mergedParentBox = boxType.create(
                { ...parentNode.attrs, ...mergeBoxTagAttrs(parentNode, curBox), updatedAt: Date.now() },
                mergedChildren
              )
              if (dispatch) {
                commitMergedBox(tr, parentPos, parentEndPos, mergedParentBox, [], parentPos + 1)
                dispatch(tr.scrollIntoView())
              }
              return true
            }
            return false
          }

          const prevImmediate = parentNode.child(indexInParent - 1)
          if (prevImmediate.type.name !== 'dateDivider') {
            return false
          }

          let prevIndex = indexInParent - 1
          while (prevIndex >= 0 && parentNode.child(prevIndex).type.name === 'dateDivider') {
            prevIndex -= 1
          }

          if (prevIndex < 0) {
            // Only dateDividers precede the first box; keep them intact
            return true
          }

          const prevBox = parentNode.child(prevIndex)
          if (prevBox.type.name !== 'boxBlock') {
            return true
          }

          const interveningDividers: ProseMirrorNode[] = []
          for (let i = prevIndex + 1; i < indexInParent; i++) {
            interveningDividers.push(parentNode.child(i))
          }

          const parentStart = depth - 1 === 0 ? 0 : $from.start(depth - 1)
          let prevBoxPos = parentStart
          for (let i = 0; i < prevIndex; i++) {
            prevBoxPos += parentNode.child(i).nodeSize
          }
          const curEndPos = $from.after(depth)
          const mergedTagAttrs = mergeBoxTagAttrs(prevBox, curBox)

          if (isEmptySingleTextblockBox(prevBox)) {
            const mergedBox = boxType.create(
              { ...curBox.attrs, ...mergedTagAttrs, updatedAt: Date.now() },
              curBox.content
            )
            if (dispatch) {
              commitMergedBox(tr, prevBoxPos, curEndPos, mergedBox, interveningDividers, prevBoxPos + 1)
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          const mergedChildren: ProseMirrorNode[] = []
          let joinCursorPos = prevBoxPos + 1
          for (let i = 0; i < prevBox.childCount - 1; i++) {
            const child = prevBox.child(i)
            mergedChildren.push(child)
            joinCursorPos += child.nodeSize
          }

          const lastPrevChild = prevBox.lastChild!
          const firstCurChild = curBox.firstChild
          let curStartIndex = 0
          if (
            lastPrevChild.type.name === 'paragraph' &&
            firstCurChild?.type.name === 'paragraph'
          ) {
            joinCursorPos += 1 + lastPrevChild.content.size
            mergedChildren.push(
              lastPrevChild.type.create(
                lastPrevChild.attrs,
                lastPrevChild.content.append(firstCurChild.content),
                lastPrevChild.marks
              )
            )
            curStartIndex = 1
          } else {
            mergedChildren.push(lastPrevChild)
            joinCursorPos += lastPrevChild.nodeSize + 1
          }
          for (let i = curStartIndex; i < curBox.childCount; i++) {
            mergedChildren.push(curBox.child(i))
          }

          const mergedBox = boxType.create(
            { ...prevBox.attrs, ...mergedTagAttrs, updatedAt: Date.now() },
            mergedChildren
          )
          if (dispatch) {
            commitMergedBox(tr, prevBoxPos, curEndPos, mergedBox, interveningDividers, joinCursorPos)
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      handleImageBackspace:
        () =>
        ({ state, tr, dispatch }) => {
          const { selection } = state

          // Case 1: NodeSelection on block image -> delete it
          if (selection instanceof NodeSelection && selection.node.type.name === 'image') {
            if (dispatch) {
              deleteBlockImageAtPos(state, tr, selection.from, selection.node)
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          // Case 2: GapCursor right AFTER image -> delete that image (check before nodeAfter for [img1, img2])
          if (selection instanceof GapCursor && selection.$from.nodeBefore?.type.name === 'image') {
            const imgNode = selection.$from.nodeBefore
            const imgPos = selection.$from.pos - imgNode.nodeSize
            if (dispatch) {
              deleteBlockImageAtPos(state, tr, imgPos, imgNode)
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          // Case 3: GapCursor right BEFORE image -> move back, delete preceding empty paragraph/HR, or unwrap/merge box
          if (selection instanceof GapCursor && selection.$from.nodeAfter?.type.name === 'image') {
            const { $from } = selection
            const depth = $from.depth
            const parentNode = $from.parent
            const childIndex = $from.index(depth)

            if (childIndex > 0) {
              const prevSibling = parentNode.child(childIndex - 1)
              const prevPos = $from.pos - prevSibling.nodeSize

              if (prevSibling.type.name === 'paragraph' && prevSibling.content.size === 0) {
                if (dispatch) {
                  tr.delete(prevPos, $from.pos)
                  tr.setSelection(new GapCursor(tr.doc.resolve(prevPos)))
                  dispatch(tr.scrollIntoView())
                }
                return true
              }

              if (prevSibling.type.name === 'horizontalRule') {
                if (dispatch) {
                  tr.delete(prevPos, $from.pos)
                  tr.setSelection(new GapCursor(tr.doc.resolve(prevPos)))
                  dispatch(tr.scrollIntoView())
                }
                return true
              }

              if (prevSibling.isAtom && !prevSibling.isTextblock) {
                if (dispatch) {
                  tr.setSelection(NodeSelection.create(tr.doc, prevPos))
                  dispatch(tr.scrollIntoView())
                }
                return true
              }

              if (dispatch) {
                if (
                  prevSibling.type.name === 'boxBlock' &&
                  prevSibling.lastChild?.type.name === 'image'
                ) {
                  tr.setSelection(new GapCursor(tr.doc.resolve($from.pos - 1)))
                } else {
                  const candidate = TextSelection.near(tr.doc.resolve($from.pos - 1), -1)
                  if (candidate.from >= prevPos && candidate.from < $from.pos) {
                    tr.setSelection(candidate)
                  } else {
                    tr.setSelection(new GapCursor(tr.doc.resolve($from.pos - 1)))
                  }
                }
                dispatch(tr.scrollIntoView())
              }
              return true
            }

            if (parentNode.type.name === 'boxBlock' && depth >= 1) {
              const boxType = state.schema.nodes.boxBlock
              if (!boxType) return false

              const outerNode = $from.node(depth - 1)
              const indexInOuter = $from.index(depth - 1)
              const curBox = parentNode
              const curBoxPos = $from.before(depth)
              const curBoxEnd = $from.after(depth)

              if (indexInOuter === 0) {
                if (outerNode.type.name === 'boxBlock') {
                  const outerPos = $from.before(depth - 1)
                  const outerEnd = $from.after(depth - 1)
                  const mergedChildren: ProseMirrorNode[] = []
                  for (let i = 0; i < curBox.childCount; i++) mergedChildren.push(curBox.child(i))
                  for (let i = 1; i < outerNode.childCount; i++) mergedChildren.push(outerNode.child(i))
                  const mergedParentBox = boxType.create(
                    {
                      ...outerNode.attrs,
                      ...mergeBoxTagAttrs(outerNode, curBox),
                      updatedAt: Date.now(),
                    },
                    mergedChildren
                  )
                  if (dispatch) {
                    tr.replaceWith(outerPos, outerEnd, mergedParentBox)
                    tr.setSelection(new GapCursor(tr.doc.resolve(outerPos + 1)))
                    tr.setMeta('blockContainerMerged', true)
                    tr.setMeta('skipAutoDateDivider', true)
                    dispatch(tr.scrollIntoView())
                  }
                  return true
                }
                return false
              }

              let prevIndex = indexInOuter - 1
              while (prevIndex >= 0 && outerNode.child(prevIndex).type.name === 'dateDivider') {
                prevIndex -= 1
              }

              if (prevIndex < 0) {
                // Only dateDividers precede this box; keep them intact
                return true
              }

              const prevNode = outerNode.child(prevIndex)
              if (prevNode.type.name === 'boxBlock') {
                const interveningDividers: ProseMirrorNode[] = []
                for (let i = prevIndex + 1; i < indexInOuter; i++) {
                  interveningDividers.push(outerNode.child(i))
                }
                const outerStart = depth - 1 === 0 ? 0 : $from.start(depth - 1)
                let prevBoxPos = outerStart
                for (let i = 0; i < prevIndex; i++) {
                  prevBoxPos += outerNode.child(i).nodeSize
                }
                const mergedTagAttrs = mergeBoxTagAttrs(prevNode, curBox)

                if (isEmptySingleTextblockBox(prevNode)) {
                  const mergedBox = boxType.create(
                    { ...curBox.attrs, ...mergedTagAttrs, updatedAt: Date.now() },
                    curBox.content
                  )
                  if (dispatch) {
                    tr.replaceWith(
                      prevBoxPos,
                      curBoxEnd,
                      interveningDividers.length > 0
                        ? [mergedBox, ...interveningDividers]
                        : mergedBox
                    )
                    tr.setSelection(new GapCursor(tr.doc.resolve(prevBoxPos + 1)))
                    tr.setMeta('blockContainerMerged', true)
                    tr.setMeta('skipAutoDateDivider', true)
                    dispatch(tr.scrollIntoView())
                  }
                  return true
                }

                const mergedChildren: ProseMirrorNode[] = []
                for (let i = 0; i < prevNode.childCount; i++) {
                  mergedChildren.push(prevNode.child(i))
                }
                for (let i = 0; i < curBox.childCount; i++) {
                  mergedChildren.push(curBox.child(i))
                }
                const joinPos = prevBoxPos + 1 + prevNode.content.size
                const mergedBox = boxType.create(
                  { ...prevNode.attrs, ...mergedTagAttrs, updatedAt: Date.now() },
                  mergedChildren
                )
                if (dispatch) {
                  tr.replaceWith(
                    prevBoxPos,
                    curBoxEnd,
                    interveningDividers.length > 0
                      ? [mergedBox, ...interveningDividers]
                      : mergedBox
                  )
                  tr.setSelection(new GapCursor(tr.doc.resolve(joinPos)))
                  tr.setMeta('blockContainerMerged', true)
                  tr.setMeta('skipAutoDateDivider', true)
                  dispatch(tr.scrollIntoView())
                }
                return true
              }

              if (outerNode.type.name === 'boxBlock') {
                const outerPos = $from.before(depth - 1)
                const outerEnd = $from.after(depth - 1)
                const mergedChildren: ProseMirrorNode[] = []
                for (let i = 0; i < indexInOuter; i++) mergedChildren.push(outerNode.child(i))
                for (let i = 0; i < curBox.childCount; i++) mergedChildren.push(curBox.child(i))
                for (let i = indexInOuter + 1; i < outerNode.childCount; i++) {
                  mergedChildren.push(outerNode.child(i))
                }
                const mergedParentBox = boxType.create(
                  {
                    ...outerNode.attrs,
                    ...mergeBoxTagAttrs(outerNode, curBox),
                    updatedAt: Date.now(),
                  },
                  mergedChildren
                )
                if (dispatch) {
                  tr.replaceWith(outerPos, outerEnd, mergedParentBox)
                  tr.setSelection(new GapCursor(tr.doc.resolve(curBoxPos)))
                  tr.setMeta('blockContainerMerged', true)
                  tr.setMeta('skipAutoDateDivider', true)
                  dispatch(tr.scrollIntoView())
                }
                return true
              }
            }
          }

          // Case 4: Empty paragraph immediately after a block image -> delete empty paragraph & land on GapCursor after image
          if (
            selection instanceof TextSelection &&
            selection.empty &&
            selection.$from.parent.type.name === 'paragraph' &&
            selection.$from.parent.content.size === 0 &&
            selection.$from.depth >= 2 &&
            (selection.$from.node(selection.$from.depth - 1).type.name === 'boxBlock' ||
              selection.$from.node(selection.$from.depth - 1).type.name === 'column')
          ) {
            const { $from } = selection
            const boxNode = $from.node($from.depth - 1)
            const paraIdx = $from.index($from.depth - 1)
            if (paraIdx > 0 && boxNode.child(paraIdx - 1).type.name === 'image') {
              const paraStart = $from.before($from.depth)
              const paraEnd = $from.after($from.depth)
              if (dispatch) {
                tr.delete(paraStart, paraEnd)
                tr.setSelection(new GapCursor(tr.doc.resolve(paraStart)))
                dispatch(tr.scrollIntoView())
              }
              return true
            }
          }

          return false
        },

      handleImageDelete:
        () =>
        ({ state, tr, dispatch }) => {
          const { selection } = state
          if (selection instanceof NodeSelection && selection.node.type.name === 'image') {
            if (dispatch) {
              deleteBlockImageAtPos(state, tr, selection.from, selection.node)
              dispatch(tr.scrollIntoView())
            }
            return true
          }
          if (selection instanceof GapCursor && selection.$from.nodeAfter?.type.name === 'image') {
            const imgNode = selection.$from.nodeAfter
            const imgPos = selection.$from.pos
            if (dispatch) {
              deleteBlockImageAtPos(state, tr, imgPos, imgNode)
              dispatch(tr.scrollIntoView())
            }
            return true
          }
          return false
        },
    }
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { selection } = this.editor.state
        if (!selection.empty || selection instanceof GapCursor) {
          return false
        }
        const { $from } = selection
        if (
          $from.depth >= 2 &&
          $from.node($from.depth - 1)?.type.name === 'boxBlock' &&
          $from.parent.isTextblock &&
          $from.parent.type.name !== 'codeBlock' &&
          $from.parent.content.size === 0
        ) {
          return this.editor.commands.splitBlock()
        }
        return false
      },
      'Mod-Enter': () => this.editor.commands.insertSiblingBox(),
      'Mod-Shift-Enter': () => this.editor.commands.insertNestedBox(),
      'Alt-Enter': () => this.editor.commands.exitToParentBoxNextLine(),
      Tab: () => this.editor.commands.wrapParagraphInNestedBox(),
      Delete: () =>
        this.editor.commands.handleImageDelete() || this.editor.commands.mergeNextBoxForward(),
      Backspace: () => {
        if (isImeComposingOrJustEnded(this.editor.view)) {
          return false
        }
        return (
          this.editor.commands.handleImageBackspace() ||
          this.editor.commands.mergePrevBoxBackward()
        )
      },
    }
  },
})

/**
 * Unwrap the nearest enclosing blockquote around the current selection without
 * using ProseMirror's generic lift(), which could lift an outer boxBlock.
 */
export function unwrapNearestBlockquote(editor: Editor): boolean {
  const { state, view } = editor
  const { $from, $to, empty } = state.selection
  for (let d = $from.depth; d >= 1; d--) {
    if ($from.node(d).type.name === 'blockquote') {
      const bqPos = $from.before(d)
      const bqNode = $from.node(d)
      const fromOffset = Math.max(0, $from.pos - (bqPos + 1))
      const toOffset = Math.max(fromOffset, $to.pos - (bqPos + 1))
      const tr = state.tr.replaceWith(bqPos, bqPos + bqNode.nodeSize, bqNode.content)
      if (empty) {
        const nextPos = Math.min(bqPos + fromOffset, tr.doc.content.size)
        tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos), 1))
      } else {
        const mappedFrom = TextSelection.near(
          tr.doc.resolve(Math.min(bqPos + fromOffset, tr.doc.content.size)),
          1
        ).from
        const mappedTo = TextSelection.near(
          tr.doc.resolve(Math.min(bqPos + toOffset, tr.doc.content.size)),
          -1
        ).to
        tr.setSelection(TextSelection.create(tr.doc, mappedFrom, mappedTo))
      }
      view.dispatch(tr)
      return true
    }
  }
  return false
}

export const BoxSafeClearNodes = Extension.create({
  name: 'boxSafeClearNodes',
  priority: 1,
  addCommands() {
    return {
      clearNodes:
        () =>
        ({ tr, dispatch }) => {
          const { selection } = tr
          const { ranges } = selection
          if (!dispatch) return true
          const startMapsLength = tr.mapping.maps.length
          ranges.forEach(({ $from, $to }) => {
            const from = $from.pos
            const to = $to.pos
            const depthMapping = tr.mapping.slice(startMapsLength)
            let maxSweeps = 1
            tr.doc.nodesBetween(depthMapping.map(from), depthMapping.map(to), (_node, pos) => {
              maxSweeps = Math.max(maxSweeps, tr.doc.resolve(pos).depth + 1)
            })
            for (let sweep = 0; sweep < maxSweeps; sweep += 1) {
              const docBefore = tr.doc
              const sweepMapsLength = tr.mapping.maps.length
              const rangeMapping = tr.mapping.slice(startMapsLength)
              let cachedMapsLength = sweepMapsLength
              let sweepMapping = tr.mapping.slice(sweepMapsLength)
              const mappedFrom = rangeMapping.map(from)
              const mappedTo = rangeMapping.map(to)
              docBefore.nodesBetween(mappedFrom, mappedTo, (node, pos) => {
                if (
                  node.type.isText ||
                  node.type.name === 'boxBlock' ||
                  node.type.name === 'column' ||
                  node.type.name === 'columnLayout'
                ) {
                  return
                }
                if (tr.mapping.maps.length !== cachedMapsLength) {
                  cachedMapsLength = tr.mapping.maps.length
                  sweepMapping = tr.mapping.slice(sweepMapsLength)
                }
                const $mappedFrom = tr.doc.resolve(sweepMapping.map(pos))
                const $mappedTo = tr.doc.resolve(sweepMapping.map(pos + node.nodeSize))
                const nodeRange = $mappedFrom.blockRange($mappedTo)
                if (!nodeRange) return
                const targetLiftDepth = liftTarget(nodeRange)
                if (node.type.isTextblock) {
                  const { defaultType } = $mappedFrom.parent.contentMatchAt($mappedFrom.index())
                  const effectiveDefaultType = defaultType?.isTextblock
                    ? defaultType
                    : tr.doc.type.schema.nodes.paragraph
                  const target = tr.doc.nodeAt(nodeRange.start)
                  if (
                    effectiveDefaultType &&
                    target &&
                    !target.hasMarkup(effectiveDefaultType) &&
                    effectiveDefaultType.validContent(target.content)
                  ) {
                    tr.setNodeMarkup(nodeRange.start, effectiveDefaultType)
                  }
                }
                if (
                  nodeRange.parent.type.name !== 'boxBlock' &&
                  nodeRange.parent.type.name !== 'column' &&
                  nodeRange.parent.type.name !== 'columnLayout' &&
                  (targetLiftDepth || targetLiftDepth === 0)
                ) {
                  tr.lift(nodeRange, targetLiftDepth)
                }
              })
              if (tr.doc.eq(docBefore)) break
            }
          })
          return true
        },
    }
  },
})

export const PreventTabFocusEscape = Extension.create({
  name: 'preventTabFocusEscape',
  priority: 1,
  addKeyboardShortcuts() {
    return {
      Tab: () => true,
      'Shift-Tab': () => true,
    }
  },
})
