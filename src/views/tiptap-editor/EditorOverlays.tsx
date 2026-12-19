import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { TagAutocompleteModal } from '../../components/tags/TagAutocompleteModal'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { extractAssetIdFromSrc } from '../../db/backfill-assets'
import { DEFAULT_STORAGE_ROOT_ID } from '../../db/migrations'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import {
  BoxTimestampEditDialog,
  type BoxTimestampEditConfirmPayload,
} from '../../editor/components/BoxTimestampEditDialog'
import { DocumentHistoryDrawer } from '../../editor/components/DocumentHistoryDrawer'
import { EditorOutline } from '../../editor/components/EditorOutline'
import { ImageLightbox, type LightboxImageItem } from '../../editor/components/ImageLightbox'
import { SnapshotDiffModal } from '../../editor/components/SnapshotDiffModal'
import { parseFlexibleDateString } from '../../editor/extensions/DateDivider'
import type {
  Asset,
  DocumentSnapshotMeta,
  DocumentSnapshotPayload,
  DocumentSnapshotRecord,
  Tag,
  TagPreset,
} from '../../types/domain'
import {
  applyDateToTimestamp,
  formatDateOnly,
  getEffectiveBoxTimestamp,
  type TimestampSource,
} from '../../utils/box-timestamp'
import { getBoxTagIdsByBlockId } from './useEditorTags'

const InsertDateDialog: React.FC<{
  editor: Editor
  open: boolean
  onOpenChange: (open: boolean) => void
}> = ({ editor, open, onOpenChange }) => {
  const [insertDateText, setInsertDateText] = useState(() => formatDateOnly(Date.now()))
  const [insertDateError, setInsertDateError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setInsertDateText(formatDateOnly(Date.now()))
      setInsertDateError(null)
    }
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>按日期插入模块</DialogTitle>
          <DialogDescription>
            输入日期后会自动定位到对应时间位置，仅补齐缺失的年/月/日线并新建盒子。
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const parsed = parseFlexibleDateString(insertDateText)
            if (!parsed) {
              setInsertDateError('请输入有效日期，如 2026/11/18 或 2026-11-18')
              return
            }
            editor.chain().focus().insertDateEntryAtChronologicalPosition(parsed.fullDate).run()
            onOpenChange(false)
          }}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <Label htmlFor="insert-date-input">日期</Label>
            <div className="flex items-center gap-2">
              <Input
                id="insert-date-input"
                type="text"
                value={insertDateText}
                onChange={(e) => {
                  setInsertDateText(e.target.value)
                  if (insertDateError) setInsertDateError(null)
                }}
                placeholder="2026/11/18 或 2026-11-18"
                autoFocus
              />
              <Input
                type="date"
                aria-label="选择日期"
                value={parseFlexibleDateString(insertDateText)?.fullDate ?? ''}
                onChange={(e) => {
                  if (e.target.value) {
                    setInsertDateText(e.target.value)
                    setInsertDateError(null)
                  }
                }}
                className="w-36 shrink-0"
              />
            </div>
            {insertDateError && <p className="text-xs text-destructive">{insertDateError}</p>}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" size="sm">
              插入并跳转
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface EditorOverlaysProps {
  editor: Editor
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  lightboxState: { images: LightboxImageItem[]; initialIndex: number } | null
  onCloseLightbox: () => void
  onOpenAssetInDatabase?: (asset: Asset) => void
  showOutlineDates: boolean
  showOutlineHeadings: boolean
  onToggleOutlineDates: () => void
  onToggleOutlineHeadings: () => void
  editingBoxTimestampPos: number | null
  onClearEditingBoxTimestamp: () => void
  insertDateDialogOpen: boolean
  onInsertDateDialogOpenChange: (open: boolean) => void
  activePicker: { blockId: string; anchor?: { x: number; y: number } } | null
  onCloseActivePicker: () => void
  allTags: Tag[]
  presets: TagPreset[]
  onSelectTag: (tag: Tag, blockId: string) => void
  onSelectPreset: (preset: TagPreset, blockId: string) => void
  onCreateTag: (name: string, blockId: string) => Promise<void>
  hasSnapshots: boolean
  historyDrawerOpen: boolean
  onCloseHistoryDrawer: () => void
  snapshots: DocumentSnapshotMeta[]
  historyLoading: boolean
  onSaveManualSnapshot: (label?: string) => Promise<void>
  onOpenSnapshotModal: (snapshotId: string, confirmRestore: boolean) => Promise<void>
  onDeleteManualSnapshot: (snapshotId: string) => Promise<void>
  diffModalOpen: boolean
  onDiffModalOpenChange: (open: boolean) => void
  selectedSnapshot: DocumentSnapshotRecord | null
  previousSnapshot: DocumentSnapshotRecord | null
  liveSnapshotPayload: DocumentSnapshotPayload | null
  tagNamesMap: Record<string, string>
  onInsertBlockFromSnapshot: (snapshotId: string, blockId: string) => Promise<void>
  onRestoreDocumentFromSnapshot: (snapshotId: string) => Promise<void>
  initialConfirmRestore: boolean
}

export const EditorOverlays: React.FC<EditorOverlaysProps> = ({
  editor,
  assetRepo,
  lightboxState,
  onCloseLightbox,
  onOpenAssetInDatabase,
  showOutlineDates,
  showOutlineHeadings,
  onToggleOutlineDates,
  onToggleOutlineHeadings,
  editingBoxTimestampPos,
  onClearEditingBoxTimestamp,
  insertDateDialogOpen,
  onInsertDateDialogOpenChange,
  activePicker,
  onCloseActivePicker,
  allTags,
  presets,
  onSelectTag,
  onSelectPreset,
  onCreateTag,
  hasSnapshots,
  historyDrawerOpen,
  onCloseHistoryDrawer,
  snapshots,
  historyLoading,
  onSaveManualSnapshot,
  onOpenSnapshotModal,
  onDeleteManualSnapshot,
  diffModalOpen,
  onDiffModalOpenChange,
  selectedSnapshot,
  previousSnapshot,
  liveSnapshotPayload,
  tagNamesMap,
  onInsertBlockFromSnapshot,
  onRestoreDocumentFromSnapshot,
  initialConfirmRestore,
}) => {
  const editingBoxTimestampInfo = useMemo(() => {
    if (editingBoxTimestampPos === null) return null
    if (editingBoxTimestampPos < 0 || editingBoxTimestampPos >= editor.state.doc.content.size) {
      return null
    }
    const node = editor.state.doc.nodeAt(editingBoxTimestampPos)
    if (!node || node.type.name !== 'boxBlock') return null
    const isTopLevel = editor.state.doc.resolve(editingBoxTimestampPos).depth === 0
    return {
      pos: editingBoxTimestampPos,
      createdAt: node.attrs.createdAt as number | null | undefined,
      customCreatedAt: node.attrs.customCreatedAt as number | null | undefined,
      customCreatedAtHasTime: node.attrs.customCreatedAtHasTime as boolean | undefined,
      timestampSource: node.attrs.timestampSource as TimestampSource | undefined,
      isTopLevel,
    }
  }, [editor, editingBoxTimestampPos])

  const handleEditBoxTimestampConfirm = useCallback(
    (payload: BoxTimestampEditConfirmPayload) => {
      if (!editingBoxTimestampInfo) return
      const boxPos = editingBoxTimestampInfo.pos
      const boxNode = editor.state.doc.nodeAt(boxPos)
      if (!boxNode || boxNode.type.name !== 'boxBlock') {
        onClearEditingBoxTimestamp()
        return
      }

      const baseTs = getEffectiveBoxTimestamp(boxNode.attrs)
      let nextCustomTs = applyDateToTimestamp(baseTs, 'day', payload.date, !payload.clearTime)
      if (!payload.clearTime && payload.time) {
        const [hhStr, mmStr] = payload.time.split(':')
        const hh = Number.parseInt(hhStr ?? '0', 10)
        const mm = Number.parseInt(mmStr ?? '0', 10)
        if (Number.isFinite(hh) && Number.isFinite(mm)) {
          const d = new Date(nextCustomTs)
          d.setHours(hh, mm, 0, 0)
          nextCustomTs = d.getTime()
        }
      }
      const nextSource = boxNode.attrs.timestampSource === 'imported' ? 'imported' : 'manual'
      const nextAttrs = {
        ...boxNode.attrs,
        customCreatedAt: nextCustomTs,
        customCreatedAtHasTime: !payload.clearTime,
        timestampSource: nextSource,
      }

      const chain = editor.chain().focus().command(({ tr }) => {
        const current = tr.doc.nodeAt(boxPos)
        if (!current || current.type.name !== 'boxBlock') return false
        tr.setNodeMarkup(boxPos, undefined, nextAttrs)
        tr.setMeta('skipAutoDateDivider', true)
        return true
      })

      if (payload.moveToDate && editingBoxTimestampInfo.isTopLevel) {
        chain.moveBoxToDate(boxPos, payload.date)
      }
      chain.run()
      onClearEditingBoxTimestamp()
    },
    [editor, editingBoxTimestampInfo, onClearEditingBoxTimestamp]
  )

  const handleResetBoxTimestamp = useCallback(() => {
    if (!editingBoxTimestampInfo) return
    const boxPos = editingBoxTimestampInfo.pos
    const boxNode = editor.state.doc.nodeAt(boxPos)
    if (boxNode && boxNode.type.name === 'boxBlock') {
      const tr = editor.state.tr.setNodeMarkup(boxPos, undefined, {
        ...boxNode.attrs,
        customCreatedAt: null,
        customCreatedAtHasTime: true,
        timestampSource: 'auto',
      })
      tr.setMeta('skipAutoDateDivider', true)
      editor.view.dispatch(tr)
    }
    onClearEditingBoxTimestamp()
  }, [editor, editingBoxTimestampInfo, onClearEditingBoxTimestamp])

  return (
    <>
      <ImageLightbox
        images={lightboxState?.images ?? []}
        initialIndex={lightboxState?.initialIndex ?? null}
        onClose={onCloseLightbox}
        onOpenInDatabase={
          onOpenAssetInDatabase && assetRepo
            ? (item) => {
                void (async () => {
                  let resolvedAsset: Asset | null = null
                  const extractedId = extractAssetIdFromSrc(item.src) || item.mediaId || null
                  if (extractedId) {
                    resolvedAsset = await assetRepo.getAsset(extractedId)
                  }
                  if (!resolvedAsset && item.src.startsWith('/api/assets/')) {
                    const cleanRel = item.src.split(/[?#]/)[0].slice('/api/'.length)
                    resolvedAsset = await assetRepo.getAssetByRootPath(
                      DEFAULT_STORAGE_ROOT_ID,
                      cleanRel
                    )
                  }
                  if (resolvedAsset) {
                    onCloseLightbox()
                    onOpenAssetInDatabase(resolvedAsset)
                  }
                })()
              }
            : undefined
        }
      />

      <EditorOutline
        editor={editor}
        showDates={showOutlineDates}
        showHeadings={showOutlineHeadings}
        onToggleDates={onToggleOutlineDates}
        onToggleHeadings={onToggleOutlineHeadings}
      />

      <BoxTimestampEditDialog
        open={editingBoxTimestampInfo !== null}
        onOpenChange={(open) => {
          if (!open) onClearEditingBoxTimestamp()
        }}
        createdAt={editingBoxTimestampInfo?.createdAt}
        customCreatedAt={editingBoxTimestampInfo?.customCreatedAt}
        customCreatedAtHasTime={editingBoxTimestampInfo?.customCreatedAtHasTime}
        timestampSource={editingBoxTimestampInfo?.timestampSource}
        isTopLevel={editingBoxTimestampInfo?.isTopLevel ?? false}
        onConfirm={handleEditBoxTimestampConfirm}
        onResetToSystem={handleResetBoxTimestamp}
      />

      <InsertDateDialog
        editor={editor}
        open={insertDateDialogOpen}
        onOpenChange={onInsertDateDialogOpenChange}
      />

      {activePicker && (
        <TagAutocompleteModal
          existingTags={allTags}
          presets={presets}
          anchorPosition={activePicker.anchor}
          currentTagIds={getBoxTagIdsByBlockId(editor, activePicker.blockId)}
          onSelectTag={(tag) => onSelectTag(tag, activePicker.blockId)}
          onSelectPreset={(preset) => onSelectPreset(preset, activePicker.blockId)}
          onCreateTag={async (name) => {
            await onCreateTag(name, activePicker.blockId)
            onCloseActivePicker()
          }}
          onClose={onCloseActivePicker}
        />
      )}

      {hasSnapshots && (
        <>
          <DocumentHistoryDrawer
            open={historyDrawerOpen}
            onClose={onCloseHistoryDrawer}
            snapshots={snapshots}
            loading={historyLoading}
            onSaveManual={onSaveManualSnapshot}
            onSelectSnapshot={(id) => void onOpenSnapshotModal(id, false)}
            onQuickRestore={(id) => void onOpenSnapshotModal(id, true)}
            onDeleteSnapshot={onDeleteManualSnapshot}
          />
          <SnapshotDiffModal
            open={diffModalOpen}
            onOpenChange={onDiffModalOpenChange}
            snapshot={selectedSnapshot}
            previousSnapshot={previousSnapshot}
            livePayload={liveSnapshotPayload}
            tagNames={tagNamesMap}
            onInsertBlock={onInsertBlockFromSnapshot}
            onRestoreDocument={onRestoreDocumentFromSnapshot}
            initialConfirmRestore={initialConfirmRestore}
          />
        </>
      )}
    </>
  )
}
