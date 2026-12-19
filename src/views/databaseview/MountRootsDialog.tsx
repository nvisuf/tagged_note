import React, { useState } from 'react'
import { FolderOpen, HardDrive, RefreshCw, Unlink } from 'lucide-react'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
} from '@/components/ui'
import type { Folder, StorageRoot } from '../../types/domain'

interface MountRootsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  roots: StorageRoot[]
  isBusy: boolean
  onPickFolder: () => Promise<string | null>
  onBindRoot: (absPath: string, name?: string) => Promise<void>
  onScanRoot: (root: StorageRoot) => Promise<void>
  onUnbindRoot: (root: StorageRoot) => Promise<void>
  syncedFolders?: Folder[]
  editorUploadFolderId?: string | null
  onChangeEditorUploadFolderId?: (folderId: string | null) => void
}

export const MountRootsDialog: React.FC<MountRootsDialogProps> = ({
  open,
  onOpenChange,
  roots,
  isBusy,
  onPickFolder,
  onBindRoot,
  onScanRoot,
  onUnbindRoot,
  syncedFolders = [],
  editorUploadFolderId = null,
  onChangeEditorUploadFolderId,
}) => {
  const [bindPath, setBindPath] = useState('')
  const [bindName, setBindName] = useState('')
  const rootById = new Map(roots.map((r) => [r.id, r]))

  const handlePick = async () => {
    const picked = await onPickFolder()
    if (picked) setBindPath(picked)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!bindPath.trim()) return
    await onBindRoot(bindPath.trim(), bindName.trim() || undefined)
    setBindPath('')
    setBindName('')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <HardDrive className="w-4 h-4 text-cyan-500" />
            挂载本地文件夹（双向同步根目录）
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-2">
            <div className="flex items-center gap-2">
              <Input
                value={bindPath}
                onChange={(e) => setBindPath(e.target.value)}
                placeholder="本地文件夹绝对路径，如 D:\Art\Reference"
                className="flex-1 text-xs h-8"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handlePick()}
                disabled={isBusy}
                className="h-8 gap-1.5 text-xs shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                浏览
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <Input
                value={bindName}
                onChange={(e) => setBindName(e.target.value)}
                placeholder="显示名称（可选，默认取目录名）"
                className="flex-1 text-xs h-8"
              />
              <Button type="submit" size="sm" disabled={isBusy || !bindPath.trim()} className="h-8 text-xs">
                挂载并扫描
              </Button>
            </div>
          </form>

          <div className="space-y-1.5 max-h-60 overflow-y-auto">
            <div className="text-[11px] font-medium text-muted-foreground">已挂载目录 ({roots.length})</div>
            {roots.length === 0 ? (
              <div className="text-xs text-muted-foreground py-4 text-center border border-dashed border-border rounded-md">
                尚未挂载任何本地素材文件夹
              </div>
            ) : (
              roots.map((root) => (
                <div
                  key={root.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border border-border bg-muted/20 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium truncate">{root.name}</span>
                      <Badge variant={root.is_online ? 'secondary' : 'destructive'} size="sm">
                        {root.is_online ? '在线' : '离线'}
                      </Badge>
                    </div>
                    <div
                      className="text-[11px] text-muted-foreground font-mono truncate"
                      title={root.last_mount_path || ''}
                    >
                      {root.last_mount_path || '未知路径'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => void onScanRoot(root)}
                      className="h-7 px-2 text-xs gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      扫描
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => void onUnbindRoot(root)}
                      className="h-7 px-2 text-xs gap-1 text-destructive hover:text-destructive"
                    >
                      <Unlink className="w-3 h-3" />
                      解绑
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>

          {onChangeEditorUploadFolderId && (
            <div className="space-y-1.5 pt-2 border-t border-border">
              <div className="text-[11px] font-medium text-muted-foreground">
                文档上传图片保存位置（粘贴 / 拖入非素材库图片时）
              </div>
              <Select
                value={editorUploadFolderId ?? ''}
                onChange={(e) => onChangeEditorUploadFolderId(e.target.value || null)}
                data-testid="editor-upload-folder-select"
                className="h-8 text-xs"
              >
                <option value="">默认：文档附件 (data/assets/)</option>
                {syncedFolders.map((f) => {
                  const rName = f.root_id ? rootById.get(f.root_id)?.name : null
                  const prefix = rName ? `${rName} / ` : ''
                  const label = f.relative_path
                    ? `${prefix}${f.relative_path}`
                    : `${rName || f.name} (根目录)`
                  return (
                    <option key={f.id} value={f.id}>
                      {label}
                    </option>
                  )
                })}
              </Select>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
