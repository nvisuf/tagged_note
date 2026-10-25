import type { DatabaseAdapter } from '../adapter'
import type { Tag, TagProperty, BlockTagValue, TagRelation, PropertyType } from '../../types/domain'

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

  getTag(id: string): Tag | null {
    return this.db.queryOne<Tag>(
      `SELECT id, name, icon, color, created_at, updated_at FROM tags WHERE id = ?`,
      [id]
    )
  }

  listTags(): Tag[] {
    return this.db.query<Tag>(
      `SELECT id, name, icon, color, created_at, updated_at FROM tags ORDER BY name ASC`
    )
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
    this.db.execute(`DELETE FROM tags WHERE id = ?`, [id])
  }

  // Tag Properties
  addTagProperty(params: { id: string; tag_id: string; name: string; type: PropertyType; options_json?: string }): TagProperty {
    const prop: TagProperty = {
      id: params.id,
      tag_id: params.tag_id,
      name: params.name,
      type: params.type,
      options_json: params.options_json,
    }

    this.db.execute(
      `INSERT INTO tag_properties (id, tag_id, name, type, options_json) VALUES (?, ?, ?, ?, ?)`,
      [prop.id, prop.tag_id, prop.name, prop.type, prop.options_json ?? null]
    )

    return prop
  }

  getTagProperties(tagId: string): TagProperty[] {
    return this.db.query<TagProperty>(
      `SELECT id, tag_id, name, type, options_json FROM tag_properties WHERE tag_id = ?`,
      [tagId]
    )
  }

  updateTagProperty(id: string, updates: Partial<Pick<TagProperty, 'name' | 'type' | 'options_json'>>): TagProperty | null {
    const existing = this.db.queryOne<TagProperty>(
      `SELECT id, tag_id, name, type, options_json FROM tag_properties WHERE id = ?`,
      [id]
    )
    if (!existing) return null

    const newName = updates.name ?? existing.name
    const newType = updates.type ?? existing.type
    const newOptions = updates.options_json !== undefined ? updates.options_json : existing.options_json

    this.db.execute(
      `UPDATE tag_properties SET name = ?, type = ?, options_json = ? WHERE id = ?`,
      [newName, newType, newOptions ?? null, id]
    )

    return { ...existing, name: newName, type: newType, options_json: newOptions }
  }

  deleteTagProperty(id: string): void {
    this.db.execute(`DELETE FROM block_tag_values WHERE property_id = ?`, [id])
    this.db.execute(`DELETE FROM tag_properties WHERE id = ?`, [id])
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
      `SELECT tag_id FROM block_tags WHERE block_id = ?`,
      [blockId]
    )
    return rows.map(r => r.tag_id)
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

  getBlockTagValues(blockId: string, tagId?: string): BlockTagValue[] {
    if (tagId) {
      return this.db.query<BlockTagValue>(
        `SELECT block_id, tag_id, property_id, val_json, val_num_min, val_num_max
         FROM block_tag_values WHERE block_id = ? AND tag_id = ?`,
        [blockId, tagId]
      )
    }
    return this.db.query<BlockTagValue>(
      `SELECT block_id, tag_id, property_id, val_json, val_num_min, val_num_max
       FROM block_tag_values WHERE block_id = ?`,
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
    // 1. Forward relations where tag is source
    const forward = this.db.query<any>(
      `SELECT id, source_tag_id, relation_name, target_tag_id, inverse_name, is_bidirectional, notes
       FROM tag_relations WHERE source_tag_id = ?`,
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

    // 2. Reverse relations where tag is target and inverse_name is defined OR is_bidirectional is true
    const reverse = this.db.query<any>(
      `SELECT id, source_tag_id, relation_name, target_tag_id, inverse_name, is_bidirectional, notes
       FROM tag_relations WHERE target_tag_id = ?`,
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
}
