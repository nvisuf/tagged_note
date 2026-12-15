import type { DatabaseAdapter } from '../adapter'
import type { Tag, TagProperty, Property, BlockTagInstance, BlockTagValue, TagRelation, TagPreset, PropertyType } from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'

export class TagRepository {
  constructor(private db: DatabaseAdapter) {}

  private mapTagRow(row: any): Tag {
    let aliases: string[] | undefined
    if (row.aliases) {
      try {
        aliases = JSON.parse(row.aliases)
      } catch {
        aliases = []
      }
    }
    return {
      id: row.id,
      name: row.name,
      icon: row.icon ?? undefined,
      color: row.color ?? undefined,
      created_at: row.created_at,
      updated_at: row.updated_at,
      deleted_at: row.deleted_at ?? null,
      aliases,
    }
  }

  createTag(params: { id: string; name: string; icon?: string; color?: string; aliases?: string[] }): Tag {
    const now = Date.now()
    const tag: Tag = {
      id: params.id,
      name: params.name,
      icon: params.icon,
      color: params.color,
      created_at: now,
      updated_at: now,
      aliases: params.aliases,
    }

    this.db.execute(
      `INSERT INTO tags (id, name, icon, color, created_at, updated_at, aliases) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        tag.id,
        tag.name,
        tag.icon ?? null,
        tag.color ?? null,
        tag.created_at,
        tag.updated_at,
        tag.aliases ? JSON.stringify(tag.aliases) : null,
      ]
    )

    return tag
  }

  getTag(id: string, includeTrashed = false): Tag | null {
    const sql = includeTrashed
      ? `SELECT id, name, icon, color, created_at, updated_at, deleted_at, aliases FROM tags WHERE id = ?`
      : `SELECT id, name, icon, color, created_at, updated_at, deleted_at, aliases FROM tags WHERE id = ? AND deleted_at IS NULL`
    const row = this.db.queryOne<any>(sql, [id])
    return row ? this.mapTagRow(row) : null
  }

  listTags(): Tag[] {
    const rows = this.db.query<any>(
      `SELECT id, name, icon, color, created_at, updated_at, deleted_at, aliases FROM tags WHERE deleted_at IS NULL ORDER BY name ASC`
    )
    return rows.map((r) => this.mapTagRow(r))
  }

  listTrashedTags(): Tag[] {
    const rows = this.db.query<any>(
      `SELECT id, name, icon, color, created_at, updated_at, deleted_at, aliases FROM tags WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    )
    return rows.map((r) => this.mapTagRow(r))
  }

  trashTag(id: string): void {
    this.db.execute(`UPDATE tags SET deleted_at = ? WHERE id = ?`, [Date.now(), id])
  }

  restoreTag(id: string): void {
    this.db.execute(`UPDATE tags SET deleted_at = NULL WHERE id = ?`, [id])
  }

  updateTag(id: string, updates: Partial<Pick<Tag, 'name' | 'icon' | 'color' | 'aliases'>>): Tag | null {
    const existing = this.getTag(id)
    if (!existing) return null

    const now = Date.now()
    const newName = updates.name ?? existing.name
    const newIcon = updates.icon !== undefined ? updates.icon : existing.icon
    const newColor = updates.color !== undefined ? updates.color : existing.color
    const newAliases = updates.aliases !== undefined ? updates.aliases : existing.aliases

    this.db.execute(
      `UPDATE tags SET name = ?, icon = ?, color = ?, aliases = ?, updated_at = ? WHERE id = ?`,
      [newName, newIcon ?? null, newColor ?? null, newAliases ? JSON.stringify(newAliases) : null, now, id]
    )

    return {
      ...existing,
      name: newName,
      icon: newIcon,
      color: newColor,
      aliases: newAliases,
      updated_at: now,
    }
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
        `INSERT OR IGNORE INTO block_tags (block_id, tag_id, instance_id, created_at) VALUES (?, ?, '', ?)`,
        [blockId, tagId, now]
      )
    }
  }

  setBlockTagInstances(blockId: string, instances: BlockTagInstance[]): void {
    this.db.execute(`DELETE FROM block_tags WHERE block_id = ?`, [blockId])
    const now = Date.now()
    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i]
      this.db.execute(
        `INSERT OR IGNORE INTO block_tags (block_id, tag_id, instance_id, preset_id, created_at) VALUES (?, ?, ?, ?, ?)`,
        [blockId, inst.tag_id, inst.instance_id ?? '', inst.preset_id ?? null, inst.created_at ?? now + i]
      )
    }

    // Prune block_tag_values for tag instances that are no longer on this block
    const existingVals = this.db.query<{ tag_id: string; instance_id: string }>(
      `SELECT DISTINCT tag_id, instance_id FROM block_tag_values WHERE block_id = ?`,
      [blockId]
    )
    const activeKeys = new Set(instances.map((inst) => `${inst.tag_id}::${inst.instance_id ?? ''}`))
    for (const row of existingVals) {
      if (!activeKeys.has(`${row.tag_id}::${row.instance_id ?? ''}`)) {
        this.db.execute(
          `DELETE FROM block_tag_values WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
          [blockId, row.tag_id, row.instance_id ?? '']
        )
      }
    }
  }

  updateBlockTagInstancePreset(
    blockId: string,
    tagId: string,
    instanceId: string,
    presetId: string | null
  ): void {
    this.db.execute(
      `UPDATE block_tags SET preset_id = ? WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
      [presetId, blockId, tagId, instanceId]
    )
  }

  getBlockTagInstances(blockId: string): BlockTagInstance[] {
    return this.db.query<BlockTagInstance>(
      `SELECT bt.instance_id, bt.tag_id, bt.preset_id, bt.created_at
       FROM block_tags bt
       JOIN tags t ON bt.tag_id = t.id
       WHERE bt.block_id = ? AND t.deleted_at IS NULL
       ORDER BY bt.created_at ASC, bt.rowid ASC`,
      [blockId]
    )
  }

  getBlockTags(blockId: string): string[] {
    const rows = this.db.query<{ tag_id: string }>(
      `SELECT DISTINCT bt.tag_id FROM block_tags bt
       JOIN tags t ON bt.tag_id = t.id
       WHERE bt.block_id = ? AND t.deleted_at IS NULL`,
      [blockId]
    )
    return rows.map((r) => r.tag_id)
  }

  // Block Tag Property Values
  setBlockTagValue(val: BlockTagValue): void {
    const instanceId = val.instance_id ?? ''
    this.db.execute(
      `INSERT INTO block_tag_values (block_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(block_id, tag_id, instance_id, property_id) DO UPDATE SET
         val_json = excluded.val_json,
         val_num_min = excluded.val_num_min,
         val_num_max = excluded.val_num_max`,
      [
        val.block_id,
        val.tag_id,
        instanceId,
        val.property_id,
        val.val_json,
        val.val_num_min ?? null,
        val.val_num_max ?? null,
      ]
    )
  }

  deleteBlockTagValue(blockId: string, tagId: string, propertyId: string, instanceId: string = ''): void {
    this.db.execute(
      `DELETE FROM block_tag_values WHERE block_id = ? AND tag_id = ? AND instance_id = ? AND property_id = ?`,
      [blockId, tagId, instanceId, propertyId]
    )
  }

  deleteBlockTagInstanceValues(blockId: string, tagId: string, instanceId: string = ''): void {
    this.db.execute(
      `DELETE FROM block_tag_values WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
      [blockId, tagId, instanceId]
    )
  }

  getBlockTagValues(blockId: string, tagId?: string, instanceId?: string): BlockTagValue[] {
    if (tagId && instanceId !== undefined) {
      return this.db.query<BlockTagValue>(
        `SELECT btv.block_id, btv.tag_id, btv.instance_id, btv.property_id, btv.val_json, btv.val_num_min, btv.val_num_max
         FROM block_tag_values btv
         JOIN tags t ON btv.tag_id = t.id
         JOIN properties p ON btv.property_id = p.id
         JOIN tag_properties tp ON btv.tag_id = tp.tag_id AND btv.property_id = tp.property_id
         WHERE btv.block_id = ? AND btv.tag_id = ? AND btv.instance_id = ? AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
        [blockId, tagId, instanceId]
      )
    }
    if (tagId) {
      return this.db.query<BlockTagValue>(
        `SELECT btv.block_id, btv.tag_id, btv.instance_id, btv.property_id, btv.val_json, btv.val_num_min, btv.val_num_max
         FROM block_tag_values btv
         JOIN tags t ON btv.tag_id = t.id
         JOIN properties p ON btv.property_id = p.id
         JOIN tag_properties tp ON btv.tag_id = tp.tag_id AND btv.property_id = tp.property_id
         WHERE btv.block_id = ? AND btv.tag_id = ? AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
        [blockId, tagId]
      )
    }
    return this.db.query<BlockTagValue>(
      `SELECT btv.block_id, btv.tag_id, btv.instance_id, btv.property_id, btv.val_json, btv.val_num_min, btv.val_num_max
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

      // Sync bound block_tag_values for all instances linked to this preset_id
      const boundInstances = this.db.query<{ block_id: string; tag_id: string; instance_id: string }>(
        `SELECT block_id, tag_id, instance_id FROM block_tags WHERE preset_id = ?`,
        [id]
      )
      for (const inst of boundInstances) {
        const instId = inst.instance_id ?? ''
        for (const [propId, val] of Object.entries(newValues)) {
          if (val !== undefined && val !== null && val !== '') {
            this.setBlockTagValue({
              block_id: inst.block_id,
              tag_id: inst.tag_id,
              instance_id: instId,
              property_id: propId,
              val_json: JSON.stringify(val),
              val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
              val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
            })
          }
        }
        // Remove properties that belonged to the old preset and were deleted/emptied,
        // if the block still holds the exact old preset value
        for (const [oldPropId, oldVal] of Object.entries(existing.preset_values || {})) {
          const nextVal = newValues[oldPropId]
          const isRemoved = nextVal === undefined || nextVal === null || nextVal === ''
          if (isRemoved && oldVal !== undefined && oldVal !== null && oldVal !== '') {
            const curRow = this.db.queryOne<{ val_json: string }>(
              `SELECT val_json FROM block_tag_values
               WHERE block_id = ? AND tag_id = ? AND instance_id = ? AND property_id = ?`,
              [inst.block_id, inst.tag_id, instId, oldPropId]
            )
            if (curRow && curRow.val_json === JSON.stringify(oldVal)) {
              this.deleteBlockTagValue(inst.block_id, inst.tag_id, oldPropId, instId)
            }
          }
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
    this.db.execute(`UPDATE block_tags SET preset_id = NULL WHERE preset_id = ?`, [id])
    this.db.execute(`DELETE FROM tag_preset_values WHERE preset_id = ?`, [id])
    this.db.execute(`DELETE FROM tag_presets WHERE id = ?`, [id])
  }

  // --- Tag & Preset Dynamic Evolution (Merge & Promote) ---

  /**
   * Scenario A: Tag -> Tag merge.
   * Completely merges sourceTagId into targetTagId:
   * 1. Copies all properties to targetTag if missing
   * 2. Migrates block_tags (deduped)
   * 3. Migrates block_tag_values
   * 4. Re-binds tag_relations (deduped, self-loops removed)
   * 5. Migrates tag_presets
   * 6. Adds sourceTag.name to targetTag.aliases
   * 7. Deletes sourceTag
   */
  mergeTags(sourceTagId: string, targetTagId: string): void {
    if (sourceTagId === targetTagId) {
      throw new Error('无法合并相同标签')
    }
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

    // 2. Migrate block_tags:
    // For blocks that already have targetTagId, delete sourceTagId entry
    this.db.execute(
      `DELETE FROM block_tags
       WHERE tag_id = ? AND block_id IN (
         SELECT block_id FROM block_tags WHERE tag_id = ?
       )`,
      [sourceTagId, targetTagId]
    )
    // For remaining blocks, update sourceTagId -> targetTagId
    this.db.execute(
      `UPDATE block_tags SET tag_id = ? WHERE tag_id = ?`,
      [targetTagId, sourceTagId]
    )

    // 3. Migrate block_tag_values:
    // If targetTagId already has a value for this (block_id, instance_id, property_id), delete the source one
    this.db.execute(
      `DELETE FROM block_tag_values
       WHERE tag_id = ? AND (block_id, instance_id, property_id) IN (
         SELECT block_id, instance_id, property_id FROM block_tag_values WHERE tag_id = ?
       )`,
      [sourceTagId, targetTagId]
    )
    // Update remaining source block_tag_values to targetTagId
    this.db.execute(
      `UPDATE block_tag_values SET tag_id = ? WHERE tag_id = ?`,
      [targetTagId, sourceTagId]
    )

    // 4. Migrate tag_relations:
    // Delete self-relations between sourceTagId and targetTagId
    this.db.execute(
      `DELETE FROM tag_relations
       WHERE (source_tag_id = ? AND target_tag_id = ?)
          OR (source_tag_id = ? AND target_tag_id = ?)`,
      [sourceTagId, targetTagId, targetTagId, sourceTagId]
    )
    // Update source_tag_id where it was sourceTagId
    this.db.execute(
      `UPDATE tag_relations SET source_tag_id = ? WHERE source_tag_id = ?`,
      [targetTagId, sourceTagId]
    )
    // Update target_tag_id where it was sourceTagId
    this.db.execute(
      `UPDATE tag_relations SET target_tag_id = ? WHERE target_tag_id = ?`,
      [targetTagId, sourceTagId]
    )
    // Deduplicate any duplicate relations
    this.db.execute(
      `DELETE FROM tag_relations WHERE rowid NOT IN (
         SELECT MIN(rowid) FROM tag_relations
         GROUP BY source_tag_id, target_tag_id, relation_name
       )`
    )

    // 5. Migrate tag_presets:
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
  }

  /**
   * Scenario B: Tag -> Preset demotion.
   * Demotes an independent tag into a shortcut preset under targetTagId:
   * 1. Creates a preset under targetTagId
   * 2. Replaces sourceTagId on blocks with targetTagId & writes preset values
   * 3. Deletes sourceTagId
   */
  demoteTagToPreset(
    sourceTagId: string,
    targetTagId: string,
    params?: { preset_name?: string; preset_values?: Record<string, any> }
  ): TagPreset {
    if (sourceTagId === targetTagId) {
      throw new Error('无法将标签收编为自身的预设')
    }
    const sourceTag = this.getTag(sourceTagId, true)
    const targetTag = this.getTag(targetTagId, true)
    if (!sourceTag) throw new Error(`源标签不存在: ${sourceTagId}`)
    if (!targetTag) throw new Error(`目标标签不存在: ${targetTagId}`)

    const presetName = params?.preset_name?.trim() || sourceTag.name
    const presetValues = params?.preset_values || {}

    // 1. Create Preset under targetTag
    const preset = this.createTagPreset({
      tag_id: targetTagId,
      name: presetName,
      icon: sourceTag.icon || '⚡',
      color: sourceTag.color || '#f59e0b',
      preset_values: presetValues,
    })

    // 2. Find all tag instances on blocks tagged with sourceTag
    const blockRows = this.db.query<{ block_id: string; instance_id: string }>(
      `SELECT block_id, instance_id FROM block_tags WHERE tag_id = ?`,
      [sourceTagId]
    )

    // 3. Migrate each instance to targetTag with preset_id bound and apply preset values
    for (const { block_id, instance_id } of blockRows) {
      const srcInstId = instance_id ?? ''
      const hasCollision = this.db.queryOne<any>(
        `SELECT 1 FROM block_tags WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
        [block_id, targetTagId, srcInstId]
      )
      let targetInstanceId = srcInstId
      if (hasCollision) {
        targetInstanceId = `ti_demote_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
        this.db.execute(
          `INSERT INTO block_tags (block_id, tag_id, instance_id, preset_id, created_at) VALUES (?, ?, ?, ?, ?)`,
          [block_id, targetTagId, targetInstanceId, preset.id, Date.now()]
        )
        this.db.execute(
          `DELETE FROM block_tags WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
          [block_id, sourceTagId, srcInstId]
        )
      } else {
        this.db.execute(
          `UPDATE block_tags SET tag_id = ?, preset_id = ? WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
          [targetTagId, preset.id, block_id, sourceTagId, srcInstId]
        )
      }

      // Write preset_values to block_tag_values for targetTag
      for (const [propId, val] of Object.entries(presetValues)) {
        if (val !== undefined && val !== null && val !== '') {
          this.setBlockTagValue({
            block_id,
            tag_id: targetTagId,
            instance_id: targetInstanceId,
            property_id: propId,
            val_json: JSON.stringify(val),
            val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
            val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
          })
        }
      }

      // Also migrate any existing properties that were on sourceTag if not overridden by presetValues
      const existingSourceValues = this.db.query<any>(
        `SELECT property_id, val_json, val_num_min, val_num_max FROM block_tag_values
         WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
        [block_id, sourceTagId, srcInstId]
      )
      for (const sv of existingSourceValues) {
        if (!(sv.property_id in presetValues)) {
          this.db.execute(
            `INSERT OR IGNORE INTO block_tag_values (block_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [block_id, targetTagId, targetInstanceId, sv.property_id, sv.val_json, sv.val_num_min, sv.val_num_max]
          )
        }
      }
      this.db.execute(
        `DELETE FROM block_tag_values WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
        [block_id, sourceTagId, srcInstId]
      )
    }

    // 4. Clean up sourceTag relations & presets
    this.db.execute(`DELETE FROM tag_relations WHERE source_tag_id = ? OR target_tag_id = ?`, [sourceTagId, sourceTagId])
    this.db.execute(`UPDATE block_tags SET preset_id = NULL WHERE preset_id IN (SELECT id FROM tag_presets WHERE tag_id = ?)`, [sourceTagId])
    this.db.execute(`DELETE FROM tag_presets WHERE tag_id = ?`, [sourceTagId])

    // 5. Delete sourceTag
    this.db.execute(`DELETE FROM tags WHERE id = ?`, [sourceTagId])
    this.db.execute(`UPDATE tags SET updated_at = ? WHERE id = ?`, [Date.now(), targetTagId])

    return preset
  }

  /**
   * Scenario C: Preset -> Tag promotion.
   * Promotes a preset into an independent first-class Tag:
   * 1. Creates independent Tag C
   * 2. Inherits parent tag's property configurations
   * 3. Batch migrates blocks matching this preset's features to Tag C
   * 4. Destroys the original preset
   * 5. Establishes 【形态】 and taxonomy relation with parent tag
   */
  promotePresetToTag(
    presetId: string,
    options?: { newTagName?: string; newTagIcon?: string; newTagColor?: string }
  ): Tag {
    const preset = this.getPreset(presetId)
    if (!preset) throw new Error(`预设不存在: ${presetId}`)
    const parentTag = this.getTag(preset.tag_id, true)
    if (!parentTag) throw new Error(`母标签不存在: ${preset.tag_id}`)

    const newTagId = `tag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const newTagName = options?.newTagName?.trim() || preset.name
    const newTagIcon = options?.newTagIcon || preset.icon || parentTag.icon || '🏷️'
    const newTagColor = options?.newTagColor || preset.color || parentTag.color || '#3b82f6'

    // 1. Create independent Tag C
    const newTag = this.createTag({
      id: newTagId,
      name: newTagName,
      icon: newTagIcon,
      color: newTagColor,
    })

    // 2. Inherit parent tag's properties
    const parentProps = this.getTagProperties(parentTag.id)
    for (const prop of parentProps) {
      this.attachPropertyToTag(newTagId, prop.id)
    }

    // 3. Find and upgrade blocks:
    const presetEntries = Object.entries(preset.preset_values || {})

    // 3a. Explicitly bound instances via block_tags.preset_id
    const boundRows = this.db.query<{ block_id: string; instance_id: string }>(
      `SELECT block_id, instance_id FROM block_tags WHERE preset_id = ?`,
      [presetId]
    )
    const upgradedBlockIds = new Set<string>()
    for (const { block_id, instance_id } of boundRows) {
      const srcInstId = instance_id ?? ''
      upgradedBlockIds.add(block_id)

      const hasCollision = this.db.queryOne<any>(
        `SELECT 1 FROM block_tags WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
        [block_id, newTagId, srcInstId]
      )
      let targetInstId = srcInstId
      if (hasCollision) {
        targetInstId = `ti_promote_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
        this.db.execute(
          `INSERT INTO block_tags (block_id, tag_id, instance_id, preset_id, created_at) VALUES (?, ?, ?, NULL, ?)`,
          [block_id, newTagId, targetInstId, Date.now()]
        )
        this.db.execute(
          `DELETE FROM block_tags WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
          [block_id, parentTag.id, srcInstId]
        )
      } else {
        this.db.execute(
          `UPDATE block_tags SET tag_id = ?, preset_id = NULL WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
          [newTagId, block_id, parentTag.id, srcInstId]
        )
      }

      // Migrate existing property values on this instance to newTagId
      const existingVals = this.db.query<any>(
        `SELECT property_id, val_json, val_num_min, val_num_max FROM block_tag_values
         WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
        [block_id, parentTag.id, srcInstId]
      )
      for (const ev of existingVals) {
        this.db.execute(
          `INSERT OR IGNORE INTO block_tag_values (block_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [block_id, newTagId, targetInstId, ev.property_id, ev.val_json, ev.val_num_min, ev.val_num_max]
        )
      }
      this.db.execute(
        `DELETE FROM block_tag_values WHERE block_id = ? AND tag_id = ? AND instance_id = ?`,
        [block_id, parentTag.id, srcInstId]
      )

      // Ensure presetEntries are written onto newTagId
      for (const [propId, val] of presetEntries) {
        if (val !== undefined && val !== null && val !== '') {
          this.setBlockTagValue({
            block_id,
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

    // 3b. Legacy fallback: find blocks matching preset attributes without explicit preset_id
    let matchingBlockIds: string[] = []
    if (presetEntries.length > 0) {
      let sql = `
        SELECT DISTINCT bt.block_id FROM block_tags bt
        WHERE bt.tag_id = ?
      `
      const args: any[] = [parentTag.id]
      for (const [propId, val] of presetEntries) {
        if (val === undefined || val === null || val === '') continue
        const valStr = JSON.stringify(val)
        const rawStr = String(val)
        sql += ` AND EXISTS (
          SELECT 1 FROM block_tag_values btv
          WHERE btv.block_id = bt.block_id AND btv.tag_id = ? AND btv.property_id = ?
          AND (btv.val_json = ? OR btv.val_json LIKE ?)
        )`
        args.push(parentTag.id, propId, valStr, `%${rawStr}%`)
      }
      matchingBlockIds = this.db.query<{ block_id: string }>(sql, args).map((r) => r.block_id)
    } else {
      const refRows = this.db.query<{ block_id: string }>(
        `SELECT DISTINCT block_id FROM block_tag_values WHERE val_json LIKE ?`,
        [`%"preset_id":"${presetId}"%`]
      )
      matchingBlockIds = refRows.map((r) => r.block_id)
    }

    for (const blockId of matchingBlockIds) {
      if (upgradedBlockIds.has(blockId)) continue
      this.db.execute(
        `INSERT OR IGNORE INTO block_tags (block_id, tag_id, created_at) VALUES (?, ?, ?)`,
        [blockId, newTagId, Date.now()]
      )
      for (const [propId, val] of presetEntries) {
        if (val !== undefined && val !== null && val !== '') {
          this.setBlockTagValue({
            block_id: blockId,
            tag_id: newTagId,
            property_id: propId,
            val_json: JSON.stringify(val),
          })
        }
      }
    }

    // 4. Destroy the original preset
    this.deleteTagPreset(presetId)

    // 5. Establish relations:
    // (a) Graph relation: 形态 (branch/form)
    this.createTagRelation({
      id: `rel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      source_tag_id: parentTag.id,
      relation_name: '形态',
      target_tag_id: newTagId,
      inverse_name: '母体',
      is_bidirectional: false,
    })
    // (b) Taxonomy hierarchy: newTag belongs to parentTag
    this.addParentTag(newTagId, parentTag.id)

    this.db.execute(`UPDATE tags SET updated_at = ? WHERE id = ?`, [Date.now(), parentTag.id])
    return newTag
  }
}
