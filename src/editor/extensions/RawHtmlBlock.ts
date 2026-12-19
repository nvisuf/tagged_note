import { Node, mergeAttributes } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { GapCursor } from '@tiptap/pm/gapcursor'
import {
  NodeSelection,
  TextSelection,
  type EditorState,
  type Selection,
} from '@tiptap/pm/state'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { RawHtmlNodeView } from '../components/RawHtmlNodeView'
import {
  extractSourceUrlFromRawHtml,
  MAX_RAW_HTML_WIDTH,
  parseRawHtmlWidth,
  pasteHtmlBlockFromClipboard,
  sanitizeRawHtml,
} from './raw-html-utils'

export {
  extractSourceUrlFromRawHtml,
  formatSourceDisplay,
  getRawHtmlSummaryText,
  pasteHtmlBlockFromClipboard,
  sanitizeRawHtml,
} from './raw-html-utils'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    rawHtmlBlock: {
      insertRawHtmlBlock: (html: string, sourceUrl?: string) => ReturnType
      exitRawHtmlBlockToParent: (pos?: number) => ReturnType
      insertSiblingBoxAfterRawHtml: (pos?: number) => ReturnType
      deleteRawHtmlBlockAt: (pos?: number) => ReturnType
    }
  }
}

function resolveRawHtmlBlockPos(
  state: EditorState,
  pos?: number
): { pos: number; node: ProseMirrorNode } | null {
  let targetPos: number | null = typeof pos === 'number' ? pos : null
  if (
    targetPos === null &&
    state.selection instanceof NodeSelection &&
    state.selection.node.type.name === 'rawHtmlBlock'
  ) {
    targetPos = state.selection.from
  }
  if (targetPos === null || targetPos < 0 || targetPos >= state.doc.content.size) {
    return null
  }
  const node = state.doc.nodeAt(targetPos)
  if (!node || node.type.name !== 'rawHtmlBlock') {
    return null
  }
  return { pos: targetPos, node }
}

export const RawHtmlBlock = Node.create({
  name: 'rawHtmlBlock',
  group: 'block',
  atom: true,
  draggable: false,

  addAttributes() {
    return {
      html: { default: '' },
      rawHtml: { default: '' },
      collapsed: { default: false },
      sourceUrl: { default: '' },
      width: {
        default: MAX_RAW_HTML_WIDTH,
        parseHTML: (element) => parseRawHtmlWidth(element.getAttribute('data-width')),
      },
    }
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="raw-html-block"]',
        getAttrs: (el) => ({
          html: (el as HTMLElement).getAttribute('data-html') || '',
          rawHtml: (el as HTMLElement).getAttribute('data-raw-html') || '',
          collapsed: (el as HTMLElement).getAttribute('data-collapsed') === 'true',
          sourceUrl: (el as HTMLElement).getAttribute('data-source-url') || '',
          width: parseRawHtmlWidth((el as HTMLElement).getAttribute('data-width')),
        }),
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    const sourceUrl = String(HTMLAttributes.sourceUrl ?? '').trim()
    const rawHtml = String(HTMLAttributes.rawHtml ?? '')
    const width =
      typeof HTMLAttributes.width === 'number'
        ? HTMLAttributes.width
        : Number(HTMLAttributes.width) || MAX_RAW_HTML_WIDTH
    return [
      'div',
      mergeAttributes({
        'data-type': 'raw-html-block',
        'data-html': HTMLAttributes.html,
        ...(rawHtml ? { 'data-raw-html': rawHtml } : {}),
        ...(HTMLAttributes.collapsed ? { 'data-collapsed': 'true' } : {}),
        ...(sourceUrl ? { 'data-source-url': sourceUrl } : {}),
        ...(width !== MAX_RAW_HTML_WIDTH ? { 'data-width': String(width) } : {}),
      }),
    ]
  },

  addNodeView() {
    return ReactNodeViewRenderer(RawHtmlNodeView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null
        return Boolean(
          target?.closest?.('[data-raw-html-host="true"], [data-raw-html-interactive="true"]')
        )
      },
    })
  },

  addCommands() {
    return {
      insertRawHtmlBlock:
        (html: string, sourceUrl?: string) =>
        ({ commands }) => {
          const resolvedSource = (sourceUrl ?? extractSourceUrlFromRawHtml(html)).trim()
          return commands.insertContent({
            type: this.name,
            attrs: {
              html: sanitizeRawHtml(html),
              rawHtml: html,
              collapsed: false,
              sourceUrl: resolvedSource,
            },
          })
        },

      exitRawHtmlBlockToParent:
        (pos?: number) =>
        ({ state, tr, dispatch }) => {
          const resolved = resolveRawHtmlBlockPos(state, pos)
          if (!resolved) return false

          const paragraphType = state.schema.nodes.paragraph
          if (!paragraphType) return false

          const afterPos = resolved.pos + resolved.node.nodeSize
          const nextNode = state.doc.resolve(afterPos).nodeAfter

          if (dispatch) {
            if (!nextNode || nextNode.type.name !== 'paragraph' || nextNode.content.size !== 0) {
              tr.insert(afterPos, paragraphType.create())
            }
            tr.setSelection(TextSelection.create(tr.doc, afterPos + 1))
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      insertSiblingBoxAfterRawHtml:
        (pos?: number) =>
        ({ state, tr, commands }) => {
          const resolved = resolveRawHtmlBlockPos(state, pos)
          if (!resolved) return false

          if (!state.schema.nodes.boxBlock) {
            return commands.exitRawHtmlBlockToParent(resolved.pos)
          }

          const afterPos = resolved.pos + resolved.node.nodeSize
          const $after = tr.doc.resolve(afterPos)
          const nextSelection = $after.nodeAfter?.isTextblock
            ? TextSelection.create(tr.doc, afterPos + 1)
            : new GapCursor($after)
          tr.setSelection(nextSelection)
          return commands.insertSiblingBox()
        },

      deleteRawHtmlBlockAt:
        (pos?: number) =>
        ({ state, tr, dispatch }) => {
          const resolved = resolveRawHtmlBlockPos(state, pos)
          if (!resolved) return false

          const { pos: targetPos, node } = resolved
          const paragraphType = state.schema.nodes.paragraph
          const $pos = state.doc.resolve(targetPos)
          const parentDepth = $pos.depth
          const parentNode = $pos.node(parentDepth)

          if (parentNode.childCount === 1) {
            if (!paragraphType) return false
            if (dispatch) {
              tr.replaceWith(targetPos, targetPos + node.nodeSize, paragraphType.create())
              tr.setSelection(TextSelection.create(tr.doc, targetPos + 1))
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          if (dispatch) {
            const parentStart = parentDepth === 0 ? 0 : $pos.start(parentDepth)
            const parentEndAfterDelete =
              (parentDepth === 0 ? state.doc.content.size : $pos.end(parentDepth)) -
              node.nodeSize

            tr.delete(targetPos, targetPos + node.nodeSize)

            const clampedPos = Math.min(Math.max(targetPos, parentStart), parentEndAfterDelete)
            const $clamped = tr.doc.resolve(clampedPos)

            let nextSelection: Selection
            const nearBack = TextSelection.near($clamped, -1)
            if (
              nearBack.$from.pos >= parentStart &&
              nearBack.$from.pos <= parentEndAfterDelete
            ) {
              nextSelection = nearBack
            } else {
              const nearForward = TextSelection.near($clamped, 1)
              if (
                nearForward.$from.pos >= parentStart &&
                nearForward.$from.pos <= parentEndAfterDelete
              ) {
                nextSelection = nearForward
              } else if (
                (GapCursor as unknown as { valid?: ($pos: typeof $clamped) => boolean }).valid?.(
                  $clamped
                )
              ) {
                nextSelection = new GapCursor($clamped)
              } else {
                nextSelection = nearBack
              }
            }

            tr.setSelection(nextSelection)
            dispatch(tr.scrollIntoView())
          }
          return true
        },
    }
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Shift-h': () => {
        void pasteHtmlBlockFromClipboard(this.editor)
        return true
      },
      'Alt-Enter': () => this.editor.commands.exitRawHtmlBlockToParent(),
      'Mod-Enter': () => {
        const { selection } = this.editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === 'rawHtmlBlock') {
          return this.editor.commands.insertSiblingBoxAfterRawHtml(selection.from)
        }
        return false
      },
      Backspace: () => {
        const { selection } = this.editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === 'rawHtmlBlock') {
          return this.editor.commands.deleteRawHtmlBlockAt(selection.from)
        }
        if (
          selection instanceof GapCursor &&
          selection.$from.nodeBefore?.type.name === 'rawHtmlBlock'
        ) {
          return this.editor.commands.deleteRawHtmlBlockAt(
            selection.$from.pos - selection.$from.nodeBefore.nodeSize
          )
        }
        return false
      },
      Delete: () => {
        const { selection } = this.editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === 'rawHtmlBlock') {
          return this.editor.commands.deleteRawHtmlBlockAt(selection.from)
        }
        if (
          selection instanceof GapCursor &&
          selection.$from.nodeAfter?.type.name === 'rawHtmlBlock'
        ) {
          return this.editor.commands.deleteRawHtmlBlockAt(selection.$from.pos)
        }
        return false
      },
    }
  },
})
