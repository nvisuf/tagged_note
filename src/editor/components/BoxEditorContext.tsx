import React, { createContext, useCallback, useContext, useSyncExternalStore } from 'react'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import type {
  Tag,
  TagProperty,
  BlockTagValue,
  TagPreset,
  SyncGroupReference,
} from '../../types/domain'
import type { EffectiveTagInstance } from '../../services/tag-inheritance'

export type ContextTagProperty = TagProperty & {
  inheritedFromTagId?: string | null
  inheritedFromTagName?: string
}

const EMPTY_BLOCK_VALUES: BlockTagValue[] = []

/**
 * Fine-grained external store for per-block tag property values.
 * Updating one block only notifies listeners subscribed to that block (or its descendants),
 * avoiding whole-document Context re-renders when editing a single tag property.
 */
export class BlockValuesStore {
  private map: Record<string, BlockTagValue[]> = {}
  private versions = new Map<string, number>()
  private listeners = new Map<string, Set<() => void>>()

  getMap(): Record<string, BlockTagValue[]> {
    return this.map
  }

  getBlockValues(blockId: string): BlockTagValue[] {
    if (!blockId) return EMPTY_BLOCK_VALUES
    return this.map[blockId] ?? EMPTY_BLOCK_VALUES
  }

  getRevisionForBlocks(blockIds: readonly string[]): number {
    let sum = 0
    for (let i = 0; i < blockIds.length; i++) {
      const id = blockIds[i]
      if (id) sum += this.versions.get(id) ?? 0
    }
    return sum
  }

  setMap(nextMap: Record<string, BlockTagValue[]>): void {
    if (this.map === nextMap) return

    const changedIds = new Set<string>()
    const prevMap = this.map
    for (const key of Object.keys(prevMap)) {
      if (prevMap[key] !== nextMap[key]) changedIds.add(key)
    }
    for (const key of Object.keys(nextMap)) {
      if (prevMap[key] !== nextMap[key]) changedIds.add(key)
    }

    this.map = nextMap
    if (changedIds.size === 0) return

    const toNotify = new Set<() => void>()
    for (const id of changedIds) {
      this.versions.set(id, (this.versions.get(id) ?? 0) + 1)
      const subs = this.listeners.get(id)
      if (subs) {
        for (const fn of subs) toNotify.add(fn)
      }
    }
    for (const fn of toNotify) {
      fn()
    }
  }

  subscribeBlocks(blockIds: readonly string[], listener: () => void): () => void {
    const registeredIds: string[] = []
    for (const id of blockIds) {
      if (!id) continue
      let set = this.listeners.get(id)
      if (!set) {
        set = new Set()
        this.listeners.set(id, set)
      }
      set.add(listener)
      registeredIds.push(id)
    }
    return () => {
      for (const id of registeredIds) {
        const set = this.listeners.get(id)
        if (!set) continue
        set.delete(listener)
        if (set.size === 0) this.listeners.delete(id)
      }
    }
  }
}

export function useBlockTagValuesVersion(
  store: BlockValuesStore,
  blockIds: readonly string[],
  enabled: boolean
): number {
  const idsKey = enabled ? blockIds.filter(Boolean).join('\0') : ''

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!idsKey) return () => {}
      return store.subscribeBlocks(idsKey.split('\0'), onStoreChange)
    },
    [store, idsKey]
  )

  const getSnapshot = useCallback(() => {
    if (!idsKey) return 0
    return store.getRevisionForBlocks(idsKey.split('\0'))
  }, [store, idsKey])

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export interface EditorImageDialogRequest {
  kind: 'url'
  mode: 'insert' | 'replace'
  targetPos: number
  initialUrl?: string
}

export interface BoxEditorContextValue {
  editorId?: string
  documentId?: string
  showTags: boolean
  showInheritedTags: boolean
  showTimestamps: boolean
  showUid: boolean
  showBoxBorders: boolean
  tagDefinitions: Record<string, Tag>
  tagProperties: Record<string, ContextTagProperty[]>
  blockValuesStore: BlockValuesStore
  docInheritedTags: EffectiveTagInstance[]
  presets: TagPreset[]
  allTags: Tag[]
  onOpenTagPicker: (blockId: string, anchor?: { x: number; y: number }) => void
  onOpenBatchTagPicker?: (
    target: { blockIds: string[]; positions: number[] },
    anchor: { x: number; y: number }
  ) => void
  onRemoveTag: (blockId: string, tagId: string, instanceId?: string) => void
  onUpdatePropertyValue: (
    blockId: string,
    tagId: string,
    propertyId: string,
    rawValue: any,
    numMin?: number,
    numMax?: number,
    instanceId?: string
  ) => void
  onOverrideInheritedTag?: (blockId: string, item: EffectiveTagInstance) => void
  onNavigateToTag?: (tagId: string) => void
  onEditBoxTimestamp?: (pos: number) => void
  onOpenAssetById?: (assetId: string) => void
  tagRepo?: MaybeAsyncRepo<TagRepository>
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  assetTagVersion?: number
  onAssetTagsChanged?: () => void
  onOpenImageDialog?: (req: EditorImageDialogRequest) => void
  isDateSorted?: boolean
  syncGroupRefs?: Record<string, SyncGroupReference[]>
  onNavigateToDocument?: (docId: string) => void
  onNotifyHint?: (msg: string) => void
  onSyncBoxChanged?: () => void
}

const DEFAULT_CONTEXT: BoxEditorContextValue = {
  editorId: undefined,
  documentId: undefined,
  showTags: false,
  showInheritedTags: false,
  showTimestamps: false,
  showUid: false,
  showBoxBorders: false,
  tagDefinitions: {},
  tagProperties: {},
  blockValuesStore: new BlockValuesStore(),
  docInheritedTags: [],
  presets: [],
  allTags: [],
  onOpenTagPicker: () => {},
  onRemoveTag: () => {},
  onUpdatePropertyValue: () => {},
  onOverrideInheritedTag: undefined,
  onNavigateToTag: undefined,
  onEditBoxTimestamp: undefined,
  onOpenAssetById: undefined,
}

const BoxEditorContext = createContext<BoxEditorContextValue>(DEFAULT_CONTEXT)

export const BoxEditorProvider: React.FC<{
  value: BoxEditorContextValue
  children: React.ReactNode
}> = ({ value, children }) => {
  return <BoxEditorContext.Provider value={value}>{children}</BoxEditorContext.Provider>
}

export function useBoxEditorContext(): BoxEditorContextValue {
  return useContext(BoxEditorContext)
}
