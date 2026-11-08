import type { DatabaseAdapter } from '../adapter'
import type { Tag, TagProperty, Property, BlockTagValue, TagRelation, TagPreset, PropertyType } from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'

export class TagRepository {
  constructor(private db: DatabaseAdapter) {}

  createTag(params: { id: string; name: string; icon?: string; color?: string }): Tag {
    const now = Date.now()
    const tag: Tag = {
      id: params.id,
      name: params.name,
      icon: params.icon,
      color: params.color,
      created_at: now,
      updated_at: now,
    }

    this.db.execute(
      `INSERT INTO tags (id, name, icon, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [tag.id, tag.name, tag.icon ?? null, tag.color ?? null, tag.created_at, tag.updated_at]
    )

    return tag
  }

  getTag(id: string, includeTrashed = false): Tag | null {
    const sql = includeTrashed
      ? `SELECT id, name, icon, color, created_at, updated_at, deleted_at FROM tags WHERE id = ?`
      : `SELECT id, name, icon, color, created_at, updated_at, deleted_at FROM tags WHERE id = ? AND deleted_at IS NULL`
    return this.db.queryOne<Tag>(sql, [id])
  }

  listTags(): Tag[] {
    return this.db.query<Tag>(
      `SELECT id, name, icon, color, created_at, updated_at, deleted_at FROM tags WHERE deleted_at IS NULL ORDER BY name ASC`
    )
  }

  listTrashedTags(): Tag[] {
    return this.db.query<Tag>(
      `SELECT id, name, icon, color, created_at, updated_at, deleted_at FROM tags WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    )
  }

  trashTag(id: string): void {
    this.db.execute(`UPDATE tags SET deleted_at = ? WHERE id = ?`, [Date.now(), id])
  }

  restoreTag(id: string): void {
    this.db.execute(`UPDATE tags SET deleted_at = NULL WHERE id = ?`, [id])
  }

  updateTag(id: string, updates: Partial<Pick<Tag, 'name' | 'icon' | 'color'>>): Tag | null {
    const existing = this.getTag(id)
    if (!existing) return null

    const now = Date.now()
    const newName = updates.name ?? existing.name
    const newIcon = updates.icon !== undefined ? updates.icon : existing.icon
    const newColor = updates.color !== undefined ? updates.color : existing.color

    this.db.execute(
      `UPDATE tags SET name = ?, icon = ?, color = ?, updated_at = ? WHERE id = ?`,
      [newName, newIcon ?? null, newColor ?? null, now, id]
    )

    return { ...existing, name: newName, icon: newIcon, color: newColor, updated_at: now }
  }

  deleteTag(id: string): void {
    // 1. Delete associated block values and bindings
    this.db.execute(`DELETE FROM block_tag_values WHERE tag_id = ?`, [id])
    this.db.execute(`DELETE FROM block_tags WHERE tag_id = ?`, [id])
    // 2. Delete relations involving this tag
    this.db.execute(`DELETE FROM tag_relations WHERE source_tag_id = ? OR target_tag_id = ?`, [id, id])
    // 3. Delete presets and preset values
    this.db.execute(`DELETE FROM tag_preset_values WHERE preset_id IN (SELECT id FROM tag_presets WHERE tag_id = ?)`, [id])
    this.db.execute(`DELETE FROM tag_presets WHERE tag_id = ?`, [id])
    // 4. Delete properties that exclusively belonged to this tag
    this.db.execute(`
      DELETE FROM properties 
      WHERE id IN (
        SELECT tp.property_id FROM tag_properties tp 
        WHERE tp.tag_id = ? 
        AND tp.property_id NOT IN (SELECT tp2.property_id FROM tag_properties tp2 WHERE tp2.tag_id != ?)
      )
    `, [id, id])
    this.db.execute(`DELETE FROM tag_properties WHERE tag_id = ?`, [id])
    // 5. Delete tag itself
    this.db.execute(`DELETE FROM tags WHERE id = ?`, [id])
  }

  clearTrashTags(): void {
    const trashed = this.listTrashedTags()
    for (const t of trashed) {
      this.deleteTag(t.id)
    }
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
  }

  restoreProperty(id: string): void {
    this.db.execute(`UPDATE properties SET deleted_at = NULL WHERE id = ?`, [id])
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
    return {
      id,
      name: params.name,
      type: params.type,
      options_json: params.options_json,
      created_at: now,
    }
  }

  attachPropertyToTag(tagId: string, propertyId: string, sortOrder: number = 0): void {
    this.db.execute(
      `INSERT OR IGNORE INTO tag_properties (tag_id, property_id, sort_order) VALUES (?, ?, ?)`,
      [tagId, propertyId, sortOrder]
    )
  }

  detachPropertyFromTag(tagId: string, propertyId: string): void {
    this.db.execute(`DELETE FROM tag_properties WHERE tag_id = ? AND property_id = ?`, [tagId, propertyId])
    this.db.execute(`DELETE FROM block_tag_values WHERE tag_id = ? AND property_id = ?`, [tagId, propertyId])
    this.db.execute(
      `DELETE FROM tag_preset_values WHERE property_id = ? AND preset_id IN (SELECT id FROM tag_presets WHERE tag_id = ?)`,
      [propertyId, tagId]
    )
  }

  addTagProperty(params: { id?: string; tag_id: string; name: string; type: PropertyType; options_json?: string }): TagProperty {
    let propId = params.id
    if (!propId) {
      // Check if property with same name already exists in global library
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
      `SELECT p.id, tp.tag_id, p.name, p.type, p.options_json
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
        const rows = this.db.query<{ block_id: string; tag_id: string; property_id: string; val_json: string }>(
          `SELECT block_id, tag_id, property_id, val_json FROM block_tag_values WHERE property_id = ?`,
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
                  this.deleteBlockTagValue(row.block_id, row.tag_id, row.property_id)
                } else {
                  this.setBlockTagValue({
                    block_id: row.block_id,
                    tag_id: row.tag_id,
                    property_id: row.property_id,
                    val_json: JSON.stringify(filtered),
                  })
                }
              }
            } else if (!validValues.has(actual)) {
              this.deleteBlockTagValue(row.block_id, row.tag_id, row.property_id)
            }
          } catch {}
        }

        // Also clean up tag_preset_values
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

    return { id, tag_id: '', name: newName, type: newType, options_json: newOptions }
  }

  deleteTagProperty(id: string): void {
    this.db.execute(`DELETE FROM block_tag_values WHERE property_id = ?`, [id])
    this.db.execute(`DELETE FROM tag_properties WHERE property_id = ?`, [id])
    this.db.execute(`DELETE FROM tag_preset_values WHERE property_id = ?`, [id])
    this.db.execute(`DELETE FROM properties WHERE id = ?`, [id])
  }

  // Block Tag associations
  setBlockTags(blockId: string, tagIds: string[]): void {
    this.db.execute(`DELETE FROM block_tags WHERE block_id = ?`, [blockId])
    const now = Date.now()
    for (const tagId of tagIds) {
      this.db.execute(
        `INSERT OR IGNORE INTO block_tags (block_id, tag_id, created_at) VALUES (?, ?, ?)`,
        [blockId, tagId, now]
      )
    }
  }

  getBlockTags(blockId: string): string[] {
    const rows = this.db.query<{ tag_id: string }>(
      `SELECT bt.tag_id FROM block_tags bt
       JOIN tags t ON bt.tag_id = t.id
       WHERE bt.block_id = ? AND t.deleted_at IS NULL`,
      [blockId]
    )
    return rows.map((r) => r.tag_id)
  }

  // Block Tag Property Values
  setBlockTagValue(val: BlockTagValue): void {
    this.db.execute(
      `INSERT INTO block_tag_values (block_id, tag_id, property_id, val_json, val_num_min, val_num_max)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(block_id, tag_id, property_id) DO UPDATE SET
         val_json = excluded.val_json,
         val_num_min = excluded.val_num_min,
         val_num_max = excluded.val_num_max`,
      [
        val.block_id,
        val.tag_id,
        val.property_id,
        val.val_json,
        val.val_num_min ?? null,
        val.val_num_max ?? null,
      ]
    )
  }

  deleteBlockTagValue(blockId: string, tagId: string, propertyId: string): void {
    this.db.execute(
      `DELETE FROM block_tag_values WHERE block_id = ? AND tag_id = ? AND property_id = ?`,
      [blockId, tagId, propertyId]
    )
  }

  getBlockTagValues(blockId: string, tagId?: string): BlockTagValue[] {
    if (tagId) {
      return this.db.query<BlockTagValue>(
        `SELECT btv.block_id, btv.tag_id, btv.property_id, btv.val_json, btv.val_num_min, btv.val_num_max
         FROM block_tag_values btv
         JOIN tags t ON btv.tag_id = t.id
         JOIN properties p ON btv.property_id = p.id
         JOIN tag_properties tp ON btv.tag_id = tp.tag_id AND btv.property_id = tp.property_id
         WHERE btv.block_id = ? AND btv.tag_id = ? AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
        [blockId, tagId]
      )
    }
    return this.db.query<BlockTagValue>(
      `SELECT btv.block_id, btv.tag_id, btv.property_id, btv.val_json, btv.val_num_min, btv.val_num_max
       FROM block_tag_values btv
       JOIN tags t ON btv.tag_id = t.id
       JOIN properties p ON btv.property_id = p.id
       JOIN tag_properties tp ON btv.tag_id = tp.tag_id AND btv.property_id = tp.property_id
       WHERE btv.block_id = ? AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
      [blockId]
    )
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
    return rel
  }

  getTagRelations(tagId: string): TagRelation[] {
    // 1. Forward relations where tag is source, ensuring target tag is not deleted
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

    // 2. Reverse relations where tag is target and inverse_name is defined OR is_bidirectional is true, ensuring source tag is not deleted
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
  }

  // --- Tag-on-Tag Taxonomy (Category Hierarchy & DAG Topology) ---

  /**
   * Traverse descendant tags recursively (children, grandchildren, etc.)
   */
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

  /**
   * Traverse ancestor tags recursively (parents, grandparents, etc.)
   */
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

  /**
   * Check if setting candidateParentId as a parent of childTagId creates a circular dependency
   */
  wouldCreateCycle(childTagId: string, candidateParentId: string): boolean {
    if (childTagId === candidateParentId) return true
    const descendants = this.getDescendantTagIds(childTagId)
    return descendants.includes(candidateParentId)
  }

  /**
   * Get direct parent tags of a child tag
   */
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

  /**
   * Get direct child/sub tags of a parent tag
   */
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

  /**
   * Get valid candidates that can be added as a parent of childTagId (filtering self, existing parents, and descendants)
   */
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

  /**
   * Add a parent category tag to childTagId with cycle prevention
   */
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
    return rel
  }

  /**
   * Remove a parent category tag from childTagId
   */
  removeParentTag(childTagId: string, parentTagId: string): void {
    this.db.execute(
      `DELETE FROM tag_relations
       WHERE source_tag_id = ? AND target_tag_id = ? AND relation_name = 'parent_category'`,
      [parentTagId, childTagId]
    )
    this.db.execute(`UPDATE tags SET updated_at = ? WHERE id = ?`, [Date.now(), childTagId])
  }

  // Tag Presets (Shortcuts / Macro Tags)
  createTagPreset(params: {
    id?: string
    tag_id: string
    name: string
    icon?: string
    color?: string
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
      preset_values: params.preset_values || {},
      created_at: now,
      updated_at: now,
    }

    this.db.execute(
      `INSERT INTO tag_presets (id, tag_id, name, icon, color, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        preset.id,
        preset.tag_id,
        preset.name,
        preset.icon ?? null,
        preset.color ?? null,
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
          icon: r.icon,
          color: r.color,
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
      `SELECT tp.id, tp.tag_id, tp.name, tp.icon, tp.color, tp.created_at, tp.updated_at, tp.deleted_at,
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
      `SELECT tp.id, tp.tag_id, tp.name, tp.icon, tp.color, tp.created_at, tp.updated_at, tp.deleted_at,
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
      `SELECT tp.id, tp.tag_id, tp.name, tp.icon, tp.color, tp.created_at, tp.updated_at, tp.deleted_at,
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
      `SELECT tp.id, tp.tag_id, tp.name, tp.icon, tp.color, tp.created_at, tp.updated_at, tp.deleted_at,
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
  }

  restoreTagPreset(id: string): void {
    this.db.execute(`UPDATE tag_presets SET deleted_at = NULL WHERE id = ?`, [id])
  }

  clearTrashPresets(): void {
    const trashed = this.listTrashedPresets()
    for (const p of trashed) {
      this.deleteTagPreset(p.id)
    }
  }

  updateTagPreset(
    id: string,
    updates: Partial<Pick<TagPreset, 'name' | 'icon' | 'color' | 'preset_values'>>
  ): TagPreset | null {
    const existing = this.getPreset(id, true)
    if (!existing) return null

    const now = Date.now()
    const newName = updates.name ?? existing.name
    const newIcon = updates.icon !== undefined ? updates.icon : existing.icon
    const newColor = updates.color !== undefined ? updates.color : existing.color
    const newValues = updates.preset_values !== undefined ? updates.preset_values : existing.preset_values

    this.db.execute(
      `UPDATE tag_presets SET name = ?, icon = ?, color = ?, updated_at = ? WHERE id = ?`,
      [newName, newIcon ?? null, newColor ?? null, now, id]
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
    }

    return {
      ...existing,
      name: newName,
      icon: newIcon,
      color: newColor,
      preset_values: newValues,
      updated_at: now,
    }
  }

  deleteTagPreset(id: string): void {
    this.db.execute(`DELETE FROM tag_preset_values WHERE preset_id = ?`, [id])
    this.db.execute(`DELETE FROM tag_presets WHERE id = ?`, [id])
  }
}
