import React, { createContext, useContext } from 'react'
import type { Tag, TagProperty, BlockTagValue, TagPreset } from '../../types/domain'

export interface BoxEditorContextValue {
  showTags: boolean
  showInheritedTags: boolean
  showTimestamps: boolean
  showUid: boolean
  tagDefinitions: Record<string, Tag>
  tagProperties: Record<string, TagProperty[]>
  blockValuesMap: Record<string, BlockTagValue[]>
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
  onNavigateToTag?: (tagId: string) => void
  onEditDateDivider?: (pos: number) => void
}

const DEFAULT_CONTEXT: BoxEditorContextValue = {
  showTags: false,
  showInheritedTags: false,
  showTimestamps: false,
  showUid: false,
  tagDefinitions: {},
  tagProperties: {},
  blockValuesMap: {},
  presets: [],
  allTags: [],
  onOpenTagPicker: () => {},
  onRemoveTag: () => {},
  onUpdatePropertyValue: () => {},
  onNavigateToTag: undefined,
  onEditDateDivider: undefined,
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
