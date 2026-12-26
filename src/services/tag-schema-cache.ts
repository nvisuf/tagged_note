import type { DatabaseAdapter } from '../db/adapter'
import type { Property, Tag, TagProperty, TagPropertyVisibility } from '../types/domain'

export interface EffectiveTagProperty extends TagProperty {
  inheritedFromTagId: string | null
  inheritedFromTagName?: string
}

export interface TagSchemaSnapshot {
  schemaVersion: number
  tags: Tag[]
  ancestorTagIds: Record<string, string[]>
  descendantTagIds: Record<string, string[]>
  effectiveProperties: Record<string, EffectiveTagProperty[]>
}

export interface TagSchemaCacheReader {
  getSchemaVersion(): number
  subscribe(listener: () => void): () => void
  getTag(tagId: string): Tag | undefined
  getAllTags(): Tag[]
  getAncestorTagIds(tagId: string): string[]
  getDescendantTagIds(tagId: string): string[]
  getEffectiveProperties(tagId: string): EffectiveTagProperty[]
  getEffectivePropertiesMap(): Record<string, EffectiveTagProperty[]>
}

interface TagRow {
  id: string
  name: string
  icon: string | null
  color: string | null
  created_at: number
  updated_at: number
  deleted_at: number | null
  aliases: string | null
  description: string | null
  avatar_asset_id: string | null
  banner_asset_id: string | null
  badge_style_json: string | null
  instance_ui_json: string | null
}

interface ParentRelationRow {
  source_tag_id: string
  target_tag_id: string
}

interface TagPropertyLinkRow {
  tag_id: string
  property_id: string
  sort_order: number
  inheritable: number
  visibility: TagPropertyVisibility
}

/**
 * In-memory precomputed cache for global Tag taxonomy DAG and Property Schema inheritance.
 * Loaded once at startup and invalidated/rebuilt only when Tag Manager schema changes.
 */
export class TagSchemaCache implements TagSchemaCacheReader {
  private schemaVersion = 0
  private tagsById = new Map<string, Tag>()
  private ancestorTagIds = new Map<string, string[]>()
  private descendantTagIds = new Map<string, string[]>()
  private effectiveProperties = new Map<string, EffectiveTagProperty[]>()
  private listeners = new Set<() => void>()

  constructor(private db: DatabaseAdapter) {
    this.reload()
  }

  getSchemaVersion(): number {
    return this.schemaVersion
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getTag(tagId: string): Tag | undefined {
    return this.tagsById.get(tagId)
  }

  getAllTags(): Tag[] {
    return Array.from(this.tagsById.values())
  }

  getAncestorTagIds(tagId: string): string[] {
    return this.ancestorTagIds.get(tagId) ?? []
  }

  getDescendantTagIds(tagId: string): string[] {
    return this.descendantTagIds.get(tagId) ?? []
  }

  getEffectiveProperties(tagId: string): EffectiveTagProperty[] {
    return this.effectiveProperties.get(tagId) ?? []
  }

  getEffectivePropertiesMap(): Record<string, EffectiveTagProperty[]> {
    const result: Record<string, EffectiveTagProperty[]> = {}
    for (const [tagId, props] of this.effectiveProperties.entries()) {
      result[tagId] = props
    }
    return result
  }

  getSnapshot(): TagSchemaSnapshot {
    const ancestorTagIds: Record<string, string[]> = {}
    for (const [k, v] of this.ancestorTagIds.entries()) {
      ancestorTagIds[k] = v
    }
    const descendantTagIds: Record<string, string[]> = {}
    for (const [k, v] of this.descendantTagIds.entries()) {
      descendantTagIds[k] = v
    }
    return {
      schemaVersion: this.schemaVersion,
      tags: this.getAllTags(),
      ancestorTagIds,
      descendantTagIds,
      effectiveProperties: this.getEffectivePropertiesMap(),
    }
  }

  reload(): void {
    const tagRows = this.db.query<TagRow>(
      `SELECT id, name, icon, color, created_at, updated_at, deleted_at, aliases,
              description, avatar_asset_id, banner_asset_id, badge_style_json, instance_ui_json
       FROM tags WHERE deleted_at IS NULL ORDER BY name ASC`
    )
    const relRows = this.db.query<ParentRelationRow>(
      `SELECT source_tag_id, target_tag_id
       FROM tag_relations
       WHERE relation_name = 'parent_category'`
    )
    const propRows = this.db.query<Property>(
      `SELECT id, name, type, options_json, created_at, deleted_at
       FROM properties WHERE deleted_at IS NULL`
    )
    const linkRows = this.db.query<TagPropertyLinkRow>(
      `SELECT tag_id, property_id, sort_order, inheritable, visibility
       FROM tag_properties
       ORDER BY sort_order ASC`
    )

    const nextTagsById = new Map<string, Tag>()
    for (const r of tagRows) {
      let aliases: string[] | undefined
      if (r.aliases) {
        try {
          aliases = JSON.parse(r.aliases)
        } catch {
          aliases = []
        }
      }
      nextTagsById.set(r.id, {
        id: r.id,
        name: r.name,
        icon: r.icon ?? undefined,
        color: r.color ?? undefined,
        created_at: r.created_at,
        updated_at: r.updated_at,
        deleted_at: r.deleted_at ?? null,
        aliases,
        description: r.description ?? '',
        avatar_asset_id: r.avatar_asset_id ?? null,
        banner_asset_id: r.banner_asset_id ?? null,
        badge_style_json: r.badge_style_json ?? null,
        instance_ui_json: r.instance_ui_json ?? null,
      })
    }

    const parentsMap = new Map<string, string[]>()
    const childrenMap = new Map<string, string[]>()
    for (const rel of relRows) {
      if (!nextTagsById.has(rel.source_tag_id) || !nextTagsById.has(rel.target_tag_id)) {
        continue
      }
      const pList = parentsMap.get(rel.target_tag_id) || []
      if (!pList.includes(rel.source_tag_id)) {
        pList.push(rel.source_tag_id)
        parentsMap.set(rel.target_tag_id, pList)
      }
      const cList = childrenMap.get(rel.source_tag_id) || []
      if (!cList.includes(rel.target_tag_id)) {
        cList.push(rel.target_tag_id)
        childrenMap.set(rel.source_tag_id, cList)
      }
    }

    // Sort adjacency deterministically by tag name
    for (const list of parentsMap.values()) {
      list.sort((a, b) => (nextTagsById.get(a)?.name ?? a).localeCompare(nextTagsById.get(b)?.name ?? b))
    }
    for (const list of childrenMap.values()) {
      list.sort((a, b) => (nextTagsById.get(a)?.name ?? a).localeCompare(nextTagsById.get(b)?.name ?? b))
    }

    const bfsTraverse = (startId: string, adjacency: Map<string, string[]>): string[] => {
      const visited = new Set<string>([startId])
      const result: string[] = []
      const queue: string[] = [startId]
      while (queue.length > 0) {
        const current = queue.shift()!
        for (const next of adjacency.get(current) || []) {
          if (!visited.has(next)) {
            visited.add(next)
            result.push(next)
            queue.push(next)
          }
        }
      }
      return result
    }

    const nextAncestors = new Map<string, string[]>()
    const nextDescendants = new Map<string, string[]>()
    for (const tagId of nextTagsById.keys()) {
      nextAncestors.set(tagId, bfsTraverse(tagId, parentsMap))
      nextDescendants.set(tagId, bfsTraverse(tagId, childrenMap))
    }

    const propsById = new Map<string, Property>()
    for (const p of propRows) {
      propsById.set(p.id, p)
    }

    const directPropsByTag = new Map<
      string,
      Array<{ prop: Property; sortOrder: number; inheritable: number; visibility: TagPropertyVisibility }>
    >()
    for (const link of linkRows) {
      const prop = propsById.get(link.property_id)
      if (!prop || !nextTagsById.has(link.tag_id)) continue
      const list = directPropsByTag.get(link.tag_id) || []
      list.push({
        prop,
        sortOrder: link.sort_order ?? 0,
        inheritable: link.inheritable ?? 1,
        visibility: link.visibility ?? 'always',
      })
      directPropsByTag.set(link.tag_id, list)
    }
    for (const list of directPropsByTag.values()) {
      list.sort((a, b) => a.sortOrder - b.sortOrder || a.prop.name.localeCompare(b.prop.name))
    }

    const nextEffectiveProps = new Map<string, EffectiveTagProperty[]>()
    for (const tagId of nextTagsById.keys()) {
      const seenPropIds = new Set<string>()
      const resolved: EffectiveTagProperty[] = []

      // 1. Own direct properties first
      for (const { prop, inheritable, visibility } of directPropsByTag.get(tagId) || []) {
        if (!seenPropIds.has(prop.id)) {
          seenPropIds.add(prop.id)
          resolved.push({
            id: prop.id,
            tag_id: tagId,
            name: prop.name,
            type: prop.type,
            options_json: prop.options_json,
            inheritable,
            visibility,
            inheritedFromTagId: null,
          })
        }
      }

      // 2. Ancestor properties in BFS nearest-to-farthest order (respecting inheritable !== 0; TagPresets are NOT inherited)
      for (const ancId of nextAncestors.get(tagId) || []) {
        const ancTag = nextTagsById.get(ancId)
        for (const { prop, inheritable, visibility } of directPropsByTag.get(ancId) || []) {
          if (inheritable === 0) continue
          if (!seenPropIds.has(prop.id)) {
            seenPropIds.add(prop.id)
            resolved.push({
              id: prop.id,
              tag_id: tagId,
              name: prop.name,
              type: prop.type,
              options_json: prop.options_json,
              inheritable,
              visibility,
              inheritedFromTagId: ancId,
              inheritedFromTagName: ancTag?.name,
            })
          }
        }
      }

      nextEffectiveProps.set(tagId, resolved)
    }

    this.tagsById = nextTagsById
    this.ancestorTagIds = nextAncestors
    this.descendantTagIds = nextDescendants
    this.effectiveProperties = nextEffectiveProps
    this.schemaVersion += 1

    for (const listener of this.listeners) {
      listener()
    }
  }
}
