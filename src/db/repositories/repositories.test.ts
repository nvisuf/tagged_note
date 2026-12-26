import { describe, it, expect, beforeEach } from 'vitest'
import { createSqliteAdapter, type DatabaseAdapter } from '../sqlite-adapter'
import { DocumentRepository } from './document-repo'
import { BlockRepository } from './block-repo'
import { TagRepository } from './tag-repo'
import { QueryRepository } from './query-repo'

describe('SQLite Repositories Integration', () => {
  let db: DatabaseAdapter
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let tagRepo: TagRepository
  let queryRepo: QueryRepository

  beforeEach(async () => {
    db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    tagRepo = new TagRepository(db)
    queryRepo = new QueryRepository(db)
  })

  it('performs CRUD on Documents', () => {
    const doc = docRepo.createDocument({ id: 'doc_1', title: 'DMC3 笔记' })
    expect(doc.title).toBe('DMC3 笔记')

    const retrieved = docRepo.getDocument('doc_1')
    expect(retrieved?.id).toBe('doc_1')

    const list = docRepo.listDocuments()
    expect(list.length).toBe(1)

    // Soft delete to trash
    docRepo.trashDocument('doc_1')
    expect(docRepo.getDocument('doc_1')).toBeNull()
    expect(docRepo.getDocument('doc_1', true)?.id).toBe('doc_1')
    expect(docRepo.listDocuments().length).toBe(0)
    expect(docRepo.listTrashedDocuments().length).toBe(1)

    // Restore from trash
    docRepo.restoreDocument('doc_1')
    expect(docRepo.getDocument('doc_1')?.id).toBe('doc_1')
    expect(docRepo.listDocuments().length).toBe(1)
    expect(docRepo.listTrashedDocuments().length).toBe(0)

    // Hard delete
    docRepo.deleteDocument('doc_1')
    expect(docRepo.getDocument('doc_1', true)).toBeNull()
  })

  it('performs CRUD and ordering on Blocks', () => {
    docRepo.createDocument({ id: 'doc_1', title: 'DMC3 笔记' })

    blockRepo.createBlock({
      id: 'b1',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{"text":"First"}',
      content_text: 'First line',
      sort_order: 'a0',
    })

    blockRepo.createBlock({
      id: 'b2',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{"text":"Second"}',
      content_text: 'Second line',
      sort_order: 'a1',
    })

    const blocks = blockRepo.getBlocksByDocument('doc_1')
    expect(blocks.map(b => b.id)).toEqual(['b1', 'b2'])

    // Update block
    blockRepo.updateBlock('b1', { content_text: 'First line edited' })
    expect(blockRepo.getBlock('b1')?.content_text).toBe('First line edited')
  })

  it('manages Tags, Properties and BlockTagValues with numerical range query', () => {
    docRepo.createDocument({ id: 'doc_1', title: 'DMC3 笔记' })
    blockRepo.createBlock({
      id: 'b_vergil',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{"text":"Vergil"}',
      content_text: '维吉尔 28岁',
      sort_order: 'a0',
    })

    // Create Tag
    const tag = tagRepo.createTag({ id: 'tag_person', name: '人物', icon: '👤' })
    expect(tag.id).toBe('tag_person')

    // Add Property: age (number/range)
    const prop = tagRepo.addTagProperty({
      id: 'prop_age',
      tag_id: 'tag_person',
      name: '年龄',
      type: 'range',
    })
    expect(prop.name).toBe('年龄')

    // Attach Tag to Block
    tagRepo.setBlockTags('b_vergil', ['tag_person'])
    expect(tagRepo.getBlockTags('b_vergil')).toEqual(['tag_person'])

    // Set Property Value: age 28
    tagRepo.setBlockTagValue({
      block_id: 'b_vergil',
      tag_id: 'tag_person',
      property_id: 'prop_age',
      val_json: JSON.stringify({ type: 'exact', value: 28 }),
      val_num_min: 28,
      val_num_max: 28,
    })

    // Query: search people between age 25 and 45
    const matched = queryRepo.queryBlocksByTagAndProperty({
      tag_id: 'tag_person',
      property_id: 'prop_age',
      num_min: 25,
      num_max: 45,
    })
    expect(matched.length).toBe(1)
    expect(matched[0].id).toBe('b_vergil')

    // Query: search people age > 50 (should be empty)
    const emptyMatch = queryRepo.queryBlocksByTagAndProperty({
      tag_id: 'tag_person',
      property_id: 'prop_age',
      num_min: 50,
      num_max: 60,
    })
    expect(emptyMatch.length).toBe(0)
  })

  it('manages Tag Relations', () => {
    tagRepo.createTag({ id: 'tag_vergil', name: '维吉尔' })
    tagRepo.createTag({ id: 'tag_dante', name: '但丁' })

    tagRepo.createTagRelation({
      id: 'rel_1',
      source_tag_id: 'tag_vergil',
      relation_name: '弟弟',
      target_tag_id: 'tag_dante',
      inverse_name: '哥哥',
      is_bidirectional: false,
    })

    const relsFromVergil = tagRepo.getTagRelations('tag_vergil')
    expect(relsFromVergil.length).toBe(1)
    expect(relsFromVergil[0].relation_name).toBe('弟弟')
    expect(relsFromVergil[0].target_tag_id).toBe('tag_dante')

    // Query reverse relations for Dante
    const relsForDante = tagRepo.getTagRelations('tag_dante')
    expect(relsForDante.length).toBe(1)
    expect(relsForDante[0].relation_name).toBe('哥哥')
  })

  it('triggers onPersist on mutation and can restore state from exported binary', async () => {
    let persistedBytes: Uint8Array | null = null
    const adapter = await createSqliteAdapter({
      inMemory: true,
      onPersist: (data) => {
        persistedBytes = data
      },
    })

    const customTagRepo = new TagRepository(adapter)
    customTagRepo.createTag({
      id: 'tag_persistent',
      name: '持久化标签',
      icon: '💾',
      color: '#10b981',
    })

    // Force flush
    if ('persistNow' in adapter) {
      (adapter as any).persistNow()
    }

    expect(persistedBytes).not.toBeNull()
    expect(persistedBytes!.length).toBeGreaterThan(0)

    // Re-hydrate a completely new database from the persisted bytes
    const restoredAdapter = await createSqliteAdapter({
      initialData: persistedBytes!,
    })
    const restoredTagRepo = new TagRepository(restoredAdapter)
    const restoredTag = restoredTagRepo.getTag('tag_persistent')

    expect(restoredTag).not.toBeNull()
    expect(restoredTag?.name).toBe('持久化标签')
  })

  it('supports reusable properties across multiple tags with cross-tag querying and unlinking', () => {
    // 1. Create two tags
    tagRepo.createTag({ id: 'tag_vergil', name: '维吉尔' })
    tagRepo.createTag({ id: 'tag_dante', name: '但丁' })

    // 2. Create a global property "武器"
    const weaponProp = tagRepo.createProperty({
      id: 'prop_weapon',
      name: '武器',
      type: 'text',
    })
    expect(weaponProp.name).toBe('武器')

    // 3. Attach "武器" to both tags
    tagRepo.attachPropertyToTag('tag_vergil', weaponProp.id)
    tagRepo.attachPropertyToTag('tag_dante', weaponProp.id)

    const vergilProps = tagRepo.getTagProperties('tag_vergil')
    const danteProps = tagRepo.getTagProperties('tag_dante')
    expect(vergilProps.some(p => p.id === 'prop_weapon' && p.name === '武器')).toBe(true)
    expect(danteProps.some(p => p.id === 'prop_weapon' && p.name === '武器')).toBe(true)

    // 4. Create blocks for both characters
    docRepo.createDocument({ id: 'doc_1', title: '角色库' })
    blockRepo.createBlock({
      id: 'b_v',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{"text":"Vergil"}',
      content_text: '维吉尔装备阎魔刀',
      sort_order: 'a0',
    })
    blockRepo.createBlock({
      id: 'b_d',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{"text":"Dante"}',
      content_text: '但丁装备叛逆之刃',
      sort_order: 'a1',
    })

    tagRepo.setBlockTags('b_v', ['tag_vergil'])
    tagRepo.setBlockTags('b_d', ['tag_dante'])

    // Store property values using the same property_id
    tagRepo.setBlockTagValue({
      block_id: 'b_v',
      tag_id: 'tag_vergil',
      property_id: weaponProp.id,
      val_json: JSON.stringify({ type: 'text', value: '阎魔刀' }),
    })
    tagRepo.setBlockTagValue({
      block_id: 'b_d',
      tag_id: 'tag_dante',
      property_id: weaponProp.id,
      val_json: JSON.stringify({ type: 'text', value: '叛逆之刃' }),
    })

    // 5. Query by property across ALL tags (cross-tag querying)
    const allWeaponBlocks = queryRepo.queryBlocksByTagAndProperty({
      property_id: weaponProp.id,
    })
    expect(allWeaponBlocks.length).toBe(2)
    expect(allWeaponBlocks.map(b => b.id).sort()).toEqual(['b_d', 'b_v'])

    // Query with text matching across tags
    const danteWeaponMatch = queryRepo.queryBlocksByTagAndProperty({
      property_id: weaponProp.id,
      text_match: '叛逆',
    })
    expect(danteWeaponMatch.length).toBe(1)
    expect(danteWeaponMatch[0].id).toBe('b_d')

    // 6. Global schema update affects all tags using this property
    tagRepo.updateTagProperty(weaponProp.id, { name: '专属装备' })
    expect(tagRepo.getTagProperties('tag_vergil')[0].name).toBe('专属装备')
    expect(tagRepo.getTagProperties('tag_dante')[0].name).toBe('专属装备')

    // 7. Unlink property from Dante only
    tagRepo.detachPropertyFromTag('tag_dante', weaponProp.id)
    expect(tagRepo.getTagProperties('tag_dante').some(p => p.id === weaponProp.id)).toBe(false)
    // Vergil still has the property
    expect(tagRepo.getTagProperties('tag_vergil').some(p => p.id === weaponProp.id)).toBe(true)
    // Property still exists in global library
    expect(tagRepo.listAllProperties().some(p => p.id === weaponProp.id)).toBe(true)
  })

  it('migrates legacy single-tag tag_properties schema cleanly on startup', async () => {
    // Construct a legacy database in raw sql.js
    const initSqlJs = (await import('sql.js')).default
    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()

    // Create legacy table structure
    rawDb.run(`
      CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER, updated_at INTEGER);
      INSERT INTO tags VALUES ('tag_v', '维吉尔', 100, 100);

      CREATE TABLE tag_properties (
        id TEXT PRIMARY KEY,
        tag_id TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        options_json TEXT
      );
      INSERT INTO tag_properties VALUES ('prop_old', 'tag_v', '旧武器', 'text', NULL);
    `)

    const legacyData = rawDb.export()
    rawDb.close()

    // Pass legacyData into createSqliteAdapter
    const adapter = await createSqliteAdapter({ initialData: legacyData })
    const migTagRepo = new TagRepository(adapter)

    // Verify properties table was populated
    const props = migTagRepo.listAllProperties()
    expect(props.some(p => p.id === 'prop_old' && p.name === '旧武器')).toBe(true)

    // Verify tag_properties now has tag_id and property_id
    const vergilProps = migTagRepo.getTagProperties('tag_v')
    expect(vergilProps.length).toBe(1)
    expect(vergilProps[0].id).toBe('prop_old')
    expect(vergilProps[0].name).toBe('旧武器')
  })

  it('migrates legacy block_tag_values referencing tag_properties to properties without foreign key mismatch', async () => {
    const initSqlJs = (await import('sql.js')).default
    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()

    rawDb.run(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE blocks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        parent_block_id TEXT,
        type TEXT NOT NULL DEFAULT 'paragraph',
        content_json TEXT NOT NULL,
        content_text TEXT NOT NULL,
        sort_order TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
      );
      CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER, updated_at INTEGER);
      CREATE TABLE tag_properties (
        id TEXT PRIMARY KEY,
        tag_id TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        options_json TEXT
      );
      CREATE TABLE block_tag_values (
        block_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        property_id TEXT NOT NULL,
        val_json TEXT NOT NULL,
        val_num_min REAL,
        val_num_max REAL,
        PRIMARY KEY (block_id, tag_id, property_id),
        FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
        FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
        FOREIGN KEY(property_id) REFERENCES tag_properties(id) ON DELETE CASCADE
      );

      INSERT INTO documents VALUES ('doc_1', 'Test Trash', 100, 100, 100);
      INSERT INTO blocks VALUES ('b_1', 'doc_1', NULL, 'paragraph', '{}', 'test', '0', 100, 100);
      INSERT INTO tags VALUES ('tag_v', '维吉尔', 100, 100);
      INSERT INTO tag_properties VALUES ('prop_old', 'tag_v', '旧武器', 'text', NULL);
      INSERT INTO block_tag_values VALUES ('b_1', 'tag_v', 'prop_old', '{"type":"text","value":"阎魔刀"}', NULL, NULL);
    `)

    const legacyData = rawDb.export()
    rawDb.close()

    const adapter = await createSqliteAdapter({ initialData: legacyData })
    const docRepo = new DocumentRepository(adapter)

    // Attempting to clear trash documents should NOT throw foreign key mismatch
    expect(() => docRepo.clearTrashDocuments()).not.toThrow()
    expect(docRepo.getDocument('doc_1')).toBeNull()
  })

  it('performs CRUD on Tag Presets (shortcut tags) and cascades on tag delete', () => {
    tagRepo.createTag({ id: 'tag_v', name: '维吉尔', icon: '🗡️' })
    tagRepo.createProperty({ id: 'prop_franchise', name: '代数', type: 'select' })
    tagRepo.attachPropertyToTag('tag_v', 'prop_franchise')

    // Create preset 3v
    const preset = tagRepo.createTagPreset({
      id: 'preset_3v',
      tag_id: 'tag_v',
      name: '3v',
      icon: '⚡',
      preset_values: { prop_franchise: 'dmc3' },
    })

    expect(preset.name).toBe('3v')
    expect(preset.preset_values).toEqual({ prop_franchise: 'dmc3' })

    // Retrieve presets for tag_v
    const presets = tagRepo.getTagPresets('tag_v')
    expect(presets.length).toBe(1)
    expect(presets[0].id).toBe('preset_3v')
    expect(presets[0].name).toBe('3v')

    // Update preset
    const updated = tagRepo.updateTagPreset('preset_3v', {
      name: '3v-special',
      preset_values: { prop_franchise: 'dmc3-se' },
    })
    expect(updated?.name).toBe('3v-special')
    expect(updated?.preset_values).toEqual({ prop_franchise: 'dmc3-se' })

    // listAllPresets
    const all = tagRepo.listAllPresets()
    expect(all.length).toBe(1)

    // Query blocks by preset
    docRepo.createDocument({ id: 'doc_preset', title: '测试文档' })
    blockRepo.createBlock({
      id: 'block_with_preset',
      document_id: 'doc_preset',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '维吉尔在DMC3特别版登场',
      sort_order: 'b0',
    })
    tagRepo.setBlockTags('block_with_preset', ['tag_v'])
    tagRepo.setBlockTagValue({
      block_id: 'block_with_preset',
      tag_id: 'tag_v',
      property_id: 'prop_franchise',
      val_json: JSON.stringify('dmc3-se'),
    })

    const presetMatches = queryRepo.queryBlocksByPreset(updated!)
    expect(presetMatches.length).toBe(1)
    expect(presetMatches[0].id).toBe('block_with_preset')

    // Deleting the host tag should cascade delete the preset
    tagRepo.deleteTag('tag_v')
    expect(tagRepo.getTagPresets('tag_v').length).toBe(0)
    expect(tagRepo.getPreset('preset_3v')).toBeNull()
  })

  it('cascades property deletion and detachment into tag presets to prevent ghost properties', () => {
    tagRepo.createTag({ id: 'tag_dante', name: '但丁', icon: '🍕' })
    tagRepo.createProperty({ id: 'prop_style', name: '风格', type: 'select' })
    tagRepo.createProperty({ id: 'prop_weapon', name: '武器', type: 'text' })
    tagRepo.attachPropertyToTag('tag_dante', 'prop_style')
    tagRepo.attachPropertyToTag('tag_dante', 'prop_weapon')

    tagRepo.createTagPreset({
      id: 'preset_swordmaster',
      tag_id: 'tag_dante',
      name: '剑圣但丁',
      preset_values: {
        prop_style: 'swordmaster',
        prop_weapon: 'rebellion',
      },
    })

    const initial = tagRepo.getPreset('preset_swordmaster')
    expect(initial?.preset_values).toEqual({
      prop_style: 'swordmaster',
      prop_weapon: 'rebellion',
    })

    // Detach prop_style from tag_dante
    tagRepo.detachPropertyFromTag('tag_dante', 'prop_style')
    const afterDetach = tagRepo.getPreset('preset_swordmaster')
    expect(afterDetach?.preset_values).toEqual({
      prop_weapon: 'rebellion',
    })

    // Delete prop_weapon globally
    tagRepo.deleteTagProperty('prop_weapon')
    const afterDeleteProp = tagRepo.getPreset('preset_swordmaster')
    expect(afterDeleteProp?.preset_values).toEqual({})
  })

  it('migrates legacy tag_presets table with preset_values_json to normalized tag_preset_values', async () => {
    // 1. Manually build a raw legacy database
    const initSqlJs = (await import('sql.js')).default
    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()
    rawDb.run(`
      CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE properties (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        options_json TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE tag_presets (
        id TEXT PRIMARY KEY,
        tag_id TEXT NOT NULL,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        preset_values_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO tags (id, name, created_at, updated_at) VALUES ('tag_legacy', '旧标签', 1000, 1000);
      INSERT INTO properties (id, name, type, created_at) VALUES ('prop_legacy', '旧属性', 'text', 1000);
      INSERT INTO tag_presets (id, tag_id, name, icon, color, preset_values_json, created_at, updated_at)
      VALUES ('preset_old', 'tag_legacy', '旧预设', '📦', '#ff0000', '{"prop_legacy":"legacy_value"}', 1000, 1000);
    `)
    const exportedData = rawDb.export()
    rawDb.close()

    // 2. Open via createSqliteAdapter which triggers migration
    const migratedDb = await createSqliteAdapter({ initialData: exportedData })
    const migratedTagRepo = new TagRepository(migratedDb)

    const preset = migratedTagRepo.getPreset('preset_old')
    expect(preset).not.toBeNull()
    expect(preset?.name).toBe('旧预设')
    expect(preset?.preset_values).toEqual({ prop_legacy: 'legacy_value' })

    // Verify tag_preset_values table was populated
    const rows = migratedDb.query<any>('SELECT * FROM tag_preset_values WHERE preset_id = ?', ['preset_old'])
    expect(rows.length).toBe(1)
    expect(rows[0].property_id).toBe('prop_legacy')
    expect(JSON.parse(rows[0].val_json)).toBe('legacy_value')

    // Verify tag_presets table no longer has preset_values_json
    const info = migratedDb.query<any>('PRAGMA table_info(tag_presets);')
    const hasOldCol = info.some((c: any) => c.name === 'preset_values_json')
    expect(hasOldCol).toBe(false)
  })

  it('manages Tag trash and restore, hiding trashed tags from blocks', () => {
    docRepo.createDocument({ id: 'doc_1', title: 'Test' })
    blockRepo.createBlock({
      id: 'b_1',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{"text":""}',
      content_text: '',
      sort_order: 'a0',
    })
    tagRepo.createTag({ id: 'tag_v', name: '维吉尔' })
    tagRepo.setBlockTags('b_1', ['tag_v'])
    expect(tagRepo.getBlockTags('b_1')).toEqual(['tag_v'])

    // Soft delete tag
    tagRepo.trashTag('tag_v')
    expect(tagRepo.getTag('tag_v')).toBeNull()
    expect(tagRepo.getTag('tag_v', true)?.name).toBe('维吉尔')
    expect(tagRepo.listTags().length).toBe(0)
    expect(tagRepo.listTrashedTags().length).toBe(1)
    // Trashed tag should not appear on block
    expect(tagRepo.getBlockTags('b_1')).toEqual([])

    // Restore tag
    tagRepo.restoreTag('tag_v')
    expect(tagRepo.getTag('tag_v')?.name).toBe('维吉尔')
    expect(tagRepo.listTags().length).toBe(1)
    expect(tagRepo.listTrashedTags().length).toBe(0)
    // Tag re-appears on block
    expect(tagRepo.getBlockTags('b_1')).toEqual(['tag_v'])

    // Permanent delete
    tagRepo.deleteTag('tag_v')
    expect(tagRepo.getTag('tag_v', true)).toBeNull()
    expect(tagRepo.getBlockTags('b_1')).toEqual([])
  })

  it('purges exclusive properties, relations, and values on tag permanent deletion', () => {
    tagRepo.createTag({ id: 'tag_v1', name: 'V1' })
    tagRepo.createTag({ id: 'tag_v2', name: 'V2' })

    // prop1 belongs exclusively to tag_v1, prop2 is shared with tag_v2
    tagRepo.createProperty({ id: 'prop_excl', name: '独占属性', type: 'text' })
    tagRepo.createProperty({ id: 'prop_shared', name: '共享属性', type: 'text' })
    tagRepo.attachPropertyToTag('tag_v1', 'prop_excl')
    tagRepo.attachPropertyToTag('tag_v1', 'prop_shared')
    tagRepo.attachPropertyToTag('tag_v2', 'prop_shared')

    // Relation between v1 and v2
    tagRepo.createTagRelation({
      id: 'rel_v1_v2',
      source_tag_id: 'tag_v1',
      relation_name: '联系',
      target_tag_id: 'tag_v2',
      is_bidirectional: true,
    })

    expect(tagRepo.getTagRelations('tag_v2').length).toBe(1)

    // Delete tag_v1 permanently
    tagRepo.deleteTag('tag_v1')

    // prop_excl should be deleted from properties table, freeing its ID!
    expect(tagRepo.getProperty('prop_excl')).toBeNull()
    // prop_shared should remain because tag_v2 still uses it
    expect(tagRepo.getProperty('prop_shared')).not.toBeNull()
    // Relation involving tag_v1 should be gone from tag_v2's relations
    expect(tagRepo.getTagRelations('tag_v2').length).toBe(0)
  })

  it('prunes removed property options and hides values of detached or trashed properties', () => {
    docRepo.createDocument({ id: 'doc_cleanup', title: '测试文档' })
    tagRepo.createTag({ id: 'tag_v', name: '维吉尔', icon: '🗡️' })
    tagRepo.createProperty({
      id: 'prop_opt',
      name: '武器选择',
      type: 'select',
      options_json: JSON.stringify({
        options: [
          { id: 'o1', type: 'text', value: '阎魔刀' },
          { id: 'o2', type: 'text', value: '力之刃' },
        ],
      }),
    })
    tagRepo.attachPropertyToTag('tag_v', 'prop_opt')

    blockRepo.createBlock({
      id: 'block_opt',
      document_id: 'doc_cleanup',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '测试内容',
      sort_order: 'c0',
    })
    tagRepo.setBlockTags('block_opt', ['tag_v'])
    tagRepo.setBlockTagValue({
      block_id: 'block_opt',
      tag_id: 'tag_v',
      property_id: 'prop_opt',
      val_json: JSON.stringify('力之刃'),
    })

    // Initially getBlockTagValues returns '力之刃'
    expect(tagRepo.getBlockTagValues('block_opt', 'tag_v').length).toBe(1)

    // Now update property: remove '力之刃' from options!
    tagRepo.updateTagProperty('prop_opt', {
      options_json: JSON.stringify({
        options: [{ id: 'o1', type: 'text', value: '阎魔刀' }],
      }),
    })

    // Pruned from block_tag_values!
    expect(tagRepo.getBlockTagValues('block_opt', 'tag_v').length).toBe(0)

    // Test deleteBlockTagValue explicitly
    tagRepo.setBlockTagValue({
      block_id: 'block_opt',
      tag_id: 'tag_v',
      property_id: 'prop_opt',
      val_json: JSON.stringify('阎魔刀'),
    })
    expect(tagRepo.getBlockTagValues('block_opt', 'tag_v').length).toBe(1)
    tagRepo.deleteBlockTagValue('block_opt', 'tag_v', 'prop_opt')
    expect(tagRepo.getBlockTagValues('block_opt', 'tag_v').length).toBe(0)
  })

  it('discovers property-level tag references in findTagReferences and findBacklinks', () => {
    docRepo.createDocument({ id: 'doc_dante', title: '但丁' })
    docRepo.createDocument({ id: 'doc_vergil', title: '维吉尔' })

    blockRepo.createBlock({
      id: 'block_rivalry',
      document_id: 'doc_vergil',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '维吉尔为了力量拔出阎魔刀',
      sort_order: 'd0',
    })

    tagRepo.createTag({ id: 'tag_v', name: '维吉尔' })
    tagRepo.createTag({ id: 'tag_d', name: '但丁' })
    tagRepo.createProperty({ id: 'prop_rival', name: '宿敌', type: 'tag_ref' })
    tagRepo.attachPropertyToTag('tag_v', 'prop_rival')

    tagRepo.setBlockTags('block_rivalry', ['tag_v'])
    tagRepo.setBlockTagValue({
      block_id: 'block_rivalry',
      tag_id: 'tag_v',
      property_id: 'prop_rival',
      val_json: JSON.stringify('tag_d'),
    })

    // 1. findTagReferences for tag_d
    const tagRefs = queryRepo.findTagReferences('tag_d', '但丁')
    expect(tagRefs.length).toBe(1)
    expect(tagRefs[0].id).toBe('block_rivalry')
    expect(tagRefs[0].refType).toBe('tag_ref')
    expect(tagRefs[0].refPropertyName).toBe('宿敌')

    // 2. findBacklinks for document "但丁" with tagId "tag_d"
    const backlinks = queryRepo.findBacklinks('但丁', 'tag_d')
    expect(backlinks.some((b) => b.id === 'block_rivalry')).toBe(true)
  })

  it('discovers preset-level references in findPresetReferences and findBacklinks', () => {
    docRepo.createDocument({ id: 'doc_3v', title: '3v' })
    tagRepo.createTag({ id: 'tag_v', name: '维吉尔' })
    tagRepo.createProperty({ id: 'prop_rival', name: '宿敌', type: 'tag_ref' })
    tagRepo.attachPropertyToTag('tag_v', 'prop_rival')

    blockRepo.createBlock({
      id: 'block_boss_encounter',
      document_id: 'doc_3v',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '第20关高难度Boss战',
      sort_order: 'e0',
    })

    tagRepo.setBlockTagValue({
      block_id: 'block_boss_encounter',
      tag_id: 'tag_v',
      property_id: 'prop_rival',
      val_json: JSON.stringify({ tag_id: 'tag_v', preset_id: 'preset_3v', name: '3v' }),
    })

    const presetRefs = queryRepo.findPresetReferences('preset_3v', '3v')
    expect(presetRefs.length).toBe(1)
    expect(presetRefs[0].id).toBe('block_boss_encounter')
    expect(presetRefs[0].refType).toBe('preset_ref')
    expect(presetRefs[0].refPresetName).toBe('3v')

    // findBacklinks for title "3v" with presetId "preset_3v"
    const backlinks = queryRepo.findBacklinks('3v', undefined, 'preset_3v')
    expect(backlinks.some((b) => b.id === 'block_boss_encounter')).toBe(true)
  })

  it('manages tag-on-tag taxonomy relations (parent, child, candidates) and blocks cycles (DFS)', () => {
    tagRepo.createTag({ id: 'tag_game', name: '游戏' })
    tagRepo.createTag({ id: 'tag_dmc', name: '鬼泣' })
    tagRepo.createTag({ id: 'tag_vergil', name: '维吉尔' })
    tagRepo.createTag({ id: 'tag_other', name: '其它分类' })

    // Build hierarchy: Game -> DMC -> Vergil
    tagRepo.addParentTag('tag_dmc', 'tag_game')
    tagRepo.addParentTag('tag_vergil', 'tag_dmc')

    // 1. Check parent & child tags
    const vergilParents = tagRepo.getParentTags('tag_vergil')
    expect(vergilParents.length).toBe(1)
    expect(vergilParents[0].id).toBe('tag_dmc')

    const gameChildren = tagRepo.getChildTags('tag_game')
    expect(gameChildren.length).toBe(1)
    expect(gameChildren[0].id).toBe('tag_dmc')

    // 2. Check descendant & ancestor traversal
    const gameDescendants = tagRepo.getDescendantTagIds('tag_game')
    expect(gameDescendants).toContain('tag_dmc')
    expect(gameDescendants).toContain('tag_vergil')

    const vergilAncestors = tagRepo.getAncestorTagIds('tag_vergil')
    expect(vergilAncestors).toContain('tag_dmc')
    expect(vergilAncestors).toContain('tag_game')

    // 3. Cycle prevention
    // Self-parenting
    expect(() => tagRepo.addParentTag('tag_vergil', 'tag_vergil')).toThrow(/不能将标签自身设为父级标签/)
    // 2-node cycle: DMC -> Game (when Game is already parent of DMC)
    expect(() => tagRepo.addParentTag('tag_game', 'tag_dmc')).toThrow(/循环引用闭环/)
    // 3-node cycle: Vergil -> Game (when Game -> DMC -> Vergil)
    expect(() => tagRepo.addParentTag('tag_game', 'tag_vergil')).toThrow(/循环引用闭环/)

    // 4. Candidate parent tag filtering
    // For Vergil: self (Vergil), direct parent (DMC) are filtered out. Game and Other are allowed!
    const vergilCandidates = tagRepo.getCandidateParentTags('tag_vergil').map((t) => t.id)
    expect(vergilCandidates).toContain('tag_game')
    expect(vergilCandidates).toContain('tag_other')
    expect(vergilCandidates).not.toContain('tag_vergil')
    expect(vergilCandidates).not.toContain('tag_dmc')

    // For Game: DMC and Vergil are descendants, so they must be filtered out to prevent cycles!
    const gameCandidates = tagRepo.getCandidateParentTags('tag_game').map((t) => t.id)
    expect(gameCandidates).toContain('tag_other')
    expect(gameCandidates).not.toContain('tag_game')
    expect(gameCandidates).not.toContain('tag_dmc')
    expect(gameCandidates).not.toContain('tag_vergil')

    // 5. Remove parent tag
    tagRepo.removeParentTag('tag_vergil', 'tag_dmc')
    expect(tagRepo.getParentTags('tag_vergil').length).toBe(0)
    expect(tagRepo.getChildTags('tag_dmc').length).toBe(0)
  })

  it('cascades block queries recursively to child and descendant tags in queryRepo', () => {
    docRepo.createDocument({ id: 'doc_taxonomy', title: '分类测试文档' })
    tagRepo.createTag({ id: 'tag_tax_game', name: '游戏分类' })
    tagRepo.createTag({ id: 'tag_tax_dmc', name: '鬼泣分类' })
    tagRepo.createTag({ id: 'tag_tax_vergil', name: '维吉尔分类' })
    tagRepo.createTag({ id: 'tag_tax_other', name: '无关分类' })

    // Hierarchy: Game -> DMC -> Vergil
    tagRepo.addParentTag('tag_tax_dmc', 'tag_tax_game')
    tagRepo.addParentTag('tag_tax_vergil', 'tag_tax_dmc')

    blockRepo.createBlock({
      id: 'b_game_only',
      document_id: 'doc_taxonomy',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '电子游戏产业发展史',
      sort_order: 'f0',
    })
    tagRepo.setBlockTags('b_game_only', ['tag_tax_game'])

    blockRepo.createBlock({
      id: 'b_dmc_only',
      document_id: 'doc_taxonomy',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '鬼泣系列特色连击系统',
      sort_order: 'f1',
    })
    tagRepo.setBlockTags('b_dmc_only', ['tag_tax_dmc'])

    blockRepo.createBlock({
      id: 'b_vergil_only',
      document_id: 'doc_taxonomy',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '维吉尔的次元斩绝技',
      sort_order: 'f2',
    })
    tagRepo.setBlockTags('b_vergil_only', ['tag_tax_vergil'])

    blockRepo.createBlock({
      id: 'b_other',
      document_id: 'doc_taxonomy',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '今天天气不错',
      sort_order: 'f3',
    })
    tagRepo.setBlockTags('b_other', ['tag_tax_other'])

    // Query parent tag 'tag_tax_game' with cascade (default includeDescendants = true)
    const cascadedGameBlocks = queryRepo.queryBlocksByTag('tag_tax_game')
    const cascadedIds = cascadedGameBlocks.map((b) => b.id)
    expect(cascadedIds).toContain('b_game_only')
    expect(cascadedIds).toContain('b_dmc_only')
    expect(cascadedIds).toContain('b_vergil_only')
    expect(cascadedIds).not.toContain('b_other')

    // Query parent tag without cascade (includeDescendants = false)
    const exactGameBlocks = queryRepo.queryBlocksByTag('tag_tax_game', undefined, false)
    const exactIds = exactGameBlocks.map((b) => b.id)
    expect(exactIds).toContain('b_game_only')
    expect(exactIds).not.toContain('b_dmc_only')
    expect(exactIds).not.toContain('b_vergil_only')

    // Query intermediate tag 'tag_tax_dmc'
    const dmcBlocks = queryRepo.queryBlocksByTag('tag_tax_dmc')
    const dmcIds = dmcBlocks.map((b) => b.id)
    expect(dmcIds).not.toContain('b_game_only')
    expect(dmcIds).toContain('b_dmc_only')
    expect(dmcIds).toContain('b_vergil_only')
  })

  describe('Tag & Preset Dynamic Evolution (Merge & Promote)', () => {
    it('Scenario A: merges Tag A into Tag B completely and records alias', () => {
      docRepo.createDocument({ id: 'doc_merge', title: '合并测试文档' })
      tagRepo.createTag({ id: 'tag_vge', name: 'V哥' })
      tagRepo.createTag({ id: 'tag_vergil', name: '维吉尔' })
      tagRepo.createTag({ id: 'tag_dante', name: '但丁' })

      tagRepo.createProperty({ id: 'prop_weapon', name: '武器', type: 'text' })
      tagRepo.attachPropertyToTag('tag_vge', 'prop_weapon')

      // Block 1 has tag_vge with weapon property
      blockRepo.createBlock({
        id: 'b_m1',
        document_id: 'doc_merge',
        parent_block_id: null,
        type: 'paragraph',
        content_json: '{}',
        content_text: 'V哥挥舞阎魔刀',
        sort_order: 'm0',
      })
      tagRepo.setBlockTags('b_m1', ['tag_vge'])
      tagRepo.setBlockTagValue({
        block_id: 'b_m1',
        tag_id: 'tag_vge',
        property_id: 'prop_weapon',
        val_json: JSON.stringify('阎魔刀'),
      })

      // Block 2 has both tags (duplicate situation)
      blockRepo.createBlock({
        id: 'b_m2',
        document_id: 'doc_merge',
        parent_block_id: null,
        type: 'paragraph',
        content_json: '{}',
        content_text: '维吉尔即是V哥',
        sort_order: 'm1',
      })
      tagRepo.setBlockTags('b_m2', ['tag_vge', 'tag_vergil'])

      // Relation between V哥 and 但丁
      tagRepo.createTagRelation({
        id: 'rel_rival',
        source_tag_id: 'tag_vge',
        relation_name: '宿敌',
        target_tag_id: 'tag_dante',
        is_bidirectional: true,
      })

      // Perform Merge
      tagRepo.mergeTags('tag_vge', 'tag_vergil')

      // 1. sourceTag is gone
      expect(tagRepo.getTag('tag_vge')).toBeNull()

      // 2. targetTag has alias 'V哥'
      const updatedTarget = tagRepo.getTag('tag_vergil')!
      expect(updatedTarget.aliases).toContain('V哥')

      // 3. Block 1 migrated to tag_vergil with weapon property preserved
      const b1Tags = tagRepo.getBlockTags('b_m1')
      expect(b1Tags).toEqual(['tag_vergil'])
      const b1Vals = tagRepo.getBlockTagValues('b_m1')
      expect(b1Vals.length).toBe(1)
      expect(b1Vals[0].tag_id).toBe('tag_vergil')
      expect(b1Vals[0].property_id).toBe('prop_weapon')
      expect(JSON.parse(b1Vals[0].val_json)).toBe('阎魔刀')

      // 4. Block 2 deduped to single tag_vergil
      const b2Tags = tagRepo.getBlockTags('b_m2')
      expect(b2Tags).toEqual(['tag_vergil'])

      // 5. Relation migrated to tag_vergil
      const danteRels = tagRepo.getTagRelations('tag_dante')
      expect(danteRels.some((r) => r.target_tag_id === 'tag_vergil' || r.source_tag_id === 'tag_vergil')).toBe(true)
    })

    it('Scenario B: demotes Tag A into a preset under Tag B', () => {
      docRepo.createDocument({ id: 'doc_demote', title: '降级测试文档' })
      tagRepo.createTag({ id: 'tag_3v_standalone', name: '3V' })
      tagRepo.createTag({ id: 'tag_vergil_host', name: '维吉尔' })

      tagRepo.createProperty({ id: 'prop_diff', name: '难度', type: 'text' })
      tagRepo.attachPropertyToTag('tag_vergil_host', 'prop_diff')

      blockRepo.createBlock({
        id: 'b_d1',
        document_id: 'doc_demote',
        parent_block_id: null,
        type: 'paragraph',
        content_json: '{}',
        content_text: '3V Boss战记录',
        sort_order: 'd0',
      })
      tagRepo.setBlockTags('b_d1', ['tag_3v_standalone'])

      // Demote 3V into preset under 维吉尔 with preset values
      const preset = tagRepo.demoteTagToPreset('tag_3v_standalone', 'tag_vergil_host', {
        preset_name: '3V魔人形态',
        preset_values: { prop_diff: 'DMD' },
      })

      expect(preset.name).toBe('3V魔人形态')
      expect(preset.tag_id).toBe('tag_vergil_host')

      // tag_3v_standalone should be deleted
      expect(tagRepo.getTag('tag_3v_standalone')).toBeNull()

      // Block 1 should now be tagged with tag_vergil_host and have DMD difficulty set
      const b1Tags = tagRepo.getBlockTags('b_d1')
      expect(b1Tags).toEqual(['tag_vergil_host'])

      const b1Vals = tagRepo.getBlockTagValues('b_d1')
      const diffVal = b1Vals.find((v) => v.property_id === 'prop_diff')
      expect(diffVal).toBeDefined()
      expect(JSON.parse(diffVal!.val_json)).toBe('DMD')
    })

    it('Scenario C: promotes Preset into an independent top-level Tag', () => {
      docRepo.createDocument({ id: 'doc_promote', title: '提拔测试文档' })
      tagRepo.createTag({ id: 'tag_v_parent', name: '维吉尔', icon: '🗡️' })
      tagRepo.createProperty({ id: 'prop_form_name', name: '形态名称', type: 'text' })
      tagRepo.attachPropertyToTag('tag_v_parent', 'prop_form_name')

      // Create preset under 维吉尔
      tagRepo.createTagPreset({
        id: 'preset_5v',
        tag_id: 'tag_v_parent',
        name: '5代终极维吉尔',
        icon: '⚡',
        preset_values: { prop_form_name: '5V' },
      })

      // Block 1 matches preset (tagged with tag_v_parent + prop_form_name = '5V')
      blockRepo.createBlock({
        id: 'b_p1',
        document_id: 'doc_promote',
        parent_block_id: null,
        type: 'paragraph',
        content_json: '{}',
        content_text: '5代维吉尔终极连招',
        sort_order: 'p0',
      })
      tagRepo.setBlockTags('b_p1', ['tag_v_parent'])
      tagRepo.setBlockTagValue({
        block_id: 'b_p1',
        tag_id: 'tag_v_parent',
        property_id: 'prop_form_name',
        val_json: JSON.stringify('5V'),
      })

      // Block 2 tagged with tag_v_parent but has different value '3V'
      blockRepo.createBlock({
        id: 'b_p2',
        document_id: 'doc_promote',
        parent_block_id: null,
        type: 'paragraph',
        content_json: '{}',
        content_text: '3代普通维吉尔',
        sort_order: 'p1',
      })
      tagRepo.setBlockTags('b_p2', ['tag_v_parent'])
      tagRepo.setBlockTagValue({
        block_id: 'b_p2',
        tag_id: 'tag_v_parent',
        property_id: 'prop_form_name',
        val_json: JSON.stringify('3V'),
      })

      // Promote preset to Tag
      const newTag = tagRepo.promotePresetToTag('preset_5v')

      expect(newTag.name).toBe('5代终极维吉尔')
      // Preset should be destroyed
      expect(tagRepo.getPreset('preset_5v')).toBeNull()

      // Properties inherited
      const newTagProps = tagRepo.getTagProperties(newTag.id)
      expect(newTagProps.some((p) => p.id === 'prop_form_name')).toBe(true)

      // Block 1 should now have newTag
      const b1Tags = tagRepo.getBlockTags('b_p1')
      expect(b1Tags).toContain(newTag.id)
      const b1NewTagVals = tagRepo.getBlockTagValues('b_p1').filter((v) => v.tag_id === newTag.id)
      expect(b1NewTagVals.length).toBe(1)
      expect(JSON.parse(b1NewTagVals[0].val_json)).toBe('5V')

      // Block 2 should NOT have newTag
      const b2Tags = tagRepo.getBlockTags('b_p2')
      expect(b2Tags).not.toContain(newTag.id)

      // Graph relation: 维吉尔 --(形态)--> 5代终极维吉尔
      const rels = tagRepo.getTagRelations('tag_v_parent')
      expect(rels.some((r) => r.relation_name === '形态' && r.target_tag_id === newTag.id)).toBe(true)

      // Taxonomy hierarchy: 5代终极维吉尔 belongs to 维吉尔
      const parentTags = tagRepo.getParentTags(newTag.id)
      expect(parentTags.some((t) => t.id === 'tag_v_parent')).toBe(true)
    })

    it('preserves avatar, banner, crop, appearance, metadata, TypeTags, and ID prefix across demoteTagToPreset and promotePresetToTag', () => {
      db.execute(
        `INSERT INTO storage_roots (id, name, root_type, volume_marker, last_mount_path, last_seen_at)
         VALUES ('root_local_t', 'Local', 'local_managed', 'local', 'C:/mock', ?)`,
        [Date.now()]
      )
      db.execute(
        `INSERT INTO assets (id, root_id, relative_path, original_name, ext, mime_type, asset_kind, created_at, updated_at)
         VALUES ('av_d', 'root_local_t', 'av_d.png', 'av_d.png', 'png', 'image/png', 'image', ?, ?),
                ('bn_d', 'root_local_t', 'bn_d.png', 'bn_d.png', 'png', 'image/png', 'image', ?, ?)`,
        [Date.now(), Date.now(), Date.now(), Date.now()]
      )

      const typeTag = tagRepo.createTag({ id: 'tag_char_type', name: '人物类型' })
      const propCv = tagRepo.createProperty({ id: 'prop_cv_rt', name: '声优', type: 'text' })
      tagRepo.attachPropertyToTag(typeTag.id, propCv.id)

      tagRepo.createTag({ id: 'tag_host_rt', name: '母标签' })
      tagRepo.createTag({
        id: 'tag_vergil_3v',
        name: '3V',
        icon: '⚔️',
        color: '#3b82f6',
        aliases: ['三代维'],
        description: '三代形象',
        avatar_asset_id: 'av_d',
        banner_asset_id: 'bn_d',
        badge_style_json: JSON.stringify({ color: '#1d4ed8' }),
        instance_ui_json: JSON.stringify({
          shape: 'poster',
          size: 'lg',
          avatarCrop: { x: 25, y: 35, zoom: 1.8 },
          bannerCrop: { x: 60, y: 40, zoom: 1.4 },
        }),
      })
      tagRepo.setEntityTagInstances('tag', 'tag_vergil_3v', [
        { entity_type: 'tag', entity_id: 'tag_vergil_3v', tag_id: typeTag.id, instance_id: '', is_primary: 1 },
      ])
      tagRepo.setEntityTagValue({
        entity_type: 'tag',
        entity_id: 'tag_vergil_3v',
        tag_id: typeTag.id,
        instance_id: '',
        property_id: propCv.id,
        val_json: JSON.stringify('平田广明'),
      })

      // Demote -> preset_vergil_3v preserves everything
      const demoted = tagRepo.demoteTagToPreset('tag_vergil_3v', 'tag_host_rt')
      expect(demoted.id).toBe('preset_vergil_3v')
      expect(demoted.icon).toBe('⚔️')
      expect(demoted.color).toBe('#3b82f6')
      expect(demoted.aliases).toEqual(['三代维'])
      expect(demoted.description).toBe('三代形象')
      expect(demoted.avatar_asset_id).toBe('av_d')
      expect(demoted.banner_asset_id).toBe('bn_d')
      expect(JSON.parse(demoted.badge_style_json!)).toEqual({
        color: '#1d4ed8',
        shape: 'poster',
        size: 'lg',
        avatarCrop: { x: 25, y: 35, zoom: 1.8 },
        bannerCrop: { x: 60, y: 40, zoom: 1.4 },
      })
      expect(tagRepo.getEntityTagInstances('preset', demoted.id).map((i) => i.tag_id)).toEqual([typeTag.id])
      expect(
        JSON.parse(
          tagRepo.getEntityTagValues('preset', demoted.id).find((v) => v.property_id === propCv.id)!.val_json
        )
      ).toBe('平田广明')

      // Collision suffix check: create another tag_vergil_3v and demote -> preset_vergil_3v_2
      tagRepo.createTag({ id: 'tag_vergil_3v', name: '3V 二号' })
      const demoted2 = tagRepo.demoteTagToPreset('tag_vergil_3v', 'tag_host_rt')
      expect(demoted2.id).toBe('preset_vergil_3v_2')

      // Round-trip promote -> tag_vergil_3v restores avatar, banner, crops, shape, size, and TypeTag
      const promoted = tagRepo.promotePresetToTag(demoted.id)
      expect(promoted.id).toBe('tag_vergil_3v')
      expect(promoted.icon).toBe('⚔️')
      expect(promoted.color).toBe('#3b82f6')
      expect(promoted.aliases).toEqual(['三代维'])
      expect(promoted.description).toBe('三代形象')
      expect(promoted.avatar_asset_id).toBe('av_d')
      expect(promoted.banner_asset_id).toBe('bn_d')
      expect(JSON.parse(promoted.badge_style_json!)).toEqual({ color: '#1d4ed8' })
      expect(JSON.parse(promoted.instance_ui_json!)).toEqual({
        shape: 'poster',
        size: 'lg',
        avatarCrop: { x: 25, y: 35, zoom: 1.8 },
        bannerCrop: { x: 60, y: 40, zoom: 1.4 },
      })
      expect(tagRepo.getEntityTagInstances('tag', promoted.id).map((i) => i.tag_id)).toEqual([typeTag.id])
      expect(
        JSON.parse(
          tagRepo.getEntityTagValues('tag', promoted.id).find((v) => v.property_id === propCv.id)!.val_json
        )
      ).toBe('平田广明')
    })
  })

  it('supports multiple tag instances per block with isolated property values and preset matching', () => {
    docRepo.createDocument({ id: 'doc_multi', title: 'Multi Tag Instance Doc' })
    blockRepo.createBlock({
      id: 'b_multi',
      document_id: 'doc_multi',
      type: 'paragraph',
      content_json: '{}',
      content_text: 'Weapon test',
      sort_order: 'a0',
    })

    tagRepo.createTag({ id: 'tag_weapon', name: '武器' })
    const propName = tagRepo.createProperty({ id: 'prop_wname', name: '名称', type: 'text' })
    const propDmg = tagRepo.createProperty({ id: 'prop_wdmg', name: '伤害', type: 'number' })
    tagRepo.attachPropertyToTag('tag_weapon', propName.id)
    tagRepo.attachPropertyToTag('tag_weapon', propDmg.id)

    tagRepo.setBlockTagInstances('b_multi', [
      { instance_id: 'inst_1', tag_id: 'tag_weapon' },
      { instance_id: 'inst_2', tag_id: 'tag_weapon' },
    ])

    tagRepo.setBlockTagValue({
      block_id: 'b_multi',
      tag_id: 'tag_weapon',
      instance_id: 'inst_1',
      property_id: propName.id,
      val_json: JSON.stringify('阎魔刀'),
    })
    tagRepo.setBlockTagValue({
      block_id: 'b_multi',
      tag_id: 'tag_weapon',
      instance_id: 'inst_1',
      property_id: propDmg.id,
      val_json: JSON.stringify(100),
      val_num_min: 100,
      val_num_max: 100,
    })

    tagRepo.setBlockTagValue({
      block_id: 'b_multi',
      tag_id: 'tag_weapon',
      instance_id: 'inst_2',
      property_id: propName.id,
      val_json: JSON.stringify('叛逆之刃'),
    })
    tagRepo.setBlockTagValue({
      block_id: 'b_multi',
      tag_id: 'tag_weapon',
      instance_id: 'inst_2',
      property_id: propDmg.id,
      val_json: JSON.stringify(50),
      val_num_min: 50,
      val_num_max: 50,
    })

    const instances = tagRepo.getBlockTagInstances('b_multi')
    expect(instances.length).toBe(2)
    expect(tagRepo.getBlockTags('b_multi')).toEqual(['tag_weapon'])
    expect(tagRepo.getBlockTagValues('b_multi', 'tag_weapon', 'inst_1').length).toBe(2)
    expect(tagRepo.getBlockTagValues('b_multi', 'tag_weapon', 'inst_2').length).toBe(2)

    // Preset matching should only match if all values belong to the SAME instance
    const crossInstancePreset = tagRepo.createTagPreset({
      id: 'preset_cross',
      tag_id: 'tag_weapon',
      name: '跨实例伪预设',
      preset_values: { [propName.id]: '阎魔刀', [propDmg.id]: 50 },
    })
    expect(queryRepo.queryBlocksByPreset(crossInstancePreset).length).toBe(0)

    const validPreset = tagRepo.createTagPreset({
      id: 'preset_valid',
      tag_id: 'tag_weapon',
      name: '阎魔刀预设',
      preset_values: { [propName.id]: '阎魔刀', [propDmg.id]: 100 },
    })
    expect(queryRepo.queryBlocksByPreset(validPreset).map((b) => b.id)).toEqual(['b_multi'])
  })

  it('persists block_tags.preset_id, migrates legacy DB without preset_id, and queries empty presets exclusively', async () => {
    // 1. Verify migration from legacy DB lacking preset_id on block_tags
    const initSqlJs = (await import('sql.js')).default
    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()
    rawDb.run(`
      CREATE TABLE documents (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
      CREATE TABLE blocks (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, parent_block_id TEXT, type TEXT NOT NULL, content_json TEXT NOT NULL, content_text TEXT NOT NULL, sort_order TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, color TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, aliases TEXT);
      CREATE TABLE block_tags (
        block_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        instance_id TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (block_id, tag_id, instance_id)
      );
      INSERT INTO documents VALUES ('d1', 'Doc', 1, 1, NULL);
      INSERT INTO blocks VALUES ('b1', 'd1', NULL, 'paragraph', '{}', 'hi', 'a0', 1, 1);
      INSERT INTO tags VALUES ('t1', 'Tag1', NULL, NULL, 1, 1, NULL, NULL);
      INSERT INTO block_tags VALUES ('b1', 't1', 'inst_legacy', 1);
    `)
    const migratedDb = await createSqliteAdapter({ initialData: rawDb.export() })
    rawDb.close()

    const etCols = migratedDb.query<any>('PRAGMA table_info(entity_tags);')
    expect(etCols.some((c: any) => c.name === 'preset_id')).toBe(true)
    const legacyTable = migratedDb.queryOne<any>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'block_tags';"
    )
    expect(legacyTable).toBeNull()
    const migratedTagRepo = new TagRepository(migratedDb)
    expect(migratedTagRepo.getBlockTagInstances('b1')[0].preset_id ?? null).toBeNull()

    // 2. Empty preset binding + query isolation from plain parent-tag blocks
    docRepo.createDocument({ id: 'doc_empty_preset', title: '空指针测试' })
    tagRepo.createTag({ id: 'tag_parent', name: '角色' })
    const propGame = tagRepo.createProperty({ id: 'prop_game', name: '作品', type: 'text' })
    tagRepo.attachPropertyToTag('tag_parent', propGame.id)

    const emptyPreset = tagRepo.createTagPreset({
      id: 'preset_empty',
      tag_id: 'tag_parent',
      name: '但丁空指针',
      preset_values: {},
    })

    blockRepo.createBlock({
      id: 'b_bound_empty',
      document_id: 'doc_empty_preset',
      type: 'paragraph',
      content_json: '{}',
      content_text: '绑定空指针的块',
      sort_order: 'a0',
    })
    blockRepo.createBlock({
      id: 'b_plain_parent',
      document_id: 'doc_empty_preset',
      type: 'paragraph',
      content_json: '{}',
      content_text: '只打母标签的块',
      sort_order: 'a1',
    })

    tagRepo.setBlockTagInstances('b_bound_empty', [
      { instance_id: 'inst_e1', tag_id: 'tag_parent', preset_id: emptyPreset.id },
    ])
    tagRepo.setBlockTagInstances('b_plain_parent', [
      { instance_id: 'inst_p1', tag_id: 'tag_parent', preset_id: null },
    ])

    expect(tagRepo.getBlockTagInstances('b_bound_empty')[0].preset_id).toBe(emptyPreset.id)
    expect(queryRepo.queryBlocksByPreset(emptyPreset).map((b) => b.id)).toEqual(['b_bound_empty'])

    // 3. Backfilling preset_values via updateTagPreset syncs ONLY preset_id-bound blocks
    tagRepo.updateTagPreset(emptyPreset.id, {
      preset_values: { [propGame.id]: 'DMC5' },
    })

    const boundVals = tagRepo.getBlockTagValues('b_bound_empty', 'tag_parent', 'inst_e1')
    expect(boundVals.length).toBe(1)
    expect(JSON.parse(boundVals[0].val_json)).toBe('DMC5')
    expect(tagRepo.getBlockTagValues('b_plain_parent')).toEqual([])
  })

  it('demotes empty Tag A into Tag B preset preserving preset_id (even with collision) and promotes it back accurately', () => {
    docRepo.createDocument({ id: 'doc_demote_empty', title: '空指针降级与提拔' })
    tagRepo.createTag({ id: 'tag_a', name: 'A标签' })
    tagRepo.createTag({ id: 'tag_b', name: 'B母标签' })

    blockRepo.createBlock({
      id: 'b_only_a',
      document_id: 'doc_demote_empty',
      type: 'paragraph',
      content_json: '{}',
      content_text: '只有A的块',
      sort_order: 'a0',
    })
    blockRepo.createBlock({
      id: 'b_both_ab',
      document_id: 'doc_demote_empty',
      type: 'paragraph',
      content_json: '{}',
      content_text: '同时有A和B的块',
      sort_order: 'a1',
    })
    blockRepo.createBlock({
      id: 'b_only_b',
      document_id: 'doc_demote_empty',
      type: 'paragraph',
      content_json: '{}',
      content_text: '只有B的块',
      sort_order: 'a2',
    })

    tagRepo.setBlockTagInstances('b_only_a', [{ instance_id: '', tag_id: 'tag_a' }])
    tagRepo.setBlockTagInstances('b_both_ab', [
      { instance_id: '', tag_id: 'tag_b' },
      { instance_id: '', tag_id: 'tag_a' },
    ])
    tagRepo.setBlockTagInstances('b_only_b', [{ instance_id: '', tag_id: 'tag_b' }])

    // Demote A into an empty preset under B
    const demotedPreset = tagRepo.demoteTagToPreset('tag_a', 'tag_b', {
      preset_name: 'A收编预设',
    })

    expect(tagRepo.getBlockTagInstances('b_only_a').map((i) => ({ tag_id: i.tag_id, preset_id: i.preset_id }))).toEqual([
      { tag_id: 'tag_b', preset_id: demotedPreset.id },
    ])
    const bothInstances = tagRepo.getBlockTagInstances('b_both_ab')
    expect(bothInstances.length).toBe(2)
    expect(bothInstances.some((i) => i.tag_id === 'tag_b' && !i.preset_id)).toBe(true)
    expect(bothInstances.some((i) => i.tag_id === 'tag_b' && i.preset_id === demotedPreset.id)).toBe(true)
    expect(tagRepo.getBlockTagInstances('b_only_b').every((i) => !i.preset_id)).toBe(true)

    // Promote that empty preset back to a standalone tag: only b_only_a and b_both_ab should get it
    const promotedTag = tagRepo.promotePresetToTag(demotedPreset.id)
    expect(tagRepo.getBlockTags('b_only_a')).toEqual([promotedTag.id])
    expect(tagRepo.getBlockTags('b_both_ab')).toContain(promotedTag.id)
    expect(tagRepo.getBlockTags('b_both_ab')).toContain('tag_b')
    expect(tagRepo.getBlockTags('b_only_b')).toEqual(['tag_b'])
  })
})

describe('TagRepository transactional atomicity', () => {
  let db: DatabaseAdapter
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let tagRepo: TagRepository
  let schemaChanges: number

  beforeEach(async () => {
    db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    tagRepo = new TagRepository(db)
    schemaChanges = 0
    tagRepo.setOnSchemaChange(() => {
      schemaChanges++
    })

    docRepo.createDocument({ id: 'doc_tx', title: '事务测试' })
    blockRepo.createBlock({
      id: 'b_tx',
      document_id: 'doc_tx',
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: '测试块' }] }),
      content_text: '测试块',
      sort_order: 'a0',
    })
  })

  function withInjectedFailure(
    matcher: (sql: string, params?: any[]) => boolean,
    fn: () => void
  ): void {
    const origExecute = db.execute.bind(db)
    db.execute = (sql: string, params?: any[]) => {
      if (matcher(sql, params)) {
        throw new Error('Injected SQL failure')
      }
      return origExecute(sql, params)
    }
    try {
      fn()
    } finally {
      db.execute = origExecute
    }
  }

  it('rolls back mergeTags completely and skips onSchemaChange on failure', () => {
    tagRepo.createTag({ id: 'tag_src', name: '源标签', aliases: ['src-alias'] })
    tagRepo.createTag({ id: 'tag_dst', name: '目标标签', aliases: ['dst-alias'] })
    tagRepo.addTagProperty({ id: 'prop_src', tag_id: 'tag_src', name: '源属性', type: 'text' })
    tagRepo.setBlockTags('b_tx', ['tag_src'])
    tagRepo.setBlockTagValue({
      block_id: 'b_tx',
      tag_id: 'tag_src',
      property_id: 'prop_src',
      val_json: JSON.stringify('hello'),
    })
    schemaChanges = 0

    withInjectedFailure(
      (sql) => sql.includes('DELETE FROM tags WHERE id = ?'),
      () => {
        expect(() => tagRepo.mergeTags('tag_src', 'tag_dst')).toThrow('Injected SQL failure')
      }
    )

    expect(schemaChanges).toBe(0)
    expect(tagRepo.getTag('tag_src')?.name).toBe('源标签')
    expect(tagRepo.getTag('tag_dst')?.aliases).toEqual(['dst-alias'])
    expect(tagRepo.getTagProperties('tag_dst').map((p) => p.id)).toEqual([])
    expect(tagRepo.getBlockTags('b_tx')).toEqual(['tag_src'])
    expect(tagRepo.getBlockTagValues('b_tx', 'tag_src').length).toBe(1)
  })

  it('rolls back demoteTagToPreset completely and skips onSchemaChange on failure', () => {
    tagRepo.createTag({ id: 'tag_src', name: '源标签' })
    tagRepo.createTag({ id: 'tag_dst', name: '目标标签' })
    tagRepo.addTagProperty({ id: 'prop_dst', tag_id: 'tag_dst', name: '形态', type: 'text' })
    tagRepo.setBlockTags('b_tx', ['tag_src'])
    schemaChanges = 0

    withInjectedFailure(
      (sql) => sql.includes('DELETE FROM tags WHERE id = ?'),
      () => {
        expect(() =>
          tagRepo.demoteTagToPreset('tag_src', 'tag_dst', {
            preset_name: '收编预设',
            preset_values: { prop_dst: 'v1' },
          })
        ).toThrow('Injected SQL failure')
      }
    )

    expect(schemaChanges).toBe(0)
    expect(tagRepo.getTag('tag_src')?.name).toBe('源标签')
    expect(tagRepo.getTagPresets('tag_dst')).toEqual([])
    expect(tagRepo.getBlockTags('b_tx')).toEqual(['tag_src'])
  })

  it('rolls back promotePresetToTag completely and skips onSchemaChange on failure', () => {
    tagRepo.createTag({ id: 'tag_parent', name: '母标签' })
    tagRepo.addTagProperty({ id: 'prop_form', tag_id: 'tag_parent', name: '形态', type: 'text' })
    const preset = tagRepo.createTagPreset({
      id: 'preset_x',
      tag_id: 'tag_parent',
      name: '预设X',
      preset_values: { prop_form: 'X' },
    })
    tagRepo.setBlockTagInstances('b_tx', [{ instance_id: '', tag_id: 'tag_parent', preset_id: preset.id }])
    schemaChanges = 0

    withInjectedFailure(
      (sql) => sql.includes('UPDATE tags SET updated_at = ? WHERE id = ?'),
      () => {
        expect(() => tagRepo.promotePresetToTag(preset.id)).toThrow('Injected SQL failure')
      }
    )

    expect(schemaChanges).toBe(0)
    expect(tagRepo.listTags().map((t) => t.id)).toEqual(['tag_parent'])
    expect(tagRepo.getPreset(preset.id)?.name).toBe('预设X')
    expect(tagRepo.getBlockTagInstances('b_tx')).toEqual([
      expect.objectContaining({ tag_id: 'tag_parent', preset_id: preset.id }),
    ])
  })

  it('rolls back deleteTag completely and skips onSchemaChange on failure', () => {
    tagRepo.createTag({ id: 'tag_del', name: '待删标签' })
    tagRepo.addTagProperty({ id: 'prop_del', tag_id: 'tag_del', name: '独有属性', type: 'text' })
    tagRepo.createTagPreset({ id: 'preset_del', tag_id: 'tag_del', name: '预设', preset_values: {} })
    tagRepo.setBlockTags('b_tx', ['tag_del'])
    tagRepo.setBlockTagValue({
      block_id: 'b_tx',
      tag_id: 'tag_del',
      property_id: 'prop_del',
      val_json: JSON.stringify('keep'),
    })
    schemaChanges = 0

    withInjectedFailure(
      (sql) => sql.includes('DELETE FROM tags WHERE id = ?'),
      () => {
        expect(() => tagRepo.deleteTag('tag_del')).toThrow('Injected SQL failure')
      }
    )

    expect(schemaChanges).toBe(0)
    expect(tagRepo.getTag('tag_del')?.name).toBe('待删标签')
    expect(tagRepo.getTagProperties('tag_del').map((p) => p.id)).toEqual(['prop_del'])
    expect(tagRepo.getTagPresets('tag_del').map((p) => p.id)).toEqual(['preset_del'])
    expect(tagRepo.getBlockTags('b_tx')).toEqual(['tag_del'])
    expect(tagRepo.getBlockTagValues('b_tx', 'tag_del').length).toBe(1)
  })

  it('triggers onSchemaChange exactly once for mergeTags, promotePresetToTag, and clearTrashTags', () => {
    tagRepo.createTag({ id: 'tag_m1', name: 'M1' })
    tagRepo.createTag({ id: 'tag_m2', name: 'M2' })
    schemaChanges = 0
    tagRepo.mergeTags('tag_m1', 'tag_m2')
    expect(schemaChanges).toBe(1)
    expect(tagRepo.getTag('tag_m1')).toBeNull()

    tagRepo.addTagProperty({ id: 'prop_m', tag_id: 'tag_m2', name: '形态', type: 'text' })
    const preset = tagRepo.createTagPreset({
      id: 'preset_m',
      tag_id: 'tag_m2',
      name: 'PM',
      preset_values: { prop_m: '1' },
    })
    schemaChanges = 0
    const promoted = tagRepo.promotePresetToTag(preset.id)
    expect(schemaChanges).toBe(1)
    expect(tagRepo.getTag(promoted.id)?.name).toBe('PM')

    tagRepo.createTag({ id: 'tag_t1', name: 'T1' })
    tagRepo.createTag({ id: 'tag_t2', name: 'T2' })
    tagRepo.trashTag('tag_t1')
    tagRepo.trashTag('tag_t2')
    schemaChanges = 0
    tagRepo.clearTrashTags()
    expect(schemaChanges).toBe(1)
    expect(tagRepo.listTrashedTags()).toEqual([])
  })
})
