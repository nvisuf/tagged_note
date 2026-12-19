import type React from 'react'
import { Extension, type Editor } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import Mathematics from '@tiptap/extension-mathematics'
import Placeholder from '@tiptap/extension-placeholder'
import { TableKit } from '@tiptap/extension-table'
import { TextStyleKit } from '@tiptap/extension-text-style'
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'
import type { EditorProps } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import 'katex/dist/katex.min.css'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import {
  collectDocBlockIds,
  collectJsonBlockIds,
  insertPastedNode,
  isCutTokenConsumed,
  markCutTokenConsumed,
  parseClipboardPayloadFromHtml,
  prepareBoxJsonForPaste,
} from '../../editor/box-clipboard'
import {
  clearActiveCrossEditorDrag,
  CROSS_EDITOR_DRAG_MIME,
  getActiveCrossEditorDrag,
  getRegisteredEditor,
  parseCrossEditorDragPayload,
  transferCrossEditorDrop,
  tryLinkedRedo,
  tryLinkedUndo,
} from '../../editor/editor-registry'
import { AssetFileBlock } from '../../editor/extensions/AssetFileBlock'
import { BlockMetadata } from '../../editor/extensions/block-metadata'
import { BoxBlock, PreventTabFocusEscape, resolveBoxShellTarget } from '../../editor/extensions/BoxBlock'
import { BoxTimelineDocument, DateDivider } from '../../editor/extensions/DateDivider'
import { BoxImage, InlineImage } from '../../editor/extensions/InlineImage'
import { RawHtmlBlock } from '../../editor/extensions/RawHtmlBlock'
import { TagSuggestion } from '../../editor/extensions/tag-suggestion'
import { uploadImageFile } from '../../services/asset-storage'
import { useAppStore } from '../../store/useAppStore'
import type { BlockTagValue, Tag, TagPreset } from '../../types/domain'
import { getAssetOriginalUrl } from '../databaseview/asset-media-url'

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
        node.type.name === 'boxBlock' || node.type.name === 'dateDivider' ? 1000 : 0,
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
    PreventTabFocusEscape,
    DateDivider,
    StarterKit.configure({
      document: false,
      trailingNode: false,
      dropcursor: {
        color: 'hsl(var(--primary))',
        width: 3,
      },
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
    TableKit,
    TaskList,
    TaskItem.configure({
      nested: true,
    }),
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

interface CreateEditorPropsParams {
  editorId: string
  editorRef: React.MutableRefObject<Editor | null>
  documentIdRef: React.MutableRefObject<string>
  assetRepoRef: React.MutableRefObject<MaybeAsyncRepo<AssetRepository> | undefined>
  showImageLinkHintRef: React.MutableRefObject<(msg: string) => void>
  persistAndMergeBlockTagValuesRef: React.MutableRefObject<(records: BlockTagValue[]) => void>
}

export function createEditorProps({
  editorId,
  editorRef,
  documentIdRef,
  assetRepoRef,
  showImageLinkHintRef,
  persistAndMergeBlockTagValuesRef,
}: CreateEditorPropsParams): EditorProps {
  return {
    handlePaste(view, event) {
      const html = event.clipboardData?.getData('text/html') ?? ''
      const payload = parseClipboardPayloadFromHtml(html)
      if (payload) {
        event.preventDefault()
        try {
          if (payload.kind === 'boxBlock') {
            const isFreshCut =
              payload.mode === 'cut' &&
              Boolean(payload.cutToken) &&
              !isCutTokenConsumed(payload.cutToken)
            const currentDocId = documentIdRef.current
            const isSameDocument = !payload.sourceDocumentId || payload.sourceDocumentId === currentDocId
            const existingDocIds = isFreshCut && isSameDocument ? collectDocBlockIds(view.state.doc) : null
            const payloadIds = isFreshCut && isSameDocument ? collectJsonBlockIds(payload.nodeJSON) : []
            const hasDocIdCollision = Boolean(
              existingDocIds && payloadIds.some((id) => existingDocIds.has(id))
            )
            const preserveBlockIds = isFreshCut && isSameDocument && !hasDocIdCollision
            const preserveTimestamps = isFreshCut && !hasDocIdCollision

            const { nodeJSON, newTagValues } = prepareBoxJsonForPaste(
              payload.nodeJSON,
              payload.tagValuesByBlockId,
              Date.now(),
              { preserveBlockIds, preserveTimestamps }
            )
            const pastedNode = view.state.schema.nodeFromJSON(nodeJSON)
            if (insertPastedNode(view, pastedNode)) {
              if (isFreshCut && payload.cutToken) {
                markCutTokenConsumed(payload.cutToken)
              }
              persistAndMergeBlockTagValuesRef.current(newTagValues)
            }
          } else {
            const pastedNode = view.state.schema.nodeFromJSON(payload.nodeJSON)
            insertPastedNode(view, pastedNode)
          }
        } catch {
          return false
        }
        return true
      }

      const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith('image/')
      )
      if (files.length === 0) return false
      event.preventDefault()
      uploadAndInsertImageFiles(files, editorRef, showImageLinkHintRef)
      return true
    },
    handleDOMEvents: {
      drop(view, event) {
        const currentEditor = editorRef.current
        if (!currentEditor) return false
        const crossDragRaw = event.dataTransfer?.getData(CROSS_EDITOR_DRAG_MIME) ?? ''
        const crossPayload =
          parseCrossEditorDragPayload(crossDragRaw) ?? getActiveCrossEditorDrag()
        if (!crossPayload || crossPayload.sourceEditorId === editorId) {
          return false
        }
        event.preventDefault()
        event.stopPropagation()

        const resolvedBox =
          crossPayload.kind === 'boxBlock' ? resolveBoxShellTarget(view, event) : null
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
        const sourceEntry = getRegisteredEditor(crossPayload.sourceEditorId)
        const isCopy = Boolean(event.ctrlKey || event.altKey)

        const result = transferCrossEditorDrop({
          sourceEditor: sourceEntry?.editor ?? null,
          targetEditor: currentEditor,
          targetEditorId: editorId,
          payload: crossPayload,
          isCopy,
          boxPlacement:
            resolvedBox && resolvedBox.placement
              ? { targetPos: resolvedBox.pos, placement: resolvedBox.placement }
              : null,
          dropPos: coords?.pos ?? null,
        })

        view.dom
          .querySelectorAll('[data-drop-position]')
          .forEach((el) => el.removeAttribute('data-drop-position'))
        clearActiveCrossEditorDrag()

        if (result.inserted && result.newTagValues.length > 0) {
          persistAndMergeBlockTagValuesRef.current(result.newTagValues)
        }
        return true
      },
    },
    handleDrop(view, event, _slice, moved) {
      if (moved) return false
      const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })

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
            void (async () => {
              let insertPos = coords?.pos
              for (const assetId of parsed.assetIds as string[]) {
                const asset = await repo.getAsset(assetId)
                const liveEditor = editorRef.current
                if (!asset || !liveEditor || liveEditor.isDestroyed) continue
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
      uploadAndInsertImageFiles(files, editorRef, showImageLinkHintRef, coords?.pos)
      return true
    },
  }
}
