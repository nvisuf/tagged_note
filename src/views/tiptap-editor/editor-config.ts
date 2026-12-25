import type React from 'react'
import { Extension, type Editor } from '@tiptap/core'
import { CharacterCount } from '@tiptap/extensions'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import Mathematics from '@tiptap/extension-mathematics'
import Placeholder from '@tiptap/extension-placeholder'
import { TableKit } from '@tiptap/extension-table'
import { TextStyleKit } from '@tiptap/extension-text-style'
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import type { EditorProps, EditorView } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import 'katex/dist/katex.min.css'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import {
  collectDocBlockIds,
  collectJsonBlockIds,
  insertPastedNodes,
  isCutTokenConsumed,
  markCutTokenConsumed,
  parseClipboardPayloadFromHtml,
  prepareBoxJsonForPaste,
} from '../../editor/box-clipboard'
import {
  cleanupAfterCrossEditorDrop,
  clearActiveCrossEditorDrag,
  CROSS_EDITOR_DRAG_MIME,
  getActiveCrossEditorDrag,
  getRegisteredEditor,
  parseCrossEditorDragPayload,
  transferCrossEditorDrop,
  transferSameDocumentDrop,
  tryLinkedRedo,
  tryLinkedUndo,
  type CrossEditorDragPayload,
} from '../../editor/editor-registry'
import { AssetFileBlock } from '../../editor/extensions/AssetFileBlock'
import { BlockBackgroundColor } from '../../editor/extensions/BlockBackgroundColor'
import { BlockMetadata } from '../../editor/extensions/block-metadata'
import { BoxBlock, PreventTabFocusEscape, resolveBoxShellTarget } from '../../editor/extensions/BoxBlock'
import { Column, ColumnLayout } from '../../editor/extensions/ColumnLayout'
import {
  resolveColumnDropTarget,
  resolveExternalColumnDropTarget,
} from '../../editor/extensions/column-drop-plugin'
import {
  isDisallowedInColumn,
  isPosInsideColumn,
  type ColumnDropTarget,
} from '../../editor/extensions/column-layout-ops'
import { BoxTimelineDocument, DateDivider } from '../../editor/extensions/DateDivider'
import { BoxImage, InlineImage } from '../../editor/extensions/InlineImage'
import { ImeInputRuleFix } from '../../editor/extensions/ImeInputRuleFix'
import { MarkdownMathInputRules } from '../../editor/extensions/MarkdownMathInputRules'
import { OPEN_BLOCK_MENU_EVENT, OPEN_BOX_MENU_EVENT } from '../../editor/components/menu-shared'
import {
  extractSingleUrlFromText,
  normalizeLinkHref,
  OPEN_LINK_EDITOR_EVENT,
} from '../../editor/link-utils'
import { isListItemType } from '../../editor/list-helpers'
import {
  cleanWebClipboardHtml,
  hasSemanticRichHtml,
  insertHtmlIntoCurrentBox,
  insertPlainTextPreserveLines,
  isCursorInCodeBlock,
  looksLikeMarkdown,
  markdownToEditorHtml,
} from '../../editor/paste-utils'
import { MultiSelect } from '../../editor/extensions/MultiSelect'
import { RawHtmlBlock } from '../../editor/extensions/RawHtmlBlock'
import { TagSuggestion } from '../../editor/extensions/tag-suggestion'
import { collectSyncGroupIdsFromJson, hasAncestorSyncGroup } from '../../editor/sync-box'
import { countCharsNoSpaces, countWords } from '../../editor/word-count'
import { uploadImageFile } from '../../services/asset-storage'
import { useAppStore } from '../../store/useAppStore'
import type { Asset, BlockTagValue, Tag, TagPreset } from '../../types/domain'
import { getAssetOriginalUrl } from '../../services/asset-media-url'

export const INNER_DRAG_HANDLE_POSITION = {
  placement: 'left-start' as const,
}

export const INNER_BLOCK_NESTED_CONFIG = {
  defaultRules: true,
  edgeDetection: 'none' as const,
  rules: [
    {
      id: 'excludeBoxBlock',
      evaluate: ({ node }: { node: ProseMirrorNode }) =>
        node.type.name === 'boxBlock' ||
        node.type.name === 'dateDivider' ||
        node.type.name === 'columnLayout' ||
        node.type.name === 'column'
          ? 1000
          : 0,
    },
    {
      id: 'excludeBlockquoteChildren',
      evaluate: ({ depth, $pos }: { depth: number; $pos: ResolvedPos }) => {
        for (let d = depth - 1; d >= 1; d--) {
          if ($pos.node(d).type.name === 'blockquote') {
            return 1000
          }
        }
        return 0
      },
    },
  ],
}

const NON_BROWSER_IMAGE_EXTS = new Set(['psd', 'tif', 'tiff', 'raw', 'cr2', 'nef'])

function createMathClickHandler(
  mode: 'inline' | 'block',
  editorRef: React.MutableRefObject<Editor | null>
) {
  const promptLabel =
    mode === 'inline'
      ? '编辑行内 LaTeX 公式（清空后确定将删除）'
      : '编辑块级 LaTeX 公式（清空后确定将删除）'

  return (node: ProseMirrorNode, pos: number) => {
    const next = window.prompt(promptLabel, String(node.attrs.latex ?? ''))
    if (next === null) return
    const trimmed = next.trim()
    const chain = editorRef.current?.chain().focus()
    if (!chain) return
    if (mode === 'inline') {
      if (!trimmed) chain.deleteInlineMath({ pos }).run()
      else chain.updateInlineMath({ latex: trimmed, pos }).run()
    } else {
      if (!trimmed) chain.deleteBlockMath({ pos }).run()
      else chain.updateBlockMath({ latex: trimmed, pos }).run()
    }
  }
}

function wrapIfDocRoot(doc: ProseMirrorNode, pos: number, nodeContent: Record<string, any>) {
  return doc.resolve(pos).depth === 0
    ? { type: 'boxBlock', attrs: { width: 100, collapsed: false }, content: [nodeContent] }
    : nodeContent
}

function uploadAndInsertImageFiles(
  files: File[],
  editorRef: React.MutableRefObject<Editor | null>,
  showImageLinkHintRef: React.MutableRefObject<(msg: string) => void>,
  initialInsertPos?: number
) {
  const targetFolderId = useAppStore.getState().editorImageUploadFolderId
  void (async () => {
    let insertPos = initialInsertPos
    let matchedAny = false
    for (const file of files) {
      const { src, mediaId, matched } = await uploadImageFile(file, file.name, { targetFolderId })
      if (matched) matchedAny = true
      const liveEditor = editorRef.current
      if (src && liveEditor && !liveEditor.isDestroyed) {
        const nodeContent = { type: 'image', attrs: { src, alt: file.name, mediaId } }
        if (typeof insertPos === 'number') {
          liveEditor.chain().focus().insertContentAt(insertPos, nodeContent).run()
          insertPos = liveEditor.state.selection.to
        } else {
          liveEditor.chain().focus().insertContent(nodeContent).run()
        }
      }
    }
    if (matchedAny) {
      showImageLinkHintRef.current('已识别素材库原图（直接引用，未重复拷贝）')
    }
  })()
}

interface CreateEditorExtensionsParams {
  editorId: string
  editorRef: React.MutableRefObject<Editor | null>
  allTagsRef: React.MutableRefObject<Tag[]>
  presetsRef: React.MutableRefObject<TagPreset[]>
  onSelectTagRef: React.MutableRefObject<(tag: Tag, blockId: string) => void>
  onSelectPresetRef: React.MutableRefObject<(preset: TagPreset, blockId: string) => void>
}

export function createEditorExtensions({
  editorId,
  editorRef,
  allTagsRef,
  presetsRef,
  onSelectTagRef,
  onSelectPresetRef,
}: CreateEditorExtensionsParams) {
  return [
    BoxTimelineDocument,
    BoxBlock,
    ColumnLayout,
    Column,
    PreventTabFocusEscape,
    MultiSelect(),
    DateDivider,
    StarterKit.configure({
      document: false,
      trailingNode: false,
      dropcursor: {
        color: 'hsl(var(--primary))',
        width: 3,
      },
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        markdownLinks: true,
        defaultProtocol: 'https',
        HTMLAttributes: {
          target: '_blank',
          rel: 'noopener noreferrer nofollow',
          class: 'tiptap-link',
        },
      },
    }),
    CharacterCount.configure({
      textCounter: countCharsNoSpaces,
      wordCounter: countWords,
    }),
    BlockMetadata.configure({
      types: ['boxBlock'],
    }),
    BoxImage.configure({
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
    AssetFileBlock,
    Extension.create({
      name: 'crossEditorUndoSync',
      priority: 1000,
      addKeyboardShortcuts() {
        return {
          'Mod-z': () => tryLinkedUndo(editorId),
          'Mod-y': () => tryLinkedRedo(editorId),
          'Mod-Shift-z': () => tryLinkedRedo(editorId),
        }
      },
    }),
    TextStyleKit,
    BlockBackgroundColor,
    TableKit,
    TaskList,
    TaskItem.configure({
      nested: true,
    }),
    ImeInputRuleFix,
    MarkdownMathInputRules,
    Mathematics.configure({
      katexOptions: {
        throwOnError: false,
      },
      inlineOptions: {
        onClick: createMathClickHandler('inline', editorRef),
      },
      blockOptions: {
        onClick: createMathClickHandler('block', editorRef),
      },
    }),
    RawHtmlBlock,
    TagSuggestion.configure({
      getTags: () => allTagsRef.current,
      getPresets: () => presetsRef.current,
      onSelectTag: (tag, bId) => onSelectTagRef.current(tag, bId),
      onSelectPreset: (preset, bId) => onSelectPresetRef.current(preset, bId),
    }),
    Placeholder.configure({
      placeholder: '输入正文，敲 # 打标，Tab 段首转子盒，Ctrl+Enter 拆出同级盒...',
    }),
  ]
}

export interface CrossDocBoxDropRequest {
  payload: CrossEditorDragPayload
  boxPlacement: { targetPos: number; placement: 'before' | 'after' } | null
  dropPos: number | null
  anchor: { x: number; y: number }
}

export interface ImageDropTarget {
  pos: number
  nodeType: 'image' | 'inlineImage'
}

export type PendingImageDropRequest =
  | {
      source: 'files'
      files: File[]
      dropPos: number | null
      targetImage: ImageDropTarget | null
      columnDropTarget?: ColumnDropTarget | null
      anchor: { x: number; y: number }
    }
  | {
      source: 'assets'
      assets: Asset[]
      dropPos: number | null
      targetImage: ImageDropTarget | null
      columnDropTarget?: ColumnDropTarget | null
      anchor: { x: number; y: number }
    }

export function resolveDropImageTarget(
  view: EditorView,
  event: DragEvent
): ImageDropTarget | null {
  const doc = view.state.doc
  const matchCandidate = (pos: number): ImageDropTarget | null => {
    if (pos < 0 || pos >= doc.content.size) return null
    const node = doc.nodeAt(pos)
    if (node && (node.type.name === 'image' || node.type.name === 'inlineImage')) {
      return { pos, nodeType: node.type.name }
    }
    return null
  }

  const rawTarget = event.target as HTMLElement | null
  if (!rawTarget || rawTarget.closest?.('[data-image-tag-bar="true"]')) {
    return null
  }

  const container = rawTarget.closest?.('[data-resize-container]') as HTMLElement | null
  const imgEl = rawTarget.closest?.('img') as HTMLElement | null
  const hitEl = container ?? imgEl

  if (container) {
    const imgWrapper = container.querySelector('[data-resize-wrapper]') as HTMLElement | null
    if (imgWrapper) {
      const imgRect = imgWrapper.getBoundingClientRect()
      if (imgRect.width > 0 && event.clientX > imgRect.right + 8) {
        return null
      }
    }
  }

  if (hitEl && view.dom.contains(hitEl)) {
    const domTargets: HTMLElement[] = [hitEl]
    if (hitEl.parentElement?.classList.contains('react-renderer')) {
      domTargets.push(hitEl.parentElement)
    }
    for (const el of domTargets) {
      try {
        const domPos = view.posAtDOM(el, 0)
        const hit = matchCandidate(domPos) ?? matchCandidate(domPos - 1)
        if (hit) return hit
      } catch {
        // Continue trying fallback resolution
      }
    }
  }

  if (hitEl) {
    const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
    if (coords) {
      const hit =
        matchCandidate(coords.inside) ??
        matchCandidate(coords.pos) ??
        matchCandidate(coords.pos - 1)
      if (hit) return hit
    }
  }

  return null
}

interface CreateEditorPropsParams {
  editorId: string
  editorRef: React.MutableRefObject<Editor | null>
  documentIdRef: React.MutableRefObject<string>
  assetRepoRef: React.MutableRefObject<MaybeAsyncRepo<AssetRepository> | undefined>
  showImageLinkHintRef: React.MutableRefObject<(msg: string) => void>
  persistAndMergeBlockTagValuesRef: React.MutableRefObject<(records: BlockTagValue[]) => void>
  onRequestCrossDocBoxDropRef?: React.MutableRefObject<
    ((req: CrossDocBoxDropRequest) => void) | null
  >
  onRequestImageDropRef?: React.MutableRefObject<
    ((req: PendingImageDropRequest) => void) | null
  >
}

export function createEditorProps({
  editorId,
  editorRef,
  documentIdRef,
  assetRepoRef,
  showImageLinkHintRef,
  persistAndMergeBlockTagValuesRef,
  onRequestCrossDocBoxDropRef,
  onRequestImageDropRef,
}: CreateEditorPropsParams): EditorProps {
  let forcePlainPasteUntil = 0

  return {
    attributes: {
      'data-editor-id': editorId,
    },
    handleKeyDown(view, event) {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'v'
      ) {
        forcePlainPasteUntil = Date.now() + 500
        return false
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault()
        view.dom.dispatchEvent(new CustomEvent(OPEN_LINK_EDITOR_EVENT))
        return true
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        (event.code === 'Slash' || event.key === '/' || event.key === '?')
      ) {
        event.preventDefault()
        const { $from } = view.state.selection
        let boxDepth: number | null = null
        for (let d = $from.depth; d >= 1; d--) {
          if ($from.node(d).type.name === 'boxBlock') {
            boxDepth = d
            break
          }
        }
        if (boxDepth === null) return true

        if (event.shiftKey) {
          view.dom.dispatchEvent(
            new CustomEvent(OPEN_BOX_MENU_EVENT, {
              detail: { boxPos: $from.before(boxDepth) },
            })
          )
        } else {
          let containerDepth = boxDepth
          for (let d = $from.depth; d > boxDepth; d--) {
            if ($from.node(d).type.name === 'column') {
              containerDepth = d
              break
            }
          }
          const blockPos =
            $from.depth > containerDepth
              ? $from.before(containerDepth + 1)
              : $from.before(containerDepth) + 1
          const domNode = view.nodeDOM(blockPos)
          let anchor: { x: number; y: number }
          if (domNode instanceof HTMLElement) {
            const rect = domNode.getBoundingClientRect()
            anchor = { x: rect.left, y: rect.top }
          } else {
            const coords = view.coordsAtPos($from.pos)
            anchor = { x: coords.left, y: coords.top }
          }
          view.dom.dispatchEvent(
            new CustomEvent(OPEN_BLOCK_MENU_EVENT, {
              detail: { pos: blockPos, anchor },
            })
          )
        }
        return true
      }
      return false
    },
    handlePaste(view, event) {
      const isPlainPaste = Date.now() <= forcePlainPasteUntil
      forcePlainPasteUntil = 0

      const plain = event.clipboardData?.getData('text/plain') ?? ''
      const html = event.clipboardData?.getData('text/html') ?? ''

      // 1. Ctrl+Shift+V: force raw plain-text paste (skip HTML and Markdown parsing)
      if (isPlainPaste) {
        if (plain) {
          event.preventDefault()
          insertPlainTextPreserveLines(view, plain)
          return true
        }
        return false
      }

      // 2. Internal app clipboard payload (Box / Block)
      const payload = parseClipboardPayloadFromHtml(html)
      if (payload) {
        event.preventDefault()
        try {
          const rawNodes =
            payload.nodesJSON && payload.nodesJSON.length > 0
              ? payload.nodesJSON
              : [payload.nodeJSON]

          if (payload.kind === 'boxBlock') {
            const isFreshCut =
              payload.mode === 'cut' &&
              Boolean(payload.cutToken) &&
              !isCutTokenConsumed(payload.cutToken)
            const currentDocId = documentIdRef.current
            const isSameDocument = !payload.sourceDocumentId || payload.sourceDocumentId === currentDocId
            const existingDocIds = isFreshCut && isSameDocument ? collectDocBlockIds(view.state.doc) : null
            const payloadIds =
              isFreshCut && isSameDocument
                ? rawNodes.flatMap((raw) => collectJsonBlockIds(raw))
                : []
            const hasDocIdCollision = Boolean(
              existingDocIds && payloadIds.some((id) => existingDocIds.has(id))
            )
            const preserveBlockIds = isFreshCut && isSameDocument && !hasDocIdCollision
            const preserveTimestamps = isFreshCut && !hasDocIdCollision
            const preserveSyncGroupId = payload.syncMode === 'synced' || isFreshCut

            // Anti-self-nesting check for synced boxes
            if (preserveSyncGroupId) {
              const incomingSyncIds = new Set<string>()
              for (const rawNode of rawNodes) {
                if (rawNode.type === 'boxBlock') {
                  for (const sgId of collectSyncGroupIdsFromJson(rawNode)) {
                    incomingSyncIds.add(sgId)
                  }
                }
              }
              if (
                incomingSyncIds.size > 0 &&
                hasAncestorSyncGroup(view.state.doc, view.state.selection.from, incomingSyncIds)
              ) {
                showImageLinkHintRef.current('无法将同步盒嵌套到自身内部')
                return true
              }
            }

            const pastedNodes: ProseMirrorNode[] = []
            const mergedTagValues: BlockTagValue[] = []
            const now = Date.now()

            for (const rawNode of rawNodes) {
              if (rawNode.type === 'boxBlock') {
                const { nodeJSON, newTagValues } = prepareBoxJsonForPaste(
                  rawNode,
                  payload.tagValuesByBlockId,
                  now,
                  { preserveBlockIds, preserveTimestamps, preserveSyncGroupId }
                )
                pastedNodes.push(view.state.schema.nodeFromJSON(nodeJSON))
                mergedTagValues.push(...newTagValues)
              } else {
                pastedNodes.push(view.state.schema.nodeFromJSON(rawNode))
              }
            }

            if (insertPastedNodes(view, pastedNodes)) {
              if (isFreshCut && payload.cutToken) {
                markCutTokenConsumed(payload.cutToken)
              }
              persistAndMergeBlockTagValuesRef.current(mergedTagValues)
            }
          } else {
            const pastedNodes = rawNodes.map((raw) => view.state.schema.nodeFromJSON(raw))
            const sourceListTypes =
              payload.sourceListTypes ?? (payload.sourceListType ? [payload.sourceListType] : undefined)
            insertPastedNodes(view, pastedNodes, { sourceListTypes })
          }
        } catch {
          return false
        }
        return true
      }

      const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith('image/')
      )
      if (files.length > 0) {
        event.preventDefault()
        uploadAndInsertImageFiles(files, editorRef, showImageLinkHintRef)
        return true
      }

      // 4. Inside a codeBlock: always paste raw plain text
      if (isCursorInCodeBlock(view.state)) {
        if (plain) {
          event.preventDefault()
          insertPlainTextPreserveLines(view, plain)
          return true
        }
        return false
      }

      // 5. Selected-text single-URL paste protection (turn selection into link)
      if (!view.state.selection.empty && plain) {
        const href = extractSingleUrlFromText(plain)
        if (href) {
          if (plain !== plain.trim() && !html.includes('<a ') && editorRef.current) {
            event.preventDefault()
            editorRef.current.chain().focus().setLink({ href }).run()
            return true
          }
          if (!html || !hasSemanticRichHtml(html, plain)) {
            return false
          }
        }
      }

      // 6. External rich HTML (style-cleaned) vs Markdown vs unstyled HTML fallback
      if (html && hasSemanticRichHtml(html, plain)) {
        const cleaned = cleanWebClipboardHtml(html)
        if (cleaned.trim() && insertHtmlIntoCurrentBox(view, cleaned)) {
          event.preventDefault()
          return true
        }
      }

      if (plain && looksLikeMarkdown(plain)) {
        const mdHtml = markdownToEditorHtml(plain)
        if (mdHtml.trim() && insertHtmlIntoCurrentBox(view, mdHtml)) {
          event.preventDefault()
          return true
        }
      }

      if (html && plain) {
        event.preventDefault()
        insertPlainTextPreserveLines(view, plain)
        return true
      }

      return false
    },
    handleDOMEvents: {
      click(view, event) {
        const anchor = (event.target as HTMLElement | null)?.closest('a[href]')
        if (!anchor || !view.dom.contains(anchor)) return false
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault()
          const href = anchor.getAttribute('href')
          const normalized = href ? normalizeLinkHref(href) : null
          if (normalized) {
            window.open(normalized, '_blank', 'noopener,noreferrer')
          }
          return true
        }
        // Prevent accidental native anchor navigation; LinkBubbleBar opens preview bar on click
        event.preventDefault()
        return false
      },
      drop(view, event) {
        const currentEditor = editorRef.current
        if (!currentEditor) return false
        const dtTypes = event.dataTransfer?.types ? Array.from(event.dataTransfer.types) : []
        const hasCrossDragMime = dtTypes.includes(CROSS_EDITOR_DRAG_MIME)
        if (
          !hasCrossDragMime &&
          (dtTypes.includes('application/x-tagged-note-tree') ||
            dtTypes.includes('application/x-tagged-note-tab') ||
            dtTypes.includes('Files'))
        ) {
          clearActiveCrossEditorDrag()
          return false
        }
        const crossDragRaw = event.dataTransfer?.getData(CROSS_EDITOR_DRAG_MIME) ?? ''
        let crossPayload =
          parseCrossEditorDragPayload(crossDragRaw) ?? getActiveCrossEditorDrag()
        if (!crossPayload) {
          const dragging = (view as unknown as { dragging?: unknown }).dragging
          const sel = view.state.selection
          if (dragging && sel instanceof NodeSelection && !isDisallowedInColumn(sel.node.type.name)) {
            crossPayload = {
              version: 1,
              sourceEditorId: editorId,
              sourceDocumentId: documentIdRef.current,
              kind: 'block',
              sourcePos: sel.from,
              nodeJSON: sel.node.toJSON() as Record<string, any>,
            }
          } else {
            return false
          }
        }

        const isSameDocCrossPane =
          crossPayload.sourceEditorId !== editorId &&
          crossPayload.sourceDocumentId === documentIdRef.current
        const isIntraMulti =
          crossPayload.sourceEditorId === editorId &&
          Boolean(
            (crossPayload.multiItems && crossPayload.multiItems.length > 1) ||
            (crossPayload.excludedBlockIds && crossPayload.excludedBlockIds.length > 0)
          )
        const isIntraListItem =
          crossPayload.sourceEditorId === editorId && isListItemType(crossPayload.nodeJSON.type)
        const isSameEditor = crossPayload.sourceEditorId === editorId
        const columnResolution =
          crossPayload.kind === 'block'
            ? resolveColumnDropTarget(view, event, crossPayload, isSameEditor)
            : null
        const isIntraFromColumn =
          isSameEditor &&
          crossPayload.kind === 'block' &&
          isPosInsideColumn(view.state.doc, crossPayload.sourcePos)

        if (
          isSameEditor &&
          !isIntraMulti &&
          !isIntraListItem &&
          !columnResolution &&
          !isIntraFromColumn
        ) {
          queueMicrotask(() => clearActiveCrossEditorDrag())
          return false
        }

        event.preventDefault()
        event.stopPropagation()

        const resolvedBox =
          crossPayload.kind === 'boxBlock' ? resolveBoxShellTarget(view, event) : null
        const boxPlacement =
          resolvedBox && resolvedBox.placement
            ? { targetPos: resolvedBox.pos, placement: resolvedBox.placement }
            : null
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
        const isCopy = Boolean(event.ctrlKey || event.altKey)
        const sourceEntry = getRegisteredEditor(crossPayload.sourceEditorId)

        // Branch A: Same-document drop (intra multi-drag, intra single listItem drag, column side/exit drag, OR dual-open cross-pane drag)
        if (
          isIntraMulti ||
          isIntraListItem ||
          isSameDocCrossPane ||
          Boolean(columnResolution) && isSameEditor ||
          isIntraFromColumn
        ) {
          const result = transferSameDocumentDrop({
            editor: currentEditor,
            sourceEditor: sourceEntry?.editor ?? null,
            payload: crossPayload,
            isCopy,
            boxPlacement,
            columnDropTarget: columnResolution?.target ?? null,
            dropPos: coords?.pos ?? null,
          })
          cleanupAfterCrossEditorDrop(sourceEntry?.editor ?? null, currentEditor)
          clearActiveCrossEditorDrag()
          if (result.moved && result.newTagValues.length > 0) {
            persistAndMergeBlockTagValuesRef.current(result.newTagValues)
          }
          return true
        }

        // Branch B: Cross-document Box drop without Ctrl/Alt -> Move / Sync / Copy menu
        const allItemsAreBoxes =
          crossPayload.multiItems && crossPayload.multiItems.length > 0
            ? crossPayload.multiItems.every((i) => i.kind === 'boxBlock')
            : crossPayload.kind === 'boxBlock'
        if (!isCopy && allItemsAreBoxes && onRequestCrossDocBoxDropRef?.current) {
          cleanupAfterCrossEditorDrop(sourceEntry?.editor ?? null, currentEditor)
          clearActiveCrossEditorDrag()
          onRequestCrossDocBoxDropRef.current({
            payload: crossPayload,
            boxPlacement,
            dropPos: coords?.pos ?? null,
            anchor: { x: event.clientX, y: event.clientY },
          })
          return true
        }

        // Branch C: Cross-document direct drop (block, mixed items, or Ctrl/Alt copy)
        const result = transferCrossEditorDrop({
          sourceEditor: sourceEntry?.editor ?? null,
          targetEditor: currentEditor,
          targetEditorId: editorId,
          payload: crossPayload,
          isCopy,
          boxPlacement,
          columnDropTarget: columnResolution?.target ?? null,
          dropPos: coords?.pos ?? null,
        })

        cleanupAfterCrossEditorDrop(sourceEntry?.editor ?? null, currentEditor)
        clearActiveCrossEditorDrag()

        if (result.blockedByCycle) {
          showImageLinkHintRef.current('无法将同步盒嵌套到自身内部')
        }
        if (result.inserted && result.newTagValues.length > 0) {
          persistAndMergeBlockTagValuesRef.current(result.newTagValues)
        }
        return true
      },
    },
    handleDrop(view, event, _slice, moved) {
      if (moved) return false
      const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
      const targetImage = resolveDropImageTarget(view, event)
      const externalColumnTarget = resolveExternalColumnDropTarget(view, event)?.target ?? null
      const anchor = { x: event.clientX, y: event.clientY }

      // Support dragging assets (images and non-image files) directly from DatabaseView onto the editor
      const treePayloadRaw = event.dataTransfer?.getData('application/x-tagged-note-tree')
      if (treePayloadRaw && assetRepoRef.current) {
        try {
          const parsed = JSON.parse(treePayloadRaw)
          if (
            parsed?.type === 'asset' &&
            Array.isArray(parsed.assetIds) &&
            parsed.assetIds.length > 0
          ) {
            event.preventDefault()
            const repo = assetRepoRef.current
            const assetIds = parsed.assetIds as string[]
            void (async () => {
              const resolvedAssets: Asset[] = []
              for (const assetId of assetIds) {
                const asset = await repo.getAsset(assetId)
                if (asset) resolvedAssets.push(asset)
              }
              if (resolvedAssets.length === 0) return

              const allRenderableImages = resolvedAssets.every(
                (asset) =>
                  asset.asset_kind === 'image' &&
                  !NON_BROWSER_IMAGE_EXTS.has((asset.ext || '').toLowerCase())
              )
              if (allRenderableImages && onRequestImageDropRef?.current) {
                onRequestImageDropRef.current({
                  source: 'assets',
                  assets: resolvedAssets,
                  dropPos: coords?.pos ?? null,
                  targetImage,
                  columnDropTarget: externalColumnTarget,
                  anchor,
                })
                return
              }

              let insertPos = coords?.pos
              for (const asset of resolvedAssets) {
                const liveEditor = editorRef.current
                if (!liveEditor || liveEditor.isDestroyed) continue
                const extLower = (asset.ext || '').toLowerCase()
                const src = getAssetOriginalUrl(asset)
                const isRenderableImage =
                  asset.asset_kind === 'image' && !NON_BROWSER_IMAGE_EXTS.has(extLower)
                const nodeContent = isRenderableImage
                  ? {
                    type: 'image',
                    attrs: { src, alt: asset.original_name, mediaId: asset.id },
                  }
                  : {
                    type: 'assetFile',
                    attrs: {
                      assetId: asset.id,
                      name: asset.original_name,
                      ext: asset.ext || '',
                      mimeType: asset.mime_type || '',
                      sizeBytes: typeof asset.size_bytes === 'number' ? asset.size_bytes : null,
                      assetKind: asset.asset_kind || 'other',
                      src,
                    },
                  }

                if (typeof insertPos === 'number') {
                  const clamped = Math.min(Math.max(0, insertPos), liveEditor.state.doc.content.size)
                  const contentToInsert = wrapIfDocRoot(liveEditor.state.doc, clamped, nodeContent)
                  liveEditor.chain().focus().insertContentAt(clamped, contentToInsert).run()
                  insertPos = liveEditor.state.selection.to
                } else {
                  const pos = liveEditor.state.selection.from
                  const contentToInsert = wrapIfDocRoot(liveEditor.state.doc, pos, nodeContent)
                  liveEditor.chain().focus().insertContent(contentToInsert).run()
                }
              }
            })()
            return true
          }
        } catch {
          // Fall through to OS file drop
        }
      }

      const files = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
        f.type.startsWith('image/')
      )
      if (files.length === 0) return false
      event.preventDefault()
      if (onRequestImageDropRef?.current) {
        onRequestImageDropRef.current({
          source: 'files',
          files,
          dropPos: coords?.pos ?? null,
          targetImage,
          columnDropTarget: externalColumnTarget,
          anchor,
        })
      } else {
        uploadAndInsertImageFiles(files, editorRef, showImageLinkHintRef, coords?.pos)
      }
      return true
    },
  }
}
