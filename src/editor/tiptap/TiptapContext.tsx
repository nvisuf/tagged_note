import React, { createContext, useContext } from 'react'
import type { Tag, TagProperty, BlockTagValue, TagPreset } from '../../types/domain'

export interface TiptapEditorContextValue {
  tagDefinitions: Record<string, Tag>
  tagProperties: Record<string, TagProperty[]>
  blockValuesMap: Record<string, BlockTagValue[]>
  presets: TagPreset[]
  allTags: Tag[]
  showTags: boolean
  showTimestamps: boolean
  showUid: boolean
  showType: boolean
  onNavigateToTag?: (tagId: string) => void
  onOpenTagPicker: (blockId: string) => void
  onRemoveTag: (blockId: string, tagId: string) => void
  onUpdatePropertyValue: (
    blockId: string,
    tagId: string,
    propertyId: string,
    rawVal: any,
    numMin?: number,
    numMax?: number
  ) => void
}

const defaultContext: TiptapEditorContextValue = {
  tagDefinitions: {},
  tagProperties: {},
  blockValuesMap: {},
  presets: [],
  allTags: [],
  showTags: false,
  showTimestamps: false,
  showUid: false,
  showType: false,
  onNavigateToTag: undefined,
  onOpenTagPicker: () => {},
  onRemoveTag: () => {},
  onUpdatePropertyValue: () => {},
}

export const TiptapEditorContext = createContext<TiptapEditorContextValue>(defaultContext)

export const useTiptapEditorContext = () => useContext(TiptapEditorContext)

export const TiptapEditorProvider: React.FC<{
  value: TiptapEditorContextValue
  children: React.ReactNode
}> = ({ value, children }) => {
  return (
    <TiptapEditorContext.Provider value={value}>
      {children}
    </TiptapEditorContext.Provider>
  )
}
