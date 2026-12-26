import { runInTransaction, type DatabaseAdapter } from '../adapter'
import type {
  Tag,
  TagProperty,
  TagPropertyVisibility,
  TagUsageStats,
  Property,
  BlockTagInstance,
  BlockTagValue,
  EntityType,
  EntityTagInstance,
  EntityTagValue,
  TagRelation,
  TagPreset,
  PropertyType,
} from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'
import { parseBadgeStyleConfig, parseInstanceUiConfig } from '../../utils/tag-appearance'

/**
 * Computes `val_num_min` / `val_num_max` index bounds from a property's type and JSON value.
 * Contract:
 * - `date`:       `{"start": ms, "hasTime": bool}` -> `[start, start]`
 * - `date_range`: `{"start": ms, "end": ms, "hasTime": bool}` -> `[start, end]`
 * - `checkbox`:   `true` / `false` -> `[1, 1]` / `[0, 0]`
 * - `number`:     finite number -> `[v, v]`
 * - `range`:      `{"min": a, "max": b}` -> `[a ?? null, b ?? null]`
 */
export function encodePropertyValueBounds(
  type: PropertyType | string,
  valJson: string
): { val_num_min: number | null; val_num_max: number | null } {
  let parsed: any
  try {
    parsed = JSON.parse(valJson)
  } catch {
    return { val_num_min: null, val_num_max: null }
  }

  if (type === 'date') {
    const start = typeof parsed?.start === 'number' && Number.isFinite(parsed.start) ? parsed.start : null
    return { val_num_min: start, val_num_max: start }
  }
  if (type === 'date_range') {
    const start = typeof parsed?.start === 'number' && Number.isFinite(parsed.start) ? parsed.start : null
    const end =
      typeof parsed?.end === 'number' && Number.isFinite(parsed.end) ? parsed.end : start
    return { val_num_min: start, val_num_max: end }
  }
  if (type === 'checkbox') {
    const num = parsed ? 1 : 0
    return { val_num_min: num, val_num_max: num }
  }
  if (type === 'number') {
    const num = typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null
    return { val_num_min: num, val_num_max: num }
  }
  if (type === 'range') {
    const min = typeof parsed?.min === 'number' && Number.isFinite(parsed.min) ? parsed.min : null
    const max = typeof parsed?.max === 'number' && Number.isFinite(parsed.max) ? parsed.max : null
    return { val_num_min: min, val_num_max: max }
  }
  return { val_num_min: null, val_num_max: null }
}

function parseAliasesJson(raw: unknown): string[] | undefined {
  if (!raw || typeof raw !== 'string') return undefined
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export class TagRepository {
  private onSchemaChange?: () => void
  private schemaNotifySuppressDepth = 0
  private pendingSchemaNotify = false

  constructor(private db: DatabaseAdapter) {}

  setOnSchemaChange(cb?: () => void): void {
    this.onSchemaChange = cb
  }

  private notifySchemaChange(): void {
    if (this.schemaNotifySuppressDepth > 0) {
      this.pendingSchemaNotify = true
      return
    }
    this.onSchemaChange?.()
  }

  private runInSchemaTransaction<T>(fn: () => T): T {
    this.schemaNotifySuppressDepth++
    let committed = false
    try {
      const result = runInTransaction(this.db, fn)
      committed = true
      return result
    } finally {
      this.schemaNotifySuppressDepth--
      if (this.schemaNotifySuppressDepth === 0) {
        const shouldNotify = committed && this.pendingSchemaNotify
        this.pendingSchemaNotify = false
        if (shouldNotify) {
          this.onSchemaChange?.()
        }
      }
    }
  }

  private mapTagRow(row: any): Tag {
    return {
      id: row.id,
      name: row.name,
      icon: row.icon ?? undefined,
      color: row.color ?? undefined,
      created_at: row.created_at,
      updated_at: row.updated_at,
      deleted_at: row.deleted_at ?? null,
      aliases: parseAliasesJson(row.aliases),
      description: row.description ?? '',
      avatar_asset_id: row.avatar_asset_id ?? null,
      banner_asset_id: row.banner_asset_id ?? null,
      badge_style_json: row.badge_style_json ?? null,
      instance_ui_json: row.instance_ui_json ?? null,
    }
  }

  createTag(params: {
    id: string
    name: string
    icon?: string
    color?: string
    aliases?: string[]
    description?: string
    avatar_asset_id?: string | null
    banner_asset_id?: string | null
    badge_style_json?: string | null
    instance_ui_json?: string | null
  }): Tag {
    const now = Date.now()
    const tag: Tag = {
      id: params.id,
      name: params.name,
      icon: params.icon,
      color: params.color,
      created_at: now,
      updated_at: now,
      aliases: params.aliases,
      description: params.description ?? '',
      avatar_asset_id: params.avatar_asset_id ?? null,
      banner_asset_id: params.banner_asset_id ?? null,
      badge_style_json: params.badge_style_json ?? null,
      instance_ui_json: params.instance_ui_json ?? null,
    }

    this.db.execute(
      `INSERT INTO tags (id, name, icon, color, created_at, updated_at, aliases, description, avatar_asset_id, banner_asset_id, badge_style_json, instance_ui_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tag.id,
        tag.name,
        tag.icon ?? null,
        tag.color ?? null,
        tag.created_at,
        tag.updated_at,
        tag.aliases ? JSON.stringify(tag.aliases) : null,
        tag.description ?? '',
        tag.avatar_asset_id ?? null,
        tag.banner_asset_id ?? null,
        tag.badge_style_json ?? null,
        tag.instance_ui_json ?? null,
      ]
    )

    this.notifySchemaChange()
    return tag
  }

  getTag(id: string, includeTrashed = false): Tag | null {
    const sql = includeTrashed
      ? `SELECT id, name, icon, color, created_at, updated_at, deleted_at, aliases, description, avatar_asset_id, banner_asset_id, badge_style_json, instance_ui_json FROM tags WHERE id = ?`
      : `SELECT id, name, icon, color, created_at, updated_at, deleted_at, aliases, description, avatar_asset_id, banner_asset_id, badge_style_json, instance_ui_json FROM tags WHERE id = ? AND deleted_at IS NULL`
    const row = this.db.queryOne<any>(sql, [id])
    return row ? this.mapTagRow(row) : null
  }

  listTags(): Tag[] {
    const rows = this.db.query<any>(
      `SELECT id, name, icon, color, created_at, updated_at, deleted_at, aliases, description, avatar_asset_id, banner_asset_id, badge_style_json, instance_ui_json FROM tags WHERE deleted_at IS NULL ORDER BY name ASC`
    )
    return rows.map((r) => this.mapTagRow(r))
  }

  listTrashedTags(): Tag[] {
    const rows = this.db.query<any>(
      `SELECT id, name, icon, color, created_at, updated_at, deleted_at, aliases, description, avatar_asset_id, banner_asset_id, badge_style_json, instance_ui_json FROM tags WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    )
    return rows.map((r) => this.mapTagRow(r))
  }

  listTagUsageStats(): TagUsageStats[] {
    return this.db.query<TagUsageStats>(
      `SELECT
         t.id,
         t.name,
         t.created_at AS tag_created_at,
         COUNT(et.entity_id) AS usage_count,
         MAX(et.created_at) AS last_tagged_at
       FROM tags t
       LEFT JOIN entity_tags et ON et.tag_id = t.id
       LEFT JOIN blocks b       ON et.entity_type = 'block'    AND et.entity_id = b.id
       LEFT JOIN documents d    ON et.entity_type = 'document' AND et.entity_id = d.id
       LEFT JOIN assets a       ON et.entity_type = 'asset'    AND et.entity_id = a.id
       LEFT JOIN folders f      ON et.entity_type = 'folder'   AND et.entity_id = f.id
       LEFT JOIN tags target_t  ON et.entity_type = 'tag'      AND et.entity_id = target_t.id
       LEFT JOIN tag_presets tp ON et.entity_type = 'preset'   AND et.entity_id = tp.id
       WHERE t.deleted_at IS NULL
         AND (
           et.entity_id IS NULL
           OR (et.entity_type = 'block'    AND b.id IS NOT NULL        AND b.deleted_at IS NULL)
           OR (et.entity_type = 'document' AND d.id IS NOT NULL        AND d.deleted_at IS NULL)
           OR (et.entity_type = 'asset'    AND a.id IS NOT NULL        AND a.deleted_at IS NULL)
           OR (et.entity_type = 'folder'   AND f.id IS NOT NULL        AND f.deleted_at IS NULL)
           OR (et.entity_type = 'tag'      AND target_t.id IS NOT NULL AND target_t.deleted_at IS NULL)
           OR (et.entity_type = 'preset'   AND tp.id IS NOT NULL       AND tp.deleted_at IS NULL)
         )
       GROUP BY t.id
       ORDER BY t.name ASC`
    )
  }

  listPresetUsageStats(): TagUsageStats[] {
    return this.db.query<TagUsageStats>(
      `SELECT
         tp.id,
         tp.name,
         tp.created_at AS tag_created_at,
         COUNT(et.entity_id) AS usage_count,
         MAX(et.created_at) AS last_tagged_at
       FROM tag_presets tp
       JOIN tags host_t ON tp.tag_id = host_t.id
       LEFT JOIN entity_tags et ON et.preset_id = tp.id
       LEFT JOIN blocks b       ON et.entity_type = 'block'    AND et.entity_id = b.id
       LEFT JOIN documents d    ON et.entity_type = 'document' AND et.entity_id = d.id
       LEFT JOIN assets a       ON et.entity_type = 'asset'    AND et.entity_id = a.id
       LEFT JOIN folders f      ON et.entity_type = 'folder'   AND et.entity_id = f.id
       LEFT JOIN tags target_t  ON et.entity_type = 'tag'      AND et.entity_id = target_t.id
       LEFT JOIN tag_presets target_p ON et.entity_type = 'preset' AND et.entity_id = target_p.id
       WHERE host_t.deleted_at IS NULL
         AND tp.deleted_at IS NULL
         AND (
           et.entity_id IS NULL
           OR (et.entity_type = 'block'    AND b.id IS NOT NULL        AND b.deleted_at IS NULL)
           OR (et.entity_type = 'document' AND d.id IS NOT NULL        AND d.deleted_at IS NULL)
           OR (et.entity_type = 'asset'    AND a.id IS NOT NULL        AND a.deleted_at IS NULL)
           OR (et.entity_type = 'folder'   AND f.id IS NOT NULL        AND f.deleted_at IS NULL)
           OR (et.entity_type = 'tag'      AND target_t.id IS NOT NULL AND target_t.deleted_at IS NULL)
           OR (et.entity_type = 'preset'   AND target_p.id IS NOT NULL AND target_p.deleted_at IS NULL)
         )
       GROUP BY tp.id
       ORDER BY tp.name ASC`
    )
  }

  private touchEntityUpdatedAt(entityType: EntityType, entityId: string): void {
    const now = Date.now()
    if (entityType === 'tag') {
      this.db.execute(`UPDATE tags SET updated_at = ? WHERE id = ?`, [now, entityId])
    } else if (entityType === 'preset') {
      this.db.execute(`UPDATE tag_presets SET updated_at = ? WHERE id = ?`, [now, entityId])
    }
  }

  trashTag(id: string): void {
    this.db.execute(`UPDATE tags SET deleted_at = ? WHERE id = ?`, [Date.now(), id])
    this.notifySchemaChange()
  }

  restoreTag(id: string): void {
    this.db.execute(`UPDATE tags SET deleted_at = NULL WHERE id = ?`, [id])
    this.notifySchemaChange()
  }

  updateTag(
    id: string,
    updates: {
      name?: string
      icon?: string | null
      color?: string | null
      aliases?: string[]
      description?: string
      avatar_asset_id?: string | null
      banner_asset_id?: string | null
      badge_style_json?: string | null
      instance_ui_json?: string | null
    }
  ): Tag | null {
    const existing = this.getTag(id)
    if (!existing) return null

    const now = Date.now()
    const newName = updates.name ?? existing.name
    const rawIcon = updates.icon !== undefined ? updates.icon : existing.icon
    const newIcon = rawIcon && rawIcon.trim() ? rawIcon.trim() : undefined
    const rawColor = updates.color !== undefined ? updates.color : existing.color
    const newColor = rawColor && rawColor.trim() ? rawColor.trim() : undefined
    const newAliases = updates.aliases !== undefined ? updates.aliases : existing.aliases
    const newDescription = updates.description !== undefined ? updates.description : (existing.description ?? '')
    const newAvatar = updates.avatar_asset_id !== undefined ? updates.avatar_asset_id : (existing.avatar_asset_id ?? null)
    const newBanner = updates.banner_asset_id !== undefined ? updates.banner_asset_id : (existing.banner_asset_id ?? null)
    const newBadgeStyle = updates.badge_style_json !== undefined ? updates.badge_style_json : (existing.badge_style_json ?? null)
    const newInstanceUi = updates.instance_ui_json !== undefined ? updates.instance_ui_json : (existing.instance_ui_json ?? null)

    this.db.execute(
      `UPDATE tags
       SET name = ?, icon = ?, color = ?, aliases = ?, description = ?, avatar_asset_id = ?, banner_asset_id = ?, badge_style_json = ?, instance_ui_json = ?, updated_at = ?
       WHERE id = ?`,
      [
        newName,
        newIcon ?? null,
        newColor ?? null,
        newAliases ? JSON.stringify(newAliases) : null,
        newDescription,
        newAvatar,
        newBanner,
        newBadgeStyle,
        newInstanceUi,
        now,
        id,
      ]
    )

    this.notifySchemaChange()
    return {
      ...existing,
      name: newName,
      icon: newIcon,
      color: newColor,
      aliases: newAliases,
      description: newDescription,
      avatar_asset_id: newAvatar,
      banner_asset_id: newBanner,
      badge_style_json: newBadgeStyle,
      instance_ui_json: newInstanceUi,
      updated_at: now,
    }
  }

  deleteTag(id: string): void {
    this.runInSchemaTransaction(() => {
      // 1. Delete associated entity values and bindings
      this.db.execute(`DELETE FROM entity_tag_values WHERE tag_id = ?`, [id])
      this.db.execute(`DELETE FROM entity_tags WHERE tag_id = ?`, [id])
      // 2. Delete relations involving this tag
      this.db.execute(`DELETE FROM tag_relations WHERE source_tag_id = ? OR target_tag_id = ?`, [id, id])
      // 3. Delete presets and preset values
      this.db.execute(`DELETE FROM tag_preset_values WHERE preset_id IN (SELECT id FROM tag_presets WHERE tag_id = ?)`, [id])
      this.db.execute(`DELETE FROM tag_presets WHERE tag_id = ?`, [id])
      // 4. Delete properties that exclusively belonged to this tag
      this.db.execute(
        `DELETE FROM properties
         WHERE id IN (
           SELECT tp.property_id FROM tag_properties tp
           WHERE tp.tag_id = ?
           AND tp.property_id NOT IN (SELECT tp2.property_id FROM tag_properties tp2 WHERE tp2.tag_id != ?)
         )`,
        [id, id]
      )
      this.db.execute(`DELETE FROM tag_properties WHERE tag_id = ?`, [id])
      // 5. Delete tag itself
      this.db.execute(`DELETE FROM tags WHERE id = ?`, [id])
      this.notifySchemaChange()
    })
  }

  clearTrashTags(): void {
    this.runInSchemaTransaction(() => {
      const trashed = this.listTrashedTags()
      for (const t of trashed) {
        this.deleteTag(t.id)
      }
    })
  }

  // Properties Library & Tag Properties (Reusable Many-to-Many)
  listAllProperties(includeDeleted = false): Property[] {
    return this.db.query<Property>(
      includeDeleted
        ? `SELECT id, name, type, options_json, created_at, deleted_at FROM properties ORDER BY name ASC`
        : `SELECT id, name, type, options_json, created_at, deleted_at FROM properties WHERE deleted_at IS NULL ORDER BY name ASC`
    )
  }

  listTrashedProperties(): Property[] {
    return this.db.query<Property>(
      `SELECT id, name, type, options_json, created_at, deleted_at FROM properties WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    )
  }

  getProperty(id: string, includeDeleted = false): Property | null {
    return this.db.queryOne<Property>(
      includeDeleted
        ? `SELECT id, name, type, options_json, created_at, deleted_at FROM properties WHERE id = ?`
        : `SELECT id, name, type, options_json, created_at, deleted_at FROM properties WHERE id = ? AND deleted_at IS NULL`,
      [id]
    )
  }

  trashProperty(id: string): void {
    this.db.execute(`UPDATE properties SET deleted_at = ? WHERE id = ?`, [Date.now(), id])
    this.notifySchemaChange()
  }

  restoreProperty(id: string): void {
    this.db.execute(`UPDATE properties SET deleted_at = NULL WHERE id = ?`, [id])
    this.notifySchemaChange()
  }

  clearTrashProperties(): void {
    const trashed = this.listTrashedProperties()
    for (const p of trashed) {
      this.deleteTagProperty(p.id)
    }
  }

  createProperty(params: { id?: string; name: string; type: PropertyType; options_json?: string }): Property {
    const id = params.id || `prop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const now = Date.now()
    this.db.execute(
      `INSERT INTO properties (id, name, type, options_json, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         type = excluded.type,
         options_json = excluded.options_json`,
      [id, params.name, params.type, params.options_json ?? null, now]
    )
    this.notifySchemaChange()
    return {
      id,
      name: params.name,
      type: params.type,
      options_json: params.options_json,
      created_at: now,
    }
  }

  attachPropertyToTag(
    tagId: string,
    propertyId: string,
    sortOrder: number = 0,
    options?: { inheritable?: number; visibility?: TagPropertyVisibility }
  ): void {
    const inheritable = options?.inheritable ?? 1
    const visibility = options?.visibility ?? 'always'
    this.db.execute(
      `INSERT OR IGNORE INTO tag_properties (tag_id, property_id, sort_order, inheritable, visibility)
       VALUES (?, ?, ?, ?, ?)`,
      [tagId, propertyId, sortOrder, inheritable, visibility]
    )
    this.touchEntityUpdatedAt('tag', tagId)
    this.notifySchemaChange()
  }

  updateTagPropertyBinding(
    tagId: string,
    propertyId: string,
    updates: { inheritable?: number; visibility?: TagPropertyVisibility; sort_order?: number }
  ): void {
    const sets: string[] = []
    const args: any[] = []
    if (updates.inheritable !== undefined) {
      sets.push('inheritable = ?')
      args.push(updates.inheritable)
    }
    if (updates.visibility !== undefined) {
      sets.push('visibility = ?')
      args.push(updates.visibility)
    }
    if (updates.sort_order !== undefined) {
      sets.push('sort_order = ?')
      args.push(updates.sort_order)
    }
    if (sets.length === 0) return
    args.push(tagId, propertyId)
    this.db.execute(
      `UPDATE tag_properties SET ${sets.join(', ')} WHERE tag_id = ? AND property_id = ?`,
      args
    )
    this.touchEntityUpdatedAt('tag', tagId)
    this.notifySchemaChange()
  }

  detachPropertyFromTag(tagId: string, propertyId: string): void {
    this.db.execute(`DELETE FROM tag_properties WHERE tag_id = ? AND property_id = ?`, [tagId, propertyId])
    this.db.execute(`DELETE FROM entity_tag_values WHERE tag_id = ? AND property_id = ?`, [tagId, propertyId])
    this.db.execute(
      `DELETE FROM tag_preset_values WHERE property_id = ? AND preset_id IN (SELECT id FROM tag_presets WHERE tag_id = ?)`,
      [propertyId, tagId]
    )
    this.touchEntityUpdatedAt('tag', tagId)
    this.notifySchemaChange()
  }

  addTagProperty(params: { id?: string; tag_id: string; name: string; type: PropertyType; options_json?: string }): TagProperty {
    let propId = params.id
    if (!propId) {
      const existing = this.db.queryOne<Property>(
        `SELECT id, name, type, options_json FROM properties WHERE name = ?`,
        [params.name]
      )
      if (existing) {
        propId = existing.id
      } else {
        propId = `prop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
      }
    }

    const now = Date.now()
    this.db.execute(
      `INSERT INTO properties (id, name, type, options_json, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         type = excluded.type,
         options_json = excluded.options_json`,
      [propId, params.name, params.type, params.options_json ?? null, now]
    )

    this.attachPropertyToTag(params.tag_id, propId)

    return {
      id: propId,
      tag_id: params.tag_id,
      name: params.name,
      type: params.type,
      options_json: params.options_json,
    }
  }

  getTagProperties(tagId: string): TagProperty[] {
    return this.db.query<TagProperty>(
      `SELECT p.id, tp.tag_id, p.name, p.type, p.options_json, tp.inheritable, tp.visibility
       FROM properties p
       JOIN tag_properties tp ON p.id = tp.property_id
       WHERE tp.tag_id = ? AND p.deleted_at IS NULL
       ORDER BY tp.sort_order ASC, p.name ASC`,
      [tagId]
    )
  }

  updateTagProperty(id: string, updates: Partial<Pick<TagProperty, 'name' | 'type' | 'options_json'>>): TagProperty | null {
    const existing = this.getProperty(id)
    if (!existing) return null

    const newName = updates.name ?? existing.name
    const newType = updates.type ?? existing.type
    const newOptions = updates.options_json !== undefined ? updates.options_json : existing.options_json

    this.db.execute(
      `UPDATE properties SET name = ?, type = ?, options_json = ? WHERE id = ?`,
      [newName, newType, newOptions ?? null, id]
    )

    // If options were updated on a select/multi_select property, prune orphaned values
    if (newOptions && (newType === 'select' || newType === 'multi_select')) {
      const cfg = parseOptionsConfig(newOptions)
      if (cfg.options.length > 0) {
        const validValues = new Set(cfg.options.map((o) => o.value))
        const rows = this.db.query<{
          entity_type: EntityType
          entity_id: string
          tag_id: string
          instance_id: string
          property_id: string
          val_json: string
        }>(
          `SELECT entity_type, entity_id, tag_id, instance_id, property_id, val_json FROM entity_tag_values WHERE property_id = ?`,
          [id]
        )
        for (const row of rows) {
          try {
            const parsed = JSON.parse(row.val_json)
            const actual = typeof parsed === 'object' && parsed !== null && 'value' in parsed ? parsed.value : parsed
            if (Array.isArray(actual)) {
              const filtered = actual.filter((v) => validValues.has(v))
              if (filtered.length !== actual.length) {
                if (filtered.length === 0) {
                  this.deleteEntityTagValue(row.entity_type, row.entity_id, row.tag_id, row.property_id, row.instance_id ?? '')
                } else {
                  this.setEntityTagValue({
                    entity_type: row.entity_type,
                    entity_id: row.entity_id,
                    tag_id: row.tag_id,
                    instance_id: row.instance_id ?? '',
                    property_id: row.property_id,
                    val_json: JSON.stringify(filtered),
                  })
                }
              }
            } else if (!validValues.has(actual)) {
              this.deleteEntityTagValue(row.entity_type, row.entity_id, row.tag_id, row.property_id, row.instance_id ?? '')
            }
          } catch {}
        }

        const presetRows = this.db.query<{ preset_id: string; property_id: string; val_json: string }>(
          `SELECT preset_id, property_id, val_json FROM tag_preset_values WHERE property_id = ?`,
          [id]
        )
        for (const prow of presetRows) {
          try {
            const parsed = JSON.parse(prow.val_json)
            const actual = typeof parsed === 'object' && parsed !== null && 'value' in parsed ? parsed.value : parsed
            if (!validValues.has(actual)) {
              this.db.execute(`DELETE FROM tag_preset_values WHERE preset_id = ? AND property_id = ?`, [
                prow.preset_id,
                prow.property_id,
              ])
            }
          } catch {}
        }
      }
    }

    this.notifySchemaChange()
    return { id, tag_id: '', name: newName, type: newType, options_json: newOptions }
  }

  deleteTagProperty(id: string): void {
    this.db.execute(`DELETE FROM entity_tag_values WHERE property_id = ?`, [id])
    this.db.execute(`DELETE FROM tag_properties WHERE property_id = ?`, [id])
    this.db.execute(`DELETE FROM tag_preset_values WHERE property_id = ?`, [id])
    this.db.execute(`DELETE FROM properties WHERE id = ?`, [id])
    this.notifySchemaChange()
  }

  // --- Polymorphic Entity Tag Associations ---

  setEntityTags(entityType: EntityType, entityId: string, tagIds: string[]): void {
    this.setEntityTagInstances(
      entityType,
      entityId,
      tagIds.map((tagId) => ({ instance_id: '', tag_id: tagId }))
    )
  }

  setEntityTagInstances(entityType: EntityType, entityId: string, instances: EntityTagInstance[]): void {
    this.db.execute(`DELETE FROM entity_tags WHERE entity_type = ? AND entity_id = ?`, [entityType, entityId])
    const now = Date.now()
    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i]
      this.db.execute(
        `INSERT OR IGNORE INTO entity_tags (entity_type, entity_id, tag_id, instance_id, preset_id, is_primary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          entityType,
          entityId,
          inst.tag_id,
          inst.instance_id ?? '',
          inst.preset_id ?? null,
          inst.is_primary ?? 0,
          inst.created_at ?? now + i,
        ]
      )
    }

    const existingVals = this.db.query<{ tag_id: string; instance_id: string }>(
      `SELECT DISTINCT tag_id, instance_id FROM entity_tag_values WHERE entity_type = ? AND entity_id = ?`,
      [entityType, entityId]
    )
    const activeKeys = new Set(instances.map((inst) => `${inst.tag_id}::${inst.instance_id ?? ''}`))
    for (const row of existingVals) {
      if (!activeKeys.has(`${row.tag_id}::${row.instance_id ?? ''}`)) {
        this.db.execute(
          `DELETE FROM entity_tag_values WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
          [entityType, entityId, row.tag_id, row.instance_id ?? '']
        )
      }
    }
    this.touchEntityUpdatedAt(entityType, entityId)
  }

  setPrimaryEntityTag(entityType: EntityType, entityId: string, tagId: string, instanceId = ''): void {
    this.db.execute(
      `UPDATE entity_tags SET is_primary = 0 WHERE entity_type = ? AND entity_id = ? AND is_primary = 1`,
      [entityType, entityId]
    )
    this.db.execute(
      `UPDATE entity_tags SET is_primary = 1 WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
      [entityType, entityId, tagId, instanceId]
    )
    this.touchEntityUpdatedAt(entityType, entityId)
  }

  updateEntityTagInstancePreset(
    entityType: EntityType,
    entityId: string,
    tagId: string,
    instanceId: string,
    presetId: string | null
  ): void {
    this.db.execute(
      `UPDATE entity_tags SET preset_id = ? WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
      [presetId, entityType, entityId, tagId, instanceId]
    )
  }

  getEntityTagInstances(entityType: EntityType, entityId: string): EntityTagInstance[] {
    return this.db.query<EntityTagInstance>(
      `SELECT et.entity_type, et.entity_id, et.instance_id, et.tag_id, et.preset_id, et.is_primary, et.created_at
       FROM entity_tags et
       JOIN tags t ON et.tag_id = t.id
       WHERE et.entity_type = ? AND et.entity_id = ? AND t.deleted_at IS NULL
       ORDER BY et.created_at ASC, et.rowid ASC`,
      [entityType, entityId]
    )
  }

  getEntityTags(entityType: EntityType, entityId: string): string[] {
    const rows = this.db.query<{ tag_id: string }>(
      `SELECT DISTINCT et.tag_id
       FROM entity_tags et
       JOIN tags t ON et.tag_id = t.id
       WHERE et.entity_type = ? AND et.entity_id = ? AND t.deleted_at IS NULL`,
      [entityType, entityId]
    )
    return rows.map((r) => r.tag_id)
  }

  // --- Polymorphic Entity Tag Property Values ---

  setEntityTagValue(val: EntityTagValue): void {
    const instanceId = val.instance_id ?? ''
    let valNumMin: number | null = val.val_num_min ?? null
    let valNumMax: number | null = val.val_num_max ?? null
    if (val.val_num_min === undefined && val.val_num_max === undefined) {
      const propRow = this.db.queryOne<{ type: PropertyType }>(
        `SELECT type FROM properties WHERE id = ?`,
        [val.property_id]
      )
      if (propRow) {
        const bounds = encodePropertyValueBounds(propRow.type, val.val_json)
        valNumMin = bounds.val_num_min
        valNumMax = bounds.val_num_max
      }
    }
    this.db.execute(
      `INSERT INTO entity_tag_values (entity_type, entity_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(entity_type, entity_id, tag_id, instance_id, property_id) DO UPDATE SET
         val_json = excluded.val_json,
         val_num_min = excluded.val_num_min,
         val_num_max = excluded.val_num_max`,
      [
        val.entity_type,
        val.entity_id,
        val.tag_id,
        instanceId,
        val.property_id,
        val.val_json,
        valNumMin,
        valNumMax,
      ]
    )
    this.touchEntityUpdatedAt(val.entity_type, val.entity_id)
  }

  deleteEntityTagValue(
    entityType: EntityType,
    entityId: string,
    tagId: string,
    propertyId: string,
    instanceId: string = ''
  ): void {
    this.db.execute(
      `DELETE FROM entity_tag_values
       WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ? AND property_id = ?`,
      [entityType, entityId, tagId, instanceId, propertyId]
    )
    this.touchEntityUpdatedAt(entityType, entityId)
  }

  deleteEntityTagInstanceValues(
    entityType: EntityType,
    entityId: string,
    tagId: string,
    instanceId: string = ''
  ): void {
    this.db.execute(
      `DELETE FROM entity_tag_values
       WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
      [entityType, entityId, tagId, instanceId]
    )
  }

  /**
   * Note: intentionally joins tags & properties (filtering deleted_at IS NULL) without requiring
   * an exact row in tag_properties, so inherited-schema property values on child tags are preserved.
   */
  getEntityTagValues(
    entityType: EntityType,
    entityId: string,
    tagId?: string,
    instanceId?: string
  ): EntityTagValue[] {
    if (tagId && instanceId !== undefined) {
      return this.db.query<EntityTagValue>(
        `SELECT etv.entity_type, etv.entity_id, etv.tag_id, etv.instance_id, etv.property_id, etv.val_json, etv.val_num_min, etv.val_num_max
         FROM entity_tag_values etv
         JOIN tags t ON etv.tag_id = t.id
         JOIN properties p ON etv.property_id = p.id
         WHERE etv.entity_type = ? AND etv.entity_id = ? AND etv.tag_id = ? AND etv.instance_id = ?
           AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
        [entityType, entityId, tagId, instanceId]
      )
    }
    if (tagId) {
      return this.db.query<EntityTagValue>(
        `SELECT etv.entity_type, etv.entity_id, etv.tag_id, etv.instance_id, etv.property_id, etv.val_json, etv.val_num_min, etv.val_num_max
         FROM entity_tag_values etv
         JOIN tags t ON etv.tag_id = t.id
         JOIN properties p ON etv.property_id = p.id
         WHERE etv.entity_type = ? AND etv.entity_id = ? AND etv.tag_id = ?
           AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
        [entityType, entityId, tagId]
      )
    }
    return this.db.query<EntityTagValue>(
      `SELECT etv.entity_type, etv.entity_id, etv.tag_id, etv.instance_id, etv.property_id, etv.val_json, etv.val_num_min, etv.val_num_max
       FROM entity_tag_values etv
       JOIN tags t ON etv.tag_id = t.id
       JOIN properties p ON etv.property_id = p.id
       WHERE etv.entity_type = ? AND etv.entity_id = ?
         AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
      [entityType, entityId]
    )
  }

  getBatchEntityTagsAndValues(
    entities: Array<{ entityType: EntityType; entityId: string }>
  ): {
    tagsByKey: Record<string, EntityTagInstance[]>
    valuesByKey: Record<string, EntityTagValue[]>
  } {
    const tagsByKey: Record<string, EntityTagInstance[]> = {}
    const valuesByKey: Record<string, EntityTagValue[]> = {}
    if (entities.length === 0) {
      return { tagsByKey, valuesByKey }
    }

    const idsByType = new Map<EntityType, string[]>()
    for (const ent of entities) {
      const key = `${ent.entityType}:${ent.entityId}`
      if (!(key in tagsByKey)) tagsByKey[key] = []
      if (!(key in valuesByKey)) valuesByKey[key] = []

      const list = idsByType.get(ent.entityType) || []
      if (!list.includes(ent.entityId)) {
        list.push(ent.entityId)
      }
      idsByType.set(ent.entityType, list)
    }

    for (const [entityType, ids] of idsByType.entries()) {
      if (ids.length === 0) continue
      const placeholders = ids.map(() => '?').join(',')

      const tagRows = this.db.query<EntityTagInstance>(
        `SELECT et.entity_type, et.entity_id, et.instance_id, et.tag_id, et.preset_id, et.is_primary, et.created_at
         FROM entity_tags et
         JOIN tags t ON et.tag_id = t.id
         WHERE et.entity_type = ? AND et.entity_id IN (${placeholders}) AND t.deleted_at IS NULL
         ORDER BY et.created_at ASC, et.rowid ASC`,
        [entityType, ...ids]
      )
      for (const row of tagRows) {
        const key = `${entityType}:${row.entity_id}`
        if (!tagsByKey[key]) tagsByKey[key] = []
        tagsByKey[key].push(row)
      }

      const valRows = this.db.query<EntityTagValue>(
        `SELECT etv.entity_type, etv.entity_id, etv.tag_id, etv.instance_id, etv.property_id, etv.val_json, etv.val_num_min, etv.val_num_max
         FROM entity_tag_values etv
         JOIN tags t ON etv.tag_id = t.id
         JOIN properties p ON etv.property_id = p.id
         WHERE etv.entity_type = ? AND etv.entity_id IN (${placeholders})
           AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
        [entityType, ...ids]
      )
      for (const row of valRows) {
        const key = `${entityType}:${row.entity_id}`
        if (!valuesByKey[key]) valuesByKey[key] = []
        valuesByKey[key].push(row)
      }
    }

    return { tagsByKey, valuesByKey }
  }

  // --- Top-down Batch Override Helpers (Document / Folder -> Descendants) ---

  private collectDescendantEntityTargets(
    sourceType: 'document' | 'folder',
    sourceId: string
  ): Map<EntityType, string[]> {
    const targets = new Map<EntityType, string[]>()

    if (sourceType === 'document') {
      const blocks = this.db.query<{ id: string }>(
        `SELECT id FROM blocks WHERE document_id = ? AND deleted_at IS NULL`,
        [sourceId]
      )
      if (blocks.length > 0) {
        targets.set('block', blocks.map((b) => b.id))
      }
      return targets
    }

    // sourceType === 'folder'
    const visitedFolders = new Set<string>([sourceId])
    const descendantFolderIds: string[] = []
    const queue = [sourceId]

    while (queue.length > 0) {
      const current = queue.shift()!
      const children = this.db.query<{ id: string }>(
        `SELECT id FROM folders WHERE parent_id = ? AND deleted_at IS NULL`,
        [current]
      )
      for (const child of children) {
        if (!visitedFolders.has(child.id)) {
          visitedFolders.add(child.id)
          descendantFolderIds.push(child.id)
          queue.push(child.id)
        }
      }
    }

    if (descendantFolderIds.length > 0) {
      targets.set('folder', descendantFolderIds)
    }

    const allFolderIds = [sourceId, ...descendantFolderIds]
    const folderPlaceholders = allFolderIds.map(() => '?').join(',')

    const docs = this.db.query<{ id: string }>(
      `SELECT id FROM documents WHERE folder_id IN (${folderPlaceholders}) AND deleted_at IS NULL`,
      allFolderIds
    )
    const docIds = docs.map((d) => d.id)
    if (docIds.length > 0) {
      targets.set('document', docIds)
      const docPlaceholders = docIds.map(() => '?').join(',')
      const blocks = this.db.query<{ id: string }>(
        `SELECT id FROM blocks WHERE document_id IN (${docPlaceholders}) AND deleted_at IS NULL`,
        docIds
      )
      if (blocks.length > 0) {
        targets.set('block', blocks.map((b) => b.id))
      }
    }

    const assets = this.db.query<{ id: string }>(
      `SELECT id FROM assets WHERE folder_id IN (${folderPlaceholders}) AND deleted_at IS NULL`,
      allFolderIds
    )
    if (assets.length > 0) {
      targets.set('asset', assets.map((a) => a.id))
    }

    return targets
  }

  countDescendantPropertyOverrides(
    sourceType: 'document' | 'folder',
    sourceId: string,
    tagId: string,
    propertyId: string
  ): number {
    const targets = this.collectDescendantEntityTargets(sourceType, sourceId)
    let total = 0

    for (const [entityType, ids] of targets.entries()) {
      if (ids.length === 0) continue
      const placeholders = ids.map(() => '?').join(',')
      const row = this.db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) as cnt
         FROM entity_tag_values
         WHERE entity_type = ? AND entity_id IN (${placeholders})
           AND tag_id = ? AND instance_id = '' AND property_id = ?`,
        [entityType, ...ids, tagId, propertyId]
      )
      total += row?.cnt ?? 0
    }

    return total
  }

  clearDescendantPropertyOverrides(
    sourceType: 'document' | 'folder',
    sourceId: string,
    tagId: string,
    propertyId: string
  ): number {
    const targets = this.collectDescendantEntityTargets(sourceType, sourceId)
    let totalCleared = 0

    for (const [entityType, ids] of targets.entries()) {
      if (ids.length === 0) continue
      const placeholders = ids.map(() => '?').join(',')
      const countRow = this.db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) as cnt
         FROM entity_tag_values
         WHERE entity_type = ? AND entity_id IN (${placeholders})
           AND tag_id = ? AND instance_id = '' AND property_id = ?`,
        [entityType, ...ids, tagId, propertyId]
      )
      const cnt = countRow?.cnt ?? 0
      if (cnt > 0) {
        this.db.execute(
          `DELETE FROM entity_tag_values
           WHERE entity_type = ? AND entity_id IN (${placeholders})
             AND tag_id = ? AND instance_id = '' AND property_id = ?`,
          [entityType, ...ids, tagId, propertyId]
        )
        totalCleared += cnt
      }
    }

    return totalCleared
  }

  // --- Backward-Compatible Block Tag Associations ---

  setBlockTags(blockId: string, tagIds: string[]): void {
    this.setEntityTags('block', blockId, tagIds)
  }

  setBlockTagInstances(blockId: string, instances: BlockTagInstance[]): void {
    this.setEntityTagInstances('block', blockId, instances)
  }

  updateBlockTagInstancePreset(
    blockId: string,
    tagId: string,
    instanceId: string,
    presetId: string | null
  ): void {
    this.updateEntityTagInstancePreset('block', blockId, tagId, instanceId, presetId)
  }

  getBlockTagInstances(blockId: string): BlockTagInstance[] {
    return this.getEntityTagInstances('block', blockId).map((inst) => ({
      instance_id: inst.instance_id,
      tag_id: inst.tag_id,
      preset_id: inst.preset_id,
      created_at: inst.created_at,
    }))
  }

  getBlockTags(blockId: string): string[] {
    return this.getEntityTags('block', blockId)
  }

  // --- Backward-Compatible Block Tag Property Values ---

  setBlockTagValue(val: BlockTagValue): void {
    this.setEntityTagValue({
      entity_type: 'block',
      entity_id: val.block_id,
      tag_id: val.tag_id,
      instance_id: val.instance_id ?? '',
      property_id: val.property_id,
      val_json: val.val_json,
      val_num_min: val.val_num_min,
      val_num_max: val.val_num_max,
    })
  }

  deleteBlockTagValue(blockId: string, tagId: string, propertyId: string, instanceId: string = ''): void {
    this.deleteEntityTagValue('block', blockId, tagId, propertyId, instanceId)
  }

  deleteBlockTagInstanceValues(blockId: string, tagId: string, instanceId: string = ''): void {
    this.deleteEntityTagInstanceValues('block', blockId, tagId, instanceId)
  }

  getBlockTagValues(blockId: string, tagId?: string, instanceId?: string): BlockTagValue[] {
    return this.getEntityTagValues('block', blockId, tagId, instanceId).map((v) => ({
      block_id: v.entity_id,
      tag_id: v.tag_id,
      instance_id: v.instance_id,
      property_id: v.property_id,
      val_json: v.val_json,
      val_num_min: v.val_num_min,
      val_num_max: v.val_num_max,
    }))
  }

  // Tag Relations (Graph)
  createTagRelation(rel: TagRelation): TagRelation {
    this.db.execute(
      `INSERT INTO tag_relations (id, source_tag_id, relation_name, target_tag_id, inverse_name, is_bidirectional, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        rel.id,
        rel.source_tag_id,
        rel.relation_name,
        rel.target_tag_id,
        rel.inverse_name ?? null,
        rel.is_bidirectional ? 1 : 0,
        rel.notes ?? null,
      ]
    )
    this.notifySchemaChange()
    return rel
  }

  getTagRelations(tagId: string): TagRelation[] {
    const forward = this.db.query<any>(
      `SELECT r.id, r.source_tag_id, r.relation_name, r.target_tag_id, r.inverse_name, r.is_bidirectional, r.notes
       FROM tag_relations r
       JOIN tags t_target ON r.target_tag_id = t_target.id
       WHERE r.source_tag_id = ? AND t_target.deleted_at IS NULL`,
      [tagId]
    ).map(r => ({
      id: r.id,
      source_tag_id: r.source_tag_id,
      relation_name: r.relation_name,
      target_tag_id: r.target_tag_id,
      inverse_name: r.inverse_name,
      is_bidirectional: Boolean(r.is_bidirectional),
      notes: r.notes,
    }))

    const reverse = this.db.query<any>(
      `SELECT r.id, r.source_tag_id, r.relation_name, r.target_tag_id, r.inverse_name, r.is_bidirectional, r.notes
       FROM tag_relations r
       JOIN tags t_source ON r.source_tag_id = t_source.id
       WHERE r.target_tag_id = ? AND t_source.deleted_at IS NULL`,
      [tagId]
    ).map(r => {
      const isBidi = Boolean(r.is_bidirectional)
      const relName = isBidi ? r.relation_name : (r.inverse_name || r.relation_name)
      return {
        id: r.id,
        source_tag_id: tagId,
        relation_name: relName,
        target_tag_id: r.source_tag_id,
        inverse_name: r.relation_name,
        is_bidirectional: isBidi,
        notes: r.notes,
      }
    })

    return [...forward, ...reverse]
  }

  deleteTagRelation(id: string): void {
    this.db.execute(`DELETE FROM tag_relations WHERE id = ?`, [id])
    this.notifySchemaChange()
  }

  // --- Tag-on-Tag Taxonomy (Category Hierarchy & DAG Topology) ---

  getDescendantTagIds(tagId: string): string[] {
    const visited = new Set<string>()
    const queue = [tagId]

    while (queue.length > 0) {
      const current = queue.shift()!
      const rows = this.db.query<{ target_tag_id: string }>(
        `SELECT r.target_tag_id
         FROM tag_relations r
         JOIN tags t ON r.target_tag_id = t.id
         WHERE r.source_tag_id = ? AND r.relation_name = 'parent_category' AND t.deleted_at IS NULL`,
        [current]
      )
      for (const row of rows) {
        if (!visited.has(row.target_tag_id)) {
          visited.add(row.target_tag_id)
          queue.push(row.target_tag_id)
        }
      }
    }

    return Array.from(visited)
  }

  getAncestorTagIds(tagId: string): string[] {
    const visited = new Set<string>()
    const queue = [tagId]

    while (queue.length > 0) {
      const current = queue.shift()!
      const rows = this.db.query<{ source_tag_id: string }>(
        `SELECT r.source_tag_id
         FROM tag_relations r
         JOIN tags t ON r.source_tag_id = t.id
         WHERE r.target_tag_id = ? AND r.relation_name = 'parent_category' AND t.deleted_at IS NULL`,
        [current]
      )
      for (const row of rows) {
        if (!visited.has(row.source_tag_id)) {
          visited.add(row.source_tag_id)
          queue.push(row.source_tag_id)
        }
      }
    }

    return Array.from(visited)
  }

  wouldCreateCycle(childTagId: string, candidateParentId: string): boolean {
    if (childTagId === candidateParentId) return true
    const descendants = this.getDescendantTagIds(childTagId)
    return descendants.includes(candidateParentId)
  }

  getParentTags(childTagId: string): Tag[] {
    return this.db.query<Tag>(
      `SELECT t.id, t.name, t.icon, t.color, t.created_at, t.updated_at, t.deleted_at
       FROM tags t
       JOIN tag_relations r ON r.source_tag_id = t.id
       WHERE r.target_tag_id = ? AND r.relation_name = 'parent_category' AND t.deleted_at IS NULL
       ORDER BY t.name ASC`,
      [childTagId]
    )
  }

  getChildTags(parentTagId: string): Tag[] {
    return this.db.query<Tag>(
      `SELECT t.id, t.name, t.icon, t.color, t.created_at, t.updated_at, t.deleted_at
       FROM tags t
       JOIN tag_relations r ON r.target_tag_id = t.id
       WHERE r.source_tag_id = ? AND r.relation_name = 'parent_category' AND t.deleted_at IS NULL
       ORDER BY t.name ASC`,
      [parentTagId]
    )
  }

  getCandidateParentTags(childTagId: string): Tag[] {
    const allTags = this.listTags()
    const existingParentIds = new Set(this.getParentTags(childTagId).map((t) => t.id))
    const descendantIds = new Set(this.getDescendantTagIds(childTagId))

    return allTags.filter((t) => {
      if (t.id === childTagId) return false
      if (existingParentIds.has(t.id)) return false
      if (descendantIds.has(t.id)) return false
      return true
    })
  }

  addParentTag(childTagId: string, parentTagId: string): TagRelation {
    if (childTagId === parentTagId) {
      throw new Error('不能将标签自身设为父级标签')
    }
    if (this.wouldCreateCycle(childTagId, parentTagId)) {
      throw new Error('无法添加该父级标签：会导致循环引用闭环')
    }

    const existing = this.db.query<TagRelation>(
      `SELECT * FROM tag_relations
       WHERE source_tag_id = ? AND target_tag_id = ? AND relation_name = 'parent_category'`,
      [parentTagId, childTagId]
    )
    if (existing.length > 0) {
      return existing[0]
    }

    const rel: TagRelation = {
      id: `rel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      source_tag_id: parentTagId,
      relation_name: 'parent_category',
      target_tag_id: childTagId,
      inverse_name: 'sub_category',
      is_bidirectional: false,
    }

    this.createTagRelation(rel)
    this.db.execute(`UPDATE tags SET updated_at = ? WHERE id = ?`, [Date.now(), childTagId])
    this.notifySchemaChange()
    return rel
  }

  removeParentTag(childTagId: string, parentTagId: string): void {
    this.db.execute(
      `DELETE FROM tag_relations
       WHERE source_tag_id = ? AND target_tag_id = ? AND relation_name = 'parent_category'`,
      [parentTagId, childTagId]
    )
    this.db.execute(`UPDATE tags SET updated_at = ? WHERE id = ?`, [Date.now(), childTagId])
    this.notifySchemaChange()
  }

  // Tag Presets (Shortcuts / Macro Tags)
  createTagPreset(params: {
    id?: string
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
  }): TagPreset {
    const id = params.id || `preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const now = Date.now()
    const preset: TagPreset = {
      id,
      tag_id: params.tag_id,
      name: params.name,
      icon: params.icon,
      color: params.color,
      aliases: params.aliases,
      description: params.description ?? '',
      avatar_asset_id: params.avatar_asset_id ?? null,
      banner_asset_id: params.banner_asset_id ?? null,
      badge_style_json: params.badge_style_json ?? null,
      preset_values: params.preset_values || {},
      created_at: now,
      updated_at: now,
    }

    this.db.execute(
      `INSERT INTO tag_presets (id, tag_id, name, icon, color, aliases, description, avatar_asset_id, banner_asset_id, badge_style_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        preset.id,
        preset.tag_id,
        preset.name,
        preset.icon ?? null,
        preset.color ?? null,
        preset.aliases ? JSON.stringify(preset.aliases) : null,
        preset.description ?? '',
        preset.avatar_asset_id ?? null,
        preset.banner_asset_id ?? null,
        preset.badge_style_json ?? null,
        preset.created_at,
        preset.updated_at,
      ]
    )

    if (preset.preset_values) {
      for (const [propId, val] of Object.entries(preset.preset_values)) {
        if (val !== undefined) {
          this.db.execute(
            `INSERT INTO tag_preset_values (preset_id, property_id, val_json) VALUES (?, ?, ?)`,
            [preset.id, propId, JSON.stringify(val)]
          )
        }
      }
    }

    this.notifySchemaChange()
    return preset
  }

  private hydratePresetsFromRows(rows: any[]): TagPreset[] {
    const map = new Map<string, TagPreset>()
    for (const r of rows) {
      let preset = map.get(r.id)
      if (!preset) {
        preset = {
          id: r.id,
          tag_id: r.tag_id,
          name: r.name,
          icon: r.icon ?? undefined,
          color: r.color ?? undefined,
          aliases: parseAliasesJson(r.aliases),
          description: r.description ?? '',
          avatar_asset_id: r.avatar_asset_id ?? null,
          banner_asset_id: r.banner_asset_id ?? null,
          badge_style_json: r.badge_style_json ?? null,
          preset_values: {},
          created_at: r.created_at,
          updated_at: r.updated_at,
          deleted_at: r.deleted_at ?? null,
        }
        map.set(r.id, preset)
      }
      if (r.property_id) {
        try {
          preset.preset_values[r.property_id] = JSON.parse(r.val_json)
        } catch {
          preset.preset_values[r.property_id] = r.val_json
        }
      }
    }
    return Array.from(map.values())
  }

  getTagPresets(tagId: string, includeDeleted = false): TagPreset[] {
    const rows = this.db.query<any>(
      `SELECT tp.id, tp.tag_id, tp.name, tp.icon, tp.color, tp.aliases, tp.description, tp.avatar_asset_id, tp.banner_asset_id, tp.badge_style_json, tp.created_at, tp.updated_at, tp.deleted_at,
              tpv.property_id, tpv.val_json
       FROM tag_presets tp
       LEFT JOIN tag_preset_values tpv ON tp.id = tpv.preset_id
       WHERE tp.tag_id = ? ${includeDeleted ? '' : 'AND tp.deleted_at IS NULL'}
       ORDER BY tp.name ASC, tp.id ASC`,
      [tagId]
    )
    return this.hydratePresetsFromRows(rows)
  }

  listAllPresets(includeDeleted = false): TagPreset[] {
    const rows = this.db.query<any>(
      `SELECT tp.id, tp.tag_id, tp.name, tp.icon, tp.color, tp.aliases, tp.description, tp.avatar_asset_id, tp.banner_asset_id, tp.badge_style_json, tp.created_at, tp.updated_at, tp.deleted_at,
              tpv.property_id, tpv.val_json
       FROM tag_presets tp
       JOIN tags t ON tp.tag_id = t.id
       LEFT JOIN tag_preset_values tpv ON tp.id = tpv.preset_id
       WHERE t.deleted_at IS NULL ${includeDeleted ? '' : 'AND tp.deleted_at IS NULL'}
       ORDER BY tp.name ASC, tp.id ASC`
    )
    return this.hydratePresetsFromRows(rows)
  }

  listTrashedPresets(): TagPreset[] {
    const rows = this.db.query<any>(
      `SELECT tp.id, tp.tag_id, tp.name, tp.icon, tp.color, tp.aliases, tp.description, tp.avatar_asset_id, tp.banner_asset_id, tp.badge_style_json, tp.created_at, tp.updated_at, tp.deleted_at,
              tpv.property_id, tpv.val_json
       FROM tag_presets tp
       LEFT JOIN tag_preset_values tpv ON tp.id = tpv.preset_id
       WHERE tp.deleted_at IS NOT NULL
       ORDER BY tp.deleted_at DESC, tp.id ASC`
    )
    return this.hydratePresetsFromRows(rows)
  }

  getPreset(id: string, includeDeleted = false): TagPreset | null {
    const rows = this.db.query<any>(
      `SELECT tp.id, tp.tag_id, tp.name, tp.icon, tp.color, tp.aliases, tp.description, tp.avatar_asset_id, tp.banner_asset_id, tp.badge_style_json, tp.created_at, tp.updated_at, tp.deleted_at,
              tpv.property_id, tpv.val_json
       FROM tag_presets tp
       LEFT JOIN tag_preset_values tpv ON tp.id = tpv.preset_id
       WHERE tp.id = ? ${includeDeleted ? '' : 'AND tp.deleted_at IS NULL'}`,
      [id]
    )
    const list = this.hydratePresetsFromRows(rows)
    return list.length > 0 ? list[0] : null
  }

  trashTagPreset(id: string): void {
    this.db.execute(`UPDATE tag_presets SET deleted_at = ? WHERE id = ?`, [Date.now(), id])
    this.notifySchemaChange()
  }

  restoreTagPreset(id: string): void {
    this.db.execute(`UPDATE tag_presets SET deleted_at = NULL WHERE id = ?`, [id])
    this.notifySchemaChange()
  }

  clearTrashPresets(): void {
    const trashed = this.listTrashedPresets()
    for (const p of trashed) {
      this.deleteTagPreset(p.id)
    }
  }

  updateTagPreset(
    id: string,
    updates: {
      name?: string
      icon?: string | null
      color?: string | null
      aliases?: string[]
      description?: string
      avatar_asset_id?: string | null
      banner_asset_id?: string | null
      badge_style_json?: string | null
      preset_values?: Record<string, any>
    }
  ): TagPreset | null {
    const existing = this.getPreset(id, true)
    if (!existing) return null

    const now = Date.now()
    const newName = updates.name ?? existing.name
    const rawIcon = updates.icon !== undefined ? updates.icon : existing.icon
    const newIcon = rawIcon && rawIcon.trim() ? rawIcon.trim() : undefined
    const rawColor = updates.color !== undefined ? updates.color : existing.color
    const newColor = rawColor && rawColor.trim() ? rawColor.trim() : undefined
    const newAliases = updates.aliases !== undefined ? updates.aliases : existing.aliases
    const newDescription = updates.description !== undefined ? updates.description : (existing.description ?? '')
    const newAvatar = updates.avatar_asset_id !== undefined ? updates.avatar_asset_id : (existing.avatar_asset_id ?? null)
    const newBanner = updates.banner_asset_id !== undefined ? updates.banner_asset_id : (existing.banner_asset_id ?? null)
    const newBadgeStyle = updates.badge_style_json !== undefined ? updates.badge_style_json : (existing.badge_style_json ?? null)
    const newValues = updates.preset_values !== undefined ? updates.preset_values : existing.preset_values

    this.db.execute(
      `UPDATE tag_presets
       SET name = ?, icon = ?, color = ?, aliases = ?, description = ?, avatar_asset_id = ?, banner_asset_id = ?, badge_style_json = ?, updated_at = ?
       WHERE id = ?`,
      [
        newName,
        newIcon ?? null,
        newColor ?? null,
        newAliases ? JSON.stringify(newAliases) : null,
        newDescription,
        newAvatar,
        newBanner,
        newBadgeStyle,
        now,
        id,
      ]
    )

    if (updates.preset_values !== undefined) {
      this.db.execute(`DELETE FROM tag_preset_values WHERE preset_id = ?`, [id])
      for (const [propId, val] of Object.entries(newValues)) {
        if (val !== undefined) {
          this.db.execute(
            `INSERT INTO tag_preset_values (preset_id, property_id, val_json) VALUES (?, ?, ?)`,
            [id, propId, JSON.stringify(val)]
          )
        }
      }

      // Sync bound entity_tag_values for all entity instances linked to this preset_id
      const boundInstances = this.db.query<{
        entity_type: EntityType
        entity_id: string
        tag_id: string
        instance_id: string
      }>(
        `SELECT entity_type, entity_id, tag_id, instance_id FROM entity_tags WHERE preset_id = ?`,
        [id]
      )
      for (const inst of boundInstances) {
        const instId = inst.instance_id ?? ''
        for (const [propId, val] of Object.entries(newValues)) {
          if (val !== undefined && val !== null && val !== '') {
            this.setEntityTagValue({
              entity_type: inst.entity_type,
              entity_id: inst.entity_id,
              tag_id: inst.tag_id,
              instance_id: instId,
              property_id: propId,
              val_json: JSON.stringify(val),
              val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
              val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
            })
          }
        }
        for (const [oldPropId, oldVal] of Object.entries(existing.preset_values || {})) {
          const nextVal = newValues[oldPropId]
          const isRemoved = nextVal === undefined || nextVal === null || nextVal === ''
          if (isRemoved && oldVal !== undefined && oldVal !== null && oldVal !== '') {
            const curRow = this.db.queryOne<{ val_json: string }>(
              `SELECT val_json FROM entity_tag_values
               WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ? AND property_id = ?`,
              [inst.entity_type, inst.entity_id, inst.tag_id, instId, oldPropId]
            )
            if (curRow && curRow.val_json === JSON.stringify(oldVal)) {
              this.deleteEntityTagValue(inst.entity_type, inst.entity_id, inst.tag_id, oldPropId, instId)
            }
          }
        }
      }
    }

    this.notifySchemaChange()
    return {
      ...existing,
      name: newName,
      icon: newIcon,
      color: newColor,
      aliases: newAliases,
      description: newDescription,
      avatar_asset_id: newAvatar,
      banner_asset_id: newBanner,
      badge_style_json: newBadgeStyle,
      preset_values: newValues,
      updated_at: now,
    }
  }

  deleteTagPreset(id: string): void {
    runInTransaction(this.db, () => {
      this.db.execute(`UPDATE entity_tags SET preset_id = NULL WHERE preset_id = ?`, [id])
      this.db.execute(`DELETE FROM tag_preset_values WHERE preset_id = ?`, [id])
      this.db.execute(`DELETE FROM tag_presets WHERE id = ?`, [id])
    })
    this.notifySchemaChange()
  }

  // --- Tag & Preset Dynamic Evolution (Merge & Promote) ---

  mergeTags(sourceTagId: string, targetTagId: string): void {
    if (sourceTagId === targetTagId) {
      throw new Error('无法合并相同标签')
    }
    this.runInSchemaTransaction(() => {
      const sourceTag = this.getTag(sourceTagId, true)
      const targetTag = this.getTag(targetTagId, true)
      if (!sourceTag) throw new Error(`源标签不存在: ${sourceTagId}`)
      if (!targetTag) throw new Error(`目标标签不存在: ${targetTagId}`)

      // 1. Inherit properties from sourceTag to targetTag
      const sourceProps = this.getTagProperties(sourceTagId)
      const targetPropIds = new Set(this.getTagProperties(targetTagId).map((p) => p.id))
      for (const sp of sourceProps) {
        if (!targetPropIds.has(sp.id)) {
          this.attachPropertyToTag(targetTagId, sp.id)
        }
      }

      // 2. Migrate entity_tags (deduped per entity_type, entity_id, instance_id)
      this.db.execute(
        `DELETE FROM entity_tags
         WHERE tag_id = ? AND (entity_type, entity_id, instance_id) IN (
           SELECT entity_type, entity_id, instance_id FROM entity_tags WHERE tag_id = ?
         )`,
        [sourceTagId, targetTagId]
      )
      this.db.execute(
        `UPDATE entity_tags SET tag_id = ? WHERE tag_id = ?`,
        [targetTagId, sourceTagId]
      )

      // 3. Migrate entity_tag_values (deduped per entity_type, entity_id, instance_id, property_id)
      this.db.execute(
        `DELETE FROM entity_tag_values
         WHERE tag_id = ? AND (entity_type, entity_id, instance_id, property_id) IN (
           SELECT entity_type, entity_id, instance_id, property_id FROM entity_tag_values WHERE tag_id = ?
         )`,
        [sourceTagId, targetTagId]
      )
      this.db.execute(
        `UPDATE entity_tag_values SET tag_id = ? WHERE tag_id = ?`,
        [targetTagId, sourceTagId]
      )

      // 4. Migrate tag_relations
      this.db.execute(
        `DELETE FROM tag_relations
         WHERE (source_tag_id = ? AND target_tag_id = ?)
            OR (source_tag_id = ? AND target_tag_id = ?)`,
        [sourceTagId, targetTagId, targetTagId, sourceTagId]
      )
      this.db.execute(
        `UPDATE tag_relations SET source_tag_id = ? WHERE source_tag_id = ?`,
        [targetTagId, sourceTagId]
      )
      this.db.execute(
        `UPDATE tag_relations SET target_tag_id = ? WHERE target_tag_id = ?`,
        [targetTagId, sourceTagId]
      )
      this.db.execute(
        `DELETE FROM tag_relations WHERE rowid NOT IN (
           SELECT MIN(rowid) FROM tag_relations
           GROUP BY source_tag_id, target_tag_id, relation_name
         )`
      )

      // 5. Migrate tag_presets
      this.db.execute(
        `UPDATE tag_presets SET tag_id = ? WHERE tag_id = ?`,
        [targetTagId, sourceTagId]
      )

      // 6. Update targetTag Aliases with sourceTag name & aliases
      const currentAliases: string[] = targetTag.aliases ? [...targetTag.aliases] : []
      if (!currentAliases.includes(sourceTag.name)) {
        currentAliases.push(sourceTag.name)
      }
      if (sourceTag.aliases && Array.isArray(sourceTag.aliases)) {
        for (const a of sourceTag.aliases) {
          if (!currentAliases.includes(a)) {
            currentAliases.push(a)
          }
        }
      }
      this.db.execute(
        `UPDATE tags SET aliases = ?, updated_at = ? WHERE id = ?`,
        [JSON.stringify(currentAliases), Date.now(), targetTagId]
      )

      // 7. Delete sourceTag completely
      this.db.execute(`DELETE FROM tags WHERE id = ?`, [sourceTagId])
      this.notifySchemaChange()
    })
  }

  private deriveUniquePresetIdFromTagId(sourceTagId: string): string {
    const suffix = sourceTagId.startsWith('tag_') ? sourceTagId.slice(4) : sourceTagId
    const base = `preset_${suffix}`
    if (!this.db.queryOne<any>(`SELECT 1 FROM tag_presets WHERE id = ?`, [base])) {
      return base
    }
    let idx = 2
    while (this.db.queryOne<any>(`SELECT 1 FROM tag_presets WHERE id = ?`, [`${base}_${idx}`])) {
      idx += 1
    }
    return `${base}_${idx}`
  }

  private deriveUniqueTagIdFromPresetId(presetId: string): string {
    const suffix = presetId.startsWith('preset_') ? presetId.slice(7) : presetId
    const base = `tag_${suffix}`
    if (!this.db.queryOne<any>(`SELECT 1 FROM tags WHERE id = ?`, [base])) {
      return base
    }
    let idx = 2
    while (this.db.queryOne<any>(`SELECT 1 FROM tags WHERE id = ?`, [`${base}_${idx}`])) {
      idx += 1
    }
    return `${base}_${idx}`
  }

  demoteTagToPreset(
    sourceTagId: string,
    targetTagId: string,
    params?: { preset_name?: string; preset_values?: Record<string, any> }
  ): TagPreset {
    if (sourceTagId === targetTagId) {
      throw new Error('无法将标签收编为自身的预设')
    }
    return this.runInSchemaTransaction(() => {
      const sourceTag = this.getTag(sourceTagId, true)
      const targetTag = this.getTag(targetTagId, true)
      if (!sourceTag) throw new Error(`源标签不存在: ${sourceTagId}`)
      if (!targetTag) throw new Error(`目标标签不存在: ${targetTagId}`)

      const presetName = params?.preset_name?.trim() || sourceTag.name
      const presetValues = params?.preset_values || {}
      const presetId = this.deriveUniquePresetIdFromTagId(sourceTag.id)

      const srcBadge = parseBadgeStyleConfig(sourceTag.badge_style_json)
      const srcUi = parseInstanceUiConfig(sourceTag.instance_ui_json)
      const mergedBadgeStyle: Record<string, any> = {}
      const badgeColor = srcBadge.color ?? srcUi.defaultBadgeColor ?? undefined
      if (badgeColor) mergedBadgeStyle.color = badgeColor
      const shape = srcUi.shape ?? srcBadge.shape ?? undefined
      if (shape) mergedBadgeStyle.shape = shape
      const size = srcUi.size ?? srcBadge.size ?? undefined
      if (size) mergedBadgeStyle.size = size
      const avatarCrop = srcUi.avatarCrop ?? srcBadge.avatarCrop ?? undefined
      if (avatarCrop) mergedBadgeStyle.avatarCrop = avatarCrop
      const bannerCrop = srcUi.bannerCrop ?? srcBadge.bannerCrop ?? undefined
      if (bannerCrop) mergedBadgeStyle.bannerCrop = bannerCrop
      const badgeStyleJson =
        Object.keys(mergedBadgeStyle).length > 0 ? JSON.stringify(mergedBadgeStyle) : null

      const preset = this.createTagPreset({
        id: presetId,
        tag_id: targetTagId,
        name: presetName,
        icon: sourceTag.icon,
        color: sourceTag.color,
        aliases: sourceTag.aliases,
        description: sourceTag.description,
        avatar_asset_id: sourceTag.avatar_asset_id ?? null,
        banner_asset_id: sourceTag.banner_asset_id ?? null,
        badge_style_json: badgeStyleJson,
        preset_values: presetValues,
      })

      const entityRows = this.db.query<{
        entity_type: EntityType
        entity_id: string
        instance_id: string
      }>(
        `SELECT entity_type, entity_id, instance_id FROM entity_tags WHERE tag_id = ?`,
        [sourceTagId]
      )

      for (const { entity_type, entity_id, instance_id } of entityRows) {
        const srcInstId = instance_id ?? ''
        const hasCollision = this.db.queryOne<any>(
          `SELECT 1 FROM entity_tags WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
          [entity_type, entity_id, targetTagId, srcInstId]
        )
        let targetInstanceId = srcInstId
        if (hasCollision) {
          targetInstanceId = `ti_demote_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
          this.db.execute(
            `INSERT INTO entity_tags (entity_type, entity_id, tag_id, instance_id, preset_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [entity_type, entity_id, targetTagId, targetInstanceId, preset.id, Date.now()]
          )
          this.db.execute(
            `DELETE FROM entity_tags WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
            [entity_type, entity_id, sourceTagId, srcInstId]
          )
        } else {
          this.db.execute(
            `UPDATE entity_tags SET tag_id = ?, preset_id = ?
             WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
            [targetTagId, preset.id, entity_type, entity_id, sourceTagId, srcInstId]
          )
        }

        for (const [propId, val] of Object.entries(presetValues)) {
          if (val !== undefined && val !== null && val !== '') {
            this.setEntityTagValue({
              entity_type,
              entity_id,
              tag_id: targetTagId,
              instance_id: targetInstanceId,
              property_id: propId,
              val_json: JSON.stringify(val),
              val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
              val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
            })
          }
        }

        const existingSourceValues = this.db.query<any>(
          `SELECT property_id, val_json, val_num_min, val_num_max FROM entity_tag_values
           WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
          [entity_type, entity_id, sourceTagId, srcInstId]
        )
        for (const sv of existingSourceValues) {
          if (!(sv.property_id in presetValues)) {
            this.db.execute(
              `INSERT OR IGNORE INTO entity_tag_values
                 (entity_type, entity_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [entity_type, entity_id, targetTagId, targetInstanceId, sv.property_id, sv.val_json, sv.val_num_min, sv.val_num_max]
            )
          }
        }
        this.db.execute(
          `DELETE FROM entity_tag_values
           WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
          [entity_type, entity_id, sourceTagId, srcInstId]
        )
      }

      // Migrate any TypeTags & profile values attached to sourceTag itself -> preset
      this.db.execute(
        `DELETE FROM entity_tags WHERE entity_type = 'tag' AND entity_id = ? AND tag_id = ?`,
        [sourceTagId, sourceTagId]
      )
      this.db.execute(
        `UPDATE entity_tags SET entity_type = 'preset', entity_id = ? WHERE entity_type = 'tag' AND entity_id = ?`,
        [preset.id, sourceTagId]
      )
      this.db.execute(
        `UPDATE entity_tag_values SET entity_type = 'preset', entity_id = ? WHERE entity_type = 'tag' AND entity_id = ?`,
        [preset.id, sourceTagId]
      )

      this.db.execute(`DELETE FROM tag_relations WHERE source_tag_id = ? OR target_tag_id = ?`, [sourceTagId, sourceTagId])
      this.db.execute(
        `UPDATE entity_tags SET preset_id = NULL WHERE preset_id IN (SELECT id FROM tag_presets WHERE tag_id = ?)`,
        [sourceTagId]
      )
      this.db.execute(`DELETE FROM tag_presets WHERE tag_id = ?`, [sourceTagId])

      this.db.execute(`DELETE FROM tags WHERE id = ?`, [sourceTagId])
      this.db.execute(`UPDATE tags SET updated_at = ? WHERE id = ?`, [Date.now(), targetTagId])
      this.notifySchemaChange()

      return preset
    })
  }

  promotePresetToTag(
    presetId: string,
    options?: { newTagName?: string; newTagIcon?: string; newTagColor?: string }
  ): Tag {
    return this.runInSchemaTransaction(() => {
      const preset = this.getPreset(presetId)
      if (!preset) throw new Error(`预设不存在: ${presetId}`)
      const parentTag = this.getTag(preset.tag_id, true)
      if (!parentTag) throw new Error(`母标签不存在: ${preset.tag_id}`)

      const newTagId = this.deriveUniqueTagIdFromPresetId(preset.id)
      const newTagName = options?.newTagName?.trim() || preset.name
      const newTagIcon = options?.newTagIcon ?? preset.icon
      const newTagColor = options?.newTagColor ?? preset.color

      const srcBadge = parseBadgeStyleConfig(preset.badge_style_json)
      const nextUi: Record<string, any> = {}
      if (srcBadge.shape) nextUi.shape = srcBadge.shape
      if (srcBadge.size) nextUi.size = srcBadge.size
      if (srcBadge.avatarCrop) nextUi.avatarCrop = srcBadge.avatarCrop
      if (srcBadge.bannerCrop) nextUi.bannerCrop = srcBadge.bannerCrop
      const instanceUiJson = Object.keys(nextUi).length > 0 ? JSON.stringify(nextUi) : null
      const badgeStyleJson = srcBadge.color ? JSON.stringify({ color: srcBadge.color }) : null

      const newTag = this.createTag({
        id: newTagId,
        name: newTagName,
        icon: newTagIcon,
        color: newTagColor,
        aliases: preset.aliases,
        description: preset.description,
        avatar_asset_id: preset.avatar_asset_id ?? null,
        banner_asset_id: preset.banner_asset_id ?? null,
        badge_style_json: badgeStyleJson,
        instance_ui_json: instanceUiJson,
      })

      const parentProps = this.getTagProperties(parentTag.id)
      for (const prop of parentProps) {
        this.attachPropertyToTag(newTagId, prop.id)
      }

      const presetEntries = Object.entries(preset.preset_values || {})

      const boundRows = this.db.query<{
        entity_type: EntityType
        entity_id: string
        instance_id: string
      }>(
        `SELECT entity_type, entity_id, instance_id FROM entity_tags WHERE preset_id = ?`,
        [presetId]
      )
      const upgradedEntityKeys = new Set<string>()
      for (const { entity_type, entity_id, instance_id } of boundRows) {
        const srcInstId = instance_id ?? ''
        upgradedEntityKeys.add(`${entity_type}:${entity_id}`)

        const hasCollision = this.db.queryOne<any>(
          `SELECT 1 FROM entity_tags WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
          [entity_type, entity_id, newTagId, srcInstId]
        )
        let targetInstId = srcInstId
        if (hasCollision) {
          targetInstId = `ti_promote_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
          this.db.execute(
            `INSERT INTO entity_tags (entity_type, entity_id, tag_id, instance_id, preset_id, created_at)
             VALUES (?, ?, ?, ?, NULL, ?)`,
            [entity_type, entity_id, newTagId, targetInstId, Date.now()]
          )
          this.db.execute(
            `DELETE FROM entity_tags WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
            [entity_type, entity_id, parentTag.id, srcInstId]
          )
        } else {
          this.db.execute(
            `UPDATE entity_tags SET tag_id = ?, preset_id = NULL
             WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
            [newTagId, entity_type, entity_id, parentTag.id, srcInstId]
          )
        }

        const existingVals = this.db.query<any>(
          `SELECT property_id, val_json, val_num_min, val_num_max FROM entity_tag_values
           WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
          [entity_type, entity_id, parentTag.id, srcInstId]
        )
        for (const ev of existingVals) {
          this.db.execute(
            `INSERT OR IGNORE INTO entity_tag_values
               (entity_type, entity_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [entity_type, entity_id, newTagId, targetInstId, ev.property_id, ev.val_json, ev.val_num_min, ev.val_num_max]
          )
        }
        this.db.execute(
          `DELETE FROM entity_tag_values
           WHERE entity_type = ? AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
          [entity_type, entity_id, parentTag.id, srcInstId]
        )

        for (const [propId, val] of presetEntries) {
          if (val !== undefined && val !== null && val !== '') {
            this.setEntityTagValue({
              entity_type,
              entity_id,
              tag_id: newTagId,
              instance_id: targetInstId,
              property_id: propId,
              val_json: JSON.stringify(val),
              val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
              val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
            })
          }
        }
      }

      let matchingEntities: Array<{ entity_type: EntityType; entity_id: string }> = []
      if (presetEntries.length > 0) {
        let sql = `
          SELECT DISTINCT et.entity_type, et.entity_id FROM entity_tags et
          WHERE et.tag_id = ?
        `
        const args: any[] = [parentTag.id]
        for (const [propId, val] of presetEntries) {
          if (val === undefined || val === null || val === '') continue
          const valStr = JSON.stringify(val)
          const rawStr = String(val)
          sql += ` AND EXISTS (
            SELECT 1 FROM entity_tag_values etv
            WHERE etv.entity_type = et.entity_type AND etv.entity_id = et.entity_id
              AND etv.tag_id = ? AND etv.property_id = ?
              AND (etv.val_json = ? OR etv.val_json LIKE ?)
          )`
          args.push(parentTag.id, propId, valStr, `%${rawStr}%`)
        }
        matchingEntities = this.db.query<{ entity_type: EntityType; entity_id: string }>(sql, args)
      } else {
        matchingEntities = this.db.query<{ entity_type: EntityType; entity_id: string }>(
          `SELECT DISTINCT entity_type, entity_id FROM entity_tag_values WHERE val_json LIKE ?`,
          [`%"preset_id":"${presetId}"%`]
        )
      }

      for (const ent of matchingEntities) {
        const key = `${ent.entity_type}:${ent.entity_id}`
        if (upgradedEntityKeys.has(key)) continue
        this.db.execute(
          `INSERT OR IGNORE INTO entity_tags (entity_type, entity_id, tag_id, instance_id, created_at)
           VALUES (?, ?, ?, '', ?)`,
          [ent.entity_type, ent.entity_id, newTagId, Date.now()]
        )
        for (const [propId, val] of presetEntries) {
          if (val !== undefined && val !== null && val !== '') {
            this.setEntityTagValue({
              entity_type: ent.entity_type,
              entity_id: ent.entity_id,
              tag_id: newTagId,
              property_id: propId,
              val_json: JSON.stringify(val),
            })
          }
        }
      }

      // Migrate TypeTags & profile values attached to the preset itself -> newTag
      this.db.execute(
        `UPDATE entity_tags SET entity_type = 'tag', entity_id = ? WHERE entity_type = 'preset' AND entity_id = ?`,
        [newTagId, presetId]
      )
      this.db.execute(
        `UPDATE entity_tag_values SET entity_type = 'tag', entity_id = ? WHERE entity_type = 'preset' AND entity_id = ?`,
        [newTagId, presetId]
      )

      this.deleteTagPreset(presetId)

      this.createTagRelation({
        id: `rel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        source_tag_id: parentTag.id,
        relation_name: '形态',
        target_tag_id: newTagId,
        inverse_name: '母体',
        is_bidirectional: false,
      })
      this.addParentTag(newTagId, parentTag.id)

      this.db.execute(`UPDATE tags SET updated_at = ? WHERE id = ?`, [Date.now(), parentTag.id])
      this.notifySchemaChange()
      return newTag
    })
  }

  /**
   * Lists the primary TypeTag ID (`is_primary = 1`) for every tag or preset in a single query.
   */
  listEntityPrimaryTypes(entityType: 'tag' | 'preset'): Record<string, string> {
    const rows = this.db.query<{ entity_id: string; tag_id: string }>(
      `SELECT et.entity_id, et.tag_id
       FROM entity_tags et
       JOIN tags t ON et.tag_id = t.id
       WHERE et.entity_type = ? AND et.is_primary = 1 AND t.deleted_at IS NULL`,
      [entityType]
    )
    const map: Record<string, string> = {}
    for (const r of rows) {
      map[r.entity_id] = r.tag_id
    }
    return map
  }

  /**
   * FK-safe atomic rename of a Tag primary key (`oldId` -> `newId`).
   * Inserts a copy under `newId`, repoints all dependent tables, then deletes `oldId`.
   */
  renameTagId(oldId: string, newId: string): Tag {
    const trimmed = newId.trim()
    if (!trimmed) throw new Error('新 UID 不能为空')
    if (trimmed === oldId) {
      const same = this.getTag(oldId, true)
      if (!same) throw new Error(`找不到标签: ${oldId}`)
      return same
    }
    if (this.getTag(trimmed, true)) {
      throw new Error(`UID "${trimmed}" 已存在`)
    }
    const existingRow = this.db.queryOne<any>(`SELECT * FROM tags WHERE id = ?`, [oldId])
    if (!existingRow) {
      throw new Error(`找不到标签: ${oldId}`)
    }

    return runInTransaction(this.db, () => {
      const now = Date.now()
      this.db.execute(
        `INSERT INTO tags (id, name, icon, color, created_at, updated_at, deleted_at, aliases, description, avatar_asset_id, banner_asset_id, badge_style_json, instance_ui_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          trimmed,
          existingRow.name,
          existingRow.icon ?? null,
          existingRow.color ?? null,
          existingRow.created_at,
          now,
          existingRow.deleted_at ?? null,
          existingRow.aliases ?? null,
          existingRow.description ?? '',
          existingRow.avatar_asset_id ?? null,
          existingRow.banner_asset_id ?? null,
          existingRow.badge_style_json ?? null,
          existingRow.instance_ui_json ?? null,
        ]
      )
      this.db.execute(`UPDATE entity_tags SET tag_id = ? WHERE tag_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE entity_tags SET entity_id = ? WHERE entity_type = 'tag' AND entity_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE entity_tag_values SET tag_id = ? WHERE tag_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE entity_tag_values SET entity_id = ? WHERE entity_type = 'tag' AND entity_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE tag_properties SET tag_id = ? WHERE tag_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE tag_relations SET source_tag_id = ? WHERE source_tag_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE tag_relations SET target_tag_id = ? WHERE target_tag_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE tag_presets SET tag_id = ? WHERE tag_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE daily_activity SET entity_id = ? WHERE entity_type = 'tag' AND entity_id = ?`, [trimmed, oldId])
      this.db.execute(`DELETE FROM tags WHERE id = ?`, [oldId])
      this.notifySchemaChange()
      return this.getTag(trimmed, true)!
    })
  }

  /**
   * FK-safe atomic rename of a TagPreset primary key (`oldId` -> `newId`).
   */
  renamePresetId(oldId: string, newId: string): TagPreset {
    const trimmed = newId.trim()
    if (!trimmed) throw new Error('新 UID 不能为空')
    if (trimmed === oldId) {
      const same = this.getPreset(oldId, true)
      if (!same) throw new Error(`找不到预设: ${oldId}`)
      return same
    }
    if (this.getPreset(trimmed, true)) {
      throw new Error(`UID "${trimmed}" 已存在`)
    }
    const existingRow = this.db.queryOne<any>(`SELECT * FROM tag_presets WHERE id = ?`, [oldId])
    if (!existingRow) {
      throw new Error(`找不到预设: ${oldId}`)
    }

    return runInTransaction(this.db, () => {
      const now = Date.now()
      this.db.execute(
        `INSERT INTO tag_presets (id, tag_id, name, icon, color, aliases, description, avatar_asset_id, banner_asset_id, badge_style_json, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          trimmed,
          existingRow.tag_id,
          existingRow.name,
          existingRow.icon ?? null,
          existingRow.color ?? null,
          existingRow.aliases ?? null,
          existingRow.description ?? '',
          existingRow.avatar_asset_id ?? null,
          existingRow.banner_asset_id ?? null,
          existingRow.badge_style_json ?? null,
          existingRow.created_at,
          now,
          existingRow.deleted_at ?? null,
        ]
      )
      this.db.execute(`UPDATE tag_preset_values SET preset_id = ? WHERE preset_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE entity_tags SET preset_id = ? WHERE preset_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE entity_tags SET entity_id = ? WHERE entity_type = 'preset' AND entity_id = ?`, [trimmed, oldId])
      this.db.execute(`UPDATE entity_tag_values SET entity_id = ? WHERE entity_type = 'preset' AND entity_id = ?`, [trimmed, oldId])
      this.db.execute(`DELETE FROM tag_presets WHERE id = ?`, [oldId])
      this.notifySchemaChange()
      return this.getPreset(trimmed, true)!
    })
  }
}
