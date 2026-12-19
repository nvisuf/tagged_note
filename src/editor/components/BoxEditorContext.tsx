import React, { createContext, useContext } from 'react'
import type { Tag, TagProperty, BlockTagValue, TagPreset } from '../../types/domain'
import type { EffectiveTagInstance } from '../../services/tag-inheritance'

export type ContextTagProperty = TagProperty & {
  inheritedFromTagId?: string | null
  inheritedFromTagName?: string
}

export interface BoxEditorContextValue {
  editorId?: string
  documentId?: string
  showTags: boolean
  showInheritedTags: boolean
  showTimestamps: boolean
  showUid: boolean
  tagDefinitions: Record<string, Tag>
  tagProperties: Record<string, ContextTagProperty[]>
  blockValuesMap: Record<string, BlockTagValue[]>
  docInheritedTags: EffectiveTagInstance[]
  presets: TagPreset[]
  allTags: Tag[]
  onOpenTagPicker: (blockId: string, anchor?: { x: number; y: number }) => void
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
}

const DEFAULT_CONTEXT: BoxEditorContextValue = {
  editorId: undefined,
  documentId: undefined,
  showTags: false,
  showInheritedTags: false,
  showTimestamps: false,
  showUid: false,
  tagDefinitions: {},
  tagProperties: {},
  blockValuesMap: {},
  docInheritedTags: [],
  presets: [],
  allTags: [],
  onOpenTagPicker: () => { },
  onRemoveTag: () => { },
  onUpdatePropertyValue: () => { },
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
