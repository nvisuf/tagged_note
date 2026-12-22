import React, { useEffect } from 'react'
import { Check, X } from 'lucide-react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
} from '@/components/ui'
import type { AppRepositories } from '../../db/database-service'
import type { Asset, Document, Folder, StorageRoot } from '../../types/domain'
import { getAssetOriginalUrl } from '../../services/asset-media-url'
import { MountRootsDialog } from './MountRootsDialog'

interface MoveToFolderDialogProps {
  open: boolean
  title: string
  label: string
  value: string
  onChangeValue: (nextValue: string) => void
  options: Array<{ value: string; label: string }>
  onClose: () => void
  onConfirm: () => void
}

const MoveToFolderDialog: React.FC<MoveToFolderDialogProps> = ({
  open,
  title,
  label,
  value,
  onChangeValue,
  options,
  onClose,
  onConfirm,
}) => (
  <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <div className="space-y-3 py-2">
        <label className="text-xs font-medium text-muted-foreground">{label}</label>
        <Select value={value} onChange={(e) => onChangeValue(e.target.value)}>
          {options.map((opt) => (
            <option key={opt.value || '__root__'} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </Select>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button onClick={onConfirm} className="gap-1.5">
          <Check className="w-3.5 h-3.5" />
          确认移动
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
)

interface DatabaseDialogsProps {
  repos: AppRepositories
  mountDialogOpen: boolean
  onMountDialogOpenChange: (open: boolean) => void
  roots: StorageRoot[]
  isBusy: boolean
  syncedFolders: Folder[]
  docFolders: Folder[]
  editorImageUploadFolderId: string | null
  onChangeEditorUploadFolderId: (folderId: string | null) => void
  runAction: (fn: () => Promise<void>) => Promise<void>
  setStatusMessage: (msg: string | null) => void
  movingAssets: Asset[]
  moveTargetFolderId: string
  onChangeMoveTargetFolderId: (id: string) => void
  onCloseMoveAssets: () => void
  onConfirmMoveAssets: () => void
  movingDocuments: Document[]
  moveDocTargetFolderId: string
  onChangeMoveDocTargetFolderId: (id: string) => void
  onCloseMoveDocuments: () => void
  onConfirmMoveDocuments: () => void
  lightboxAsset: Asset | null
  onCloseLightbox: () => void
}

export const DatabaseDialogs: React.FC<DatabaseDialogsProps> = ({
  repos,
  mountDialogOpen,
  onMountDialogOpenChange,
  roots,
  isBusy,
  syncedFolders,
  docFolders,
  editorImageUploadFolderId,
  onChangeEditorUploadFolderId,
  runAction,
  setStatusMessage,
  movingAssets,
  moveTargetFolderId,
  onChangeMoveTargetFolderId,
  onCloseMoveAssets,
  onConfirmMoveAssets,
  movingDocuments,
  moveDocTargetFolderId,
  onChangeMoveDocTargetFolderId,
  onCloseMoveDocuments,
  onConfirmMoveDocuments,
  lightboxAsset,
  onCloseLightbox,
}) => {
  useEffect(() => {
    if (!lightboxAsset) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseLightbox()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lightboxAsset, onCloseLightbox])

  return (
    <>
      <MountRootsDialog
        open={mountDialogOpen}
        onOpenChange={onMountDialogOpenChange}
        roots={roots}
        isBusy={isBusy}
        syncedFolders={syncedFolders}
        editorUploadFolderId={editorImageUploadFolderId}
        onChangeEditorUploadFolderId={onChangeEditorUploadFolderId}
        onPickFolder={async () => repos.fileSync.pickFolderDialog()}
        onBindRoot={async (absPath, name) => {
          await runAction(async () => {
            const res = await repos.fileSync.bindStorageRoot(absPath, { name })
            setStatusMessage(
              `已绑定「${res.root.name}」：扫描 ${res.summary.scannedFiles} 个文件`
            )
          })
        }}
        onScanRoot={async (root) => {
          await runAction(async () => {
            const summary = await repos.fileSync.scanStorageRoot(root.id)
            setStatusMessage(`「${root.name}」扫描完成：${summary.scannedFiles} 文件`)
          })
        }}
        onUnbindRoot={async (root) => {
          if (!window.confirm(`确定解绑「${root.name}」吗？（不会删除硬盘文件）`)) return
          await runAction(async () => {
            await repos.fileSync.unbindStorageRoot(root.id)
            setStatusMessage(`已解绑「${root.name}」`)
          })
        }}
      />

      <MoveToFolderDialog
        open={movingAssets.length > 0}
        title={
          movingAssets.length > 1
            ? `移动 ${movingAssets.length} 个文件`
            : `移动文件：${movingAssets[0]?.original_name ?? ''}`
        }
        label="选择目标文件夹"
        value={moveTargetFolderId}
        onChangeValue={onChangeMoveTargetFolderId}
        options={
          movingAssets.length > 0
            ? syncedFolders.map((f) => ({
                value: f.id,
                label: f.relative_path ? `${f.relative_path} (${f.name})` : `${f.name} (根目录)`,
              }))
            : []
        }
        onClose={onCloseMoveAssets}
        onConfirm={onConfirmMoveAssets}
      />

      <MoveToFolderDialog
        open={movingDocuments.length > 0}
        title={
          movingDocuments.length > 1
            ? `移动 ${movingDocuments.length} 篇文档`
            : `移动文档：${movingDocuments[0]?.title ?? ''}`
        }
        label="选择目标文档文件夹"
        value={moveDocTargetFolderId}
        onChangeValue={onChangeMoveDocTargetFolderId}
        options={[
          { value: '', label: '文档根目录' },
          ...docFolders.map((f) => ({ value: f.id, label: f.name })),
        ]}
        onClose={onCloseMoveDocuments}
        onConfirm={onConfirmMoveDocuments}
      />

      {lightboxAsset && (
        <div
          data-testid="database-lightbox"
          onClick={onCloseLightbox}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-6 animate-in fade-in duration-150"
        >
          <button
            type="button"
            onClick={onCloseLightbox}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20"
            title="关闭 (Esc)"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={getAssetOriginalUrl(lightboxAsset)}
            alt={lightboxAsset.original_name}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full object-contain rounded shadow-2xl"
          />
        </div>
      )}
    </>
  )
}
