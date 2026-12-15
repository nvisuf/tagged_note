/**
 * Canonical domain models for Tagged Note
 */

export interface Document {
  id: string
  title: string
  created_at: number
  updated_at: number
  deleted_at?: number | null
}

export type BlockType = 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'heading4' | 'checklist' | 'details' | 'image'

export interface Block {
  id: string
  document_id: string
  parent_block_id: string | null
  type: BlockType | string
  content_json: string
  content_text: string
  sort_order: string
  created_at: number
  updated_at: number
}

export interface Tag {
  id: string
  name: string
  icon?: string
  color?: string
  created_at: number
  updated_at: number
  deleted_at?: number | null
  aliases?: string[]
}

export type PropertyType = 'text' | 'number' | 'range' | 'select' | 'multi_select' | 'tag_ref'

export interface PropertySelectOption {
  id: string
  type: 'text' | 'tag' | 'preset'
  value: string
  tag_id?: string
  preset_id?: string
  color?: string
  icon?: string
}

export interface PropertyOptionsConfig {
  options: PropertySelectOption[]
  defaultValue?: string | string[]
  useDefaultValue?: boolean
  allowMultiple?: boolean
}

export function parseOptionsConfig(optionsJson?: string): PropertyOptionsConfig {
  if (!optionsJson) {
    return { options: [] }
  }
  try {
    const parsed = JSON.parse(optionsJson)
    if (Array.isArray(parsed)) {
      return {
        options: parsed.map((item, index) => {
          if (typeof item === 'string') {
            const isPreset = item.startsWith('⚡')
            const isTag = item.startsWith('#')
            return {
              id: `opt_${index}`,
              type: isPreset ? 'preset' : isTag ? 'tag' : 'text',
              value: isPreset || isTag ? item.slice(1) : item,
            }
          }
          return item
        }),
      }
    }
    if (typeof parsed === 'object' && parsed !== null && Array.isArray(parsed.options)) {
      return parsed
    }
    return { options: [] }
  } catch {
    return { options: [] }
  }
}

export interface Property {
  id: string
  name: string
  type: PropertyType
  options_json?: string
  created_at?: number
  deleted_at?: number | null
}

export interface TagProperty {
  id: string
  tag_id: string
  name: string
  type: PropertyType
  options_json?: string
}

export interface BlockTagInstance {
  instance_id: string
  tag_id: string
  preset_id?: string | null
  created_at?: number
}

export interface BlockTagValue {
  block_id: string
  tag_id: string
  instance_id?: string
  property_id: string
  val_json: string
  val_num_min?: number
  val_num_max?: number
}

export interface TagRelation {
  id: string
  source_tag_id: string
  relation_name: string
  target_tag_id: string
  inverse_name?: string
  is_bidirectional: boolean
  notes?: string
}

export interface TagPreset {
  id: string
  tag_id: string
  name: string
  icon?: string
  color?: string
  preset_values: Record<string, any>
  created_at: number
  updated_at: number
  deleted_at?: number | null
}

export interface TagPresetValue {
  preset_id: string
  property_id: string
  val_json: string
}

export interface PropertyFilter {
  property_id: string
  tag_id?: string
  operator: 'eq' | 'contains' | 'range_overlap' | 'in'
  value: any
}

/* Runtime type guard functions */
export function isDocument(obj: any): obj is Document {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.id === 'string' &&
    typeof obj.title === 'string' &&
    typeof obj.created_at === 'number' &&
    typeof obj.updated_at === 'number'
}

export function isBlock(obj: any): obj is Block {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.id === 'string' &&
    typeof obj.document_id === 'string' &&
    typeof obj.content_json === 'string' &&
    typeof obj.content_text === 'string' &&
    typeof obj.sort_order === 'string' &&
    typeof obj.created_at === 'number' &&
    typeof obj.updated_at === 'number'
}

export function isTag(obj: any): obj is Tag {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    typeof obj.created_at === 'number' &&
    typeof obj.updated_at === 'number'
}

export function isTagPreset(obj: any): obj is TagPreset {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.id === 'string' &&
    typeof obj.tag_id === 'string' &&
    typeof obj.name === 'string' &&
    typeof obj.preset_values === 'object' && obj.preset_values !== null &&
    typeof obj.created_at === 'number' &&
    typeof obj.updated_at === 'number'
}

export function isTagPresetValue(obj: any): obj is TagPresetValue {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.preset_id === 'string' &&
    typeof obj.property_id === 'string' &&
    typeof obj.val_json === 'string'
}

export function isProperty(obj: any): obj is Property {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    ['text', 'number', 'range', 'select', 'multi_select', 'tag_ref'].includes(obj.type)
}

export function isTagProperty(obj: any): obj is TagProperty {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.id === 'string' &&
    typeof obj.tag_id === 'string' &&
    typeof obj.name === 'string' &&
    ['text', 'number', 'range', 'select', 'multi_select', 'tag_ref'].includes(obj.type)
}

export function isBlockTagValue(obj: any): obj is BlockTagValue {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.block_id === 'string' &&
    typeof obj.tag_id === 'string' &&
    typeof obj.property_id === 'string' &&
    typeof obj.val_json === 'string'
}

export function isTagRelation(obj: any): obj is TagRelation {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.id === 'string' &&
    typeof obj.source_tag_id === 'string' &&
    typeof obj.relation_name === 'string' &&
    typeof obj.target_tag_id === 'string' &&
    typeof obj.is_bidirectional === 'boolean'
}
