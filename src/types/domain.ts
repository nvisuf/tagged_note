/**
 * Canonical domain models for Tagged Note
 */

export const DEFAULT_STORAGE_ROOT_ID = 'root_local_managed'

export type EntityType = 'folder' | 'document' | 'block' | 'asset' | 'tag' | 'preset'

export type StorageRootType = 'local_managed' | 'local' | 'removable' | 'nas'

export interface StorageRoot {
  id: string
  name: string
  root_type: StorageRootType
  volume_marker: string
  last_mount_path?: string | null
  is_online: number
  last_seen_at: number
}

export interface Folder {
  id: string
  parent_id?: string | null
  root_id?: string | null
  relative_path?: string | null
  fs_file_id?: string | null
  name: string
  icon?: string | null
  color?: string | null
  sort_order: string
  created_at: number
  updated_at: number
  deleted_at?: number | null
}

export type AssetKind = 'image' | 'video' | 'audio' | 'document' | 'model_3d' | 'other'
export type AssetPreviewStatus = 'pending' | 'ready' | 'failed'
export type BlockAssetRole = 'inline' | 'embed' | 'attachment'

export interface Asset {
  id: string
  root_id: string
  folder_id?: string | null
  relative_path: string
  fs_file_id?: string | null
  quick_hash?: string | null
  sha256?: string | null
  original_name: string
  ext: string
  mime_type: string
  asset_kind: AssetKind
  size_bytes: number
  thumb_path?: string | null
  preview_status: AssetPreviewStatus
  rating: number
  annotation: string
  source_url?: string | null
  meta_json: string
  created_at: number
  updated_at: number
  missing_at?: number | null
  deleted_at?: number | null
}

export interface BlockAsset {
  block_id: string
  asset_id: string
  role: BlockAssetRole
  created_at: number
}

export type DocumentSortMode = 'manual' | 'date_asc' | 'date_desc'
export type DocumentKind = 'note' | 'inbox' | 'canvas'

export interface SyncGroupReference {
  blockId: string
  documentId: string
  documentTitle: string
}

export interface Document {
  id: string
  title: string
  folder_id?: string | null
  kind?: DocumentKind
  sort_order?: string
  sort_mode?: DocumentSortMode
  manual_order_json?: string | null
  created_at: number
  updated_at: number
  deleted_at?: number | null
}

export type BlockType = 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'heading4' | 'checklist' | 'details' | 'image'

export interface Block {
  id: string
  document_id: string
  parent_block_id: string | null
  sync_group_id?: string | null
  type: BlockType | string
  content_json: string
  content_text: string
  sort_order: string
  effective_at?: number
  effective_at_has_time?: number
  created_at: number
  updated_at: number
  deleted_at?: number | null
}

export interface TrashedBlockGroup {
  rootBlock: Block
  descendantCount: number
  documentTitle: string | null
  documentDeletedAt: number | null
  tagIds: string[]
}

export type RestoreBlockResult =
  | {
      status: 'restored'
      restoredIds: string[]
      documentId: string
      documentTitle: string | null
      fallbackToEnd: boolean
    }
  | {
      status: 'parent_doc_trashed'
      documentId: string
      documentTitle: string | null
    }
  | {
      status: 'parent_doc_missing'
    }
  | {
      status: 'not_found'
    }

export type SnapshotTrigger = 'auto' | 'major_change' | 'manual' | 'before_restore'

export interface SnapshotStats {
  added: number
  deleted: number
  modified: number
  unchanged: number
  blockCount: number
}

export interface SnapshotEntityTagRow {
  entity_type: EntityType
  entity_id: string
  tag_id: string
  instance_id: string
  preset_id: string | null
  created_at: number
}

export interface SnapshotEntityTagValueRow {
  entity_type: EntityType
  entity_id: string
  tag_id: string
  instance_id: string
  property_id: string
  val_json: string
  val_num_min: number | null
  val_num_max: number | null
}

export interface DocumentSnapshotPayload {
  version: 1
  documentId: string
  title: string
  blocks: Block[]
  entityTags: SnapshotEntityTagRow[]
  entityTagValues: SnapshotEntityTagValueRow[]
  blockAssets: BlockAsset[]
}

export interface DocumentSnapshotMeta {
  id: string
  document_id: string
  created_at: number
  trigger: SnapshotTrigger
  label: string | null
  summary: string
  stats: SnapshotStats
  content_hash: string
}

export interface DocumentSnapshotRecord extends DocumentSnapshotMeta {
  payload: DocumentSnapshotPayload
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
  description?: string
  avatar_asset_id?: string | null
  banner_asset_id?: string | null
  badge_style_json?: string | null
  instance_ui_json?: string | null
}

export type PropertyType =
  | 'text'
  | 'number'
  | 'range'
  | 'select'
  | 'multi_select'
  | 'tag_ref'
  | 'date'
  | 'date_range'
  | 'checkbox'

export type TagPropertyVisibility = 'always' | 'popover_only' | 'hidden'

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
  inheritable?: number
  visibility?: TagPropertyVisibility
}

export interface EntityTagInstance {
  entity_type?: EntityType
  entity_id?: string
  instance_id: string
  tag_id: string
  preset_id?: string | null
  is_primary?: number
  created_at?: number
}

export interface EntityTagValue {
  entity_type: EntityType
  entity_id: string
  tag_id: string
  instance_id?: string
  property_id: string
  val_json: string
  val_num_min?: number
  val_num_max?: number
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
  aliases?: string[]
  description?: string
  avatar_asset_id?: string | null
  banner_asset_id?: string | null
  badge_style_json?: string | null
  preset_values: Record<string, any>
  created_at: number
  updated_at: number
  deleted_at?: number | null
}

export type DailyActivityEntityType = 'document' | 'block' | 'asset' | 'tag'
export type DailyActivityAction = 'created' | 'edited'

export interface DailyActivityRecord {
  day_key: string
  entity_type: DailyActivityEntityType
  entity_id: string
  action: DailyActivityAction
  last_at: number
}

export interface TagUsageStats {
  id: string
  name: string
  tag_created_at: number
  usage_count: number
  last_tagged_at: number | null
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
    ['text', 'number', 'range', 'select', 'multi_select', 'tag_ref', 'date', 'date_range', 'checkbox'].includes(obj.type)
}

export function isTagProperty(obj: any): obj is TagProperty {
  return typeof obj === 'object' && obj !== null &&
    typeof obj.id === 'string' &&
    typeof obj.tag_id === 'string' &&
    typeof obj.name === 'string' &&
    ['text', 'number', 'range', 'select', 'multi_select', 'tag_ref', 'date', 'date_range', 'checkbox'].includes(obj.type)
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
