import type { Tag } from '../types/domain'
import type {
  EffectiveTagProperty,
  TagSchemaCacheReader,
  TagSchemaSnapshot,
} from './tag-schema-cache'

export class RemoteTagSchemaCache implements TagSchemaCacheReader {
  private schemaVersion = 0
  private tagsById = new Map<string, Tag>()
  private ancestorTagIds = new Map<string, string[]>()
  private descendantTagIds = new Map<string, string[]>()
  private effectiveProperties = new Map<string, EffectiveTagProperty[]>()
  private listeners = new Set<() => void>()

  constructor(private fetchSnapshot: () => Promise<TagSchemaSnapshot>) {}

  async reload(): Promise<void> {
    const snapshot = await this.fetchSnapshot()
    this.applySnapshot(snapshot)
  }

  applySnapshot(snapshot: TagSchemaSnapshot): void {
    this.schemaVersion = snapshot.schemaVersion
    this.tagsById = new Map(snapshot.tags.map((t) => [t.id, t]))
    this.ancestorTagIds = new Map(Object.entries(snapshot.ancestorTagIds))
    this.descendantTagIds = new Map(Object.entries(snapshot.descendantTagIds))
    this.effectiveProperties = new Map(Object.entries(snapshot.effectiveProperties))
    for (const listener of this.listeners) {
      listener()
    }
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
    for (const [k, v] of this.effectiveProperties.entries()) {
      result[k] = v
    }
    return result
  }
}
