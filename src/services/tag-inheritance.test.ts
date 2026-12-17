import { describe, it, expect, beforeEach } from 'vitest'
import { createSqliteAdapter, type DatabaseAdapter } from '../db/sqlite-adapter'
import { TagRepository } from '../db/repositories/tag-repo'
import { DocumentRepository } from '../db/repositories/document-repo'
import { BlockRepository } from '../db/repositories/block-repo'
import { FolderRepository } from '../db/repositories/folder-repo'
import { TagSchemaCache } from './tag-schema-cache'
import { resolveAncestorChainEffectiveTags, resolveEffectiveTags } from './tag-inheritance'

describe('Three-Layer Tag Inheritance Engine & TagSchemaCache', () => {
  let db: DatabaseAdapter
  let tagRepo: TagRepository
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let folderRepo: FolderRepository
  let cache: TagSchemaCache

  beforeEach(async () => {
    db = await createSqliteAdapter({ inMemory: true })
    tagRepo = new TagRepository(db)
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    folderRepo = new FolderRepository(db)
    cache = new TagSchemaCache(db)
    tagRepo.setOnSchemaChange(() => cache.reload())
  })

  it('precomputes DAG ancestors, descendants, and effective properties (own first, BFS ancestors, no preset inheritance)', () => {
    const tEntity = tagRepo.createTag({ id: 't_entity', name: '实体' })
    const tPerson = tagRepo.createTag({ id: 't_person', name: '人物' })
    const tBoss = tagRepo.createTag({ id: 't_boss', name: 'Boss' })

    const pId = tagRepo.createProperty({ id: 'p_id', name: '编号', type: 'text' })
    const pAge = tagRepo.createProperty({ id: 'p_age', name: '年龄', type: 'number' })
    const pPhase = tagRepo.createProperty({ id: 'p_phase', name: '阶段数', type: 'number' })

    tagRepo.attachPropertyToTag(tEntity.id, pId.id)
    tagRepo.attachPropertyToTag(tPerson.id, pAge.id)
    tagRepo.attachPropertyToTag(tBoss.id, pPhase.id)
    // Shared property attached directly to child too -> should NOT duplicate from ancestor
    tagRepo.attachPropertyToTag(tBoss.id, pId.id)

    tagRepo.addParentTag(tPerson.id, tEntity.id)
    tagRepo.addParentTag(tBoss.id, tPerson.id)

    // Preset on parent should NOT affect child cache
    tagRepo.createTagPreset({
      id: 'preset_npc',
      tag_id: tPerson.id,
      name: '普通NPC',
      preset_values: { [pAge.id]: 30 },
    })

    expect(cache.getAncestorTagIds(tBoss.id)).toEqual([tPerson.id, tEntity.id])
    expect(cache.getDescendantTagIds(tEntity.id)).toEqual([tPerson.id, tBoss.id])

    const bossProps = cache.getEffectiveProperties(tBoss.id)
    expect(bossProps.map((p) => `${p.id}:${p.inheritedFromTagId ?? 'own'}`)).toEqual([
      `${pId.id}:own`,
      `${pPhase.id}:own`,
      `${pAge.id}:${tPerson.id}`,
    ])
    expect(bossProps.find((p) => p.id === pAge.id)?.inheritedFromTagName).toBe('人物')

    const vBefore = cache.getSchemaVersion()
    tagRepo.createTag({ id: 't_new', name: '新标签' })
    expect(cache.getSchemaVersion()).toBeGreaterThan(vBefore)
  })

  it('merges primary tag properties via prototype chain without merging distinct taxonomy tags, and handles multi-instance overrides', () => {
    const tPerson = tagRepo.createTag({ id: 't_person', name: '人物' })
    const tVillain = tagRepo.createTag({ id: 't_villain', name: '反派' })
    tagRepo.addParentTag(tVillain.id, tPerson.id)

    const pWeapon = tagRepo.createProperty({ id: 'p_weapon', name: '武器', type: 'text' })
    const pPower = tagRepo.createProperty({ id: 'p_power', name: '战力', type: 'number' })
    tagRepo.attachPropertyToTag(tPerson.id, pWeapon.id)
    tagRepo.attachPropertyToTag(tPerson.id, pPower.id)

    const propsMap = cache.getEffectivePropertiesMap()

    // Folder sets #人物 (weapon=阎魔刀, power=90) and multi-instance inst_boss (power=500)
    const folderTags = resolveAncestorChainEffectiveTags(
      [
        {
          source: { entityType: 'folder', entityId: 'f1', label: 'DMC' },
          bindings: [
            { tagId: tPerson.id, instanceId: '' },
            { tagId: tPerson.id, instanceId: 'inst_boss' },
          ],
          values: [
            {
              entity_type: 'folder',
              entity_id: 'f1',
              tag_id: tPerson.id,
              instance_id: '',
              property_id: pWeapon.id,
              val_json: JSON.stringify('阎魔刀'),
            },
            {
              entity_type: 'folder',
              entity_id: 'f1',
              tag_id: tPerson.id,
              instance_id: '',
              property_id: pPower.id,
              val_json: JSON.stringify(90),
            },
            {
              entity_type: 'folder',
              entity_id: 'f1',
              tag_id: tPerson.id,
              instance_id: 'inst_boss',
              property_id: pPower.id,
              val_json: JSON.stringify(500),
            },
          ],
        },
      ],
      propsMap
    )

    // Document overrides primary #人物.power = 120, adds #反派 (distinct tagId -> NOT merged with #人物), and adds new multi-instance inst_doc
    const docTags = resolveEffectiveTags(
      folderTags,
      [
        { tagId: tPerson.id, instanceId: '' },
        { tagId: tVillain.id, instanceId: '' },
        { tagId: tPerson.id, instanceId: 'inst_doc' },
      ],
      [
        {
          entity_type: 'document',
          entity_id: 'd1',
          tag_id: tPerson.id,
          instance_id: '',
          property_id: pPower.id,
          val_json: JSON.stringify(120),
        },
      ],
      { entityType: 'document', entityId: 'd1', label: '维吉尔笔记' },
      propsMap
    )

    // Exact tagId separation: #人物 primary merged + #反派 own + inst_doc own + inst_boss inherited
    const mergedPerson = docTags.find((t) => t.tagId === tPerson.id && t.instanceId === '')!
    expect(mergedPerson.origin).toBe('merged')
    expect(JSON.parse(mergedPerson.values.find((v) => v.property_id === pWeapon.id)!.val_json)).toBe('阎魔刀')
    expect(JSON.parse(mergedPerson.values.find((v) => v.property_id === pPower.id)!.val_json)).toBe(120)
    expect(mergedPerson.propertySources[pWeapon.id].isInherited).toBe(true)
    expect(mergedPerson.propertySources[pWeapon.id].source.entityId).toBe('f1')
    expect(mergedPerson.propertySources[pPower.id].isInherited).toBe(false)

    expect(docTags.some((t) => t.tagId === tVillain.id && t.origin === 'own')).toBe(true)
    expect(docTags.some((t) => t.tagId === tPerson.id && t.instanceId === 'inst_boss' && t.origin === 'inherited')).toBe(true)
    expect(docTags.some((t) => t.tagId === tPerson.id && t.instanceId === 'inst_doc' && t.origin === 'own')).toBe(true)

    // Child box explicitly overrides multi-instance inst_boss by binding the same instanceId
    const boxTags = resolveEffectiveTags(
      docTags,
      [{ tagId: tPerson.id, instanceId: 'inst_boss' }],
      [
        {
          entity_type: 'block',
          entity_id: 'b1',
          tag_id: tPerson.id,
          instance_id: 'inst_boss',
          property_id: pPower.id,
          val_json: JSON.stringify(999),
        },
      ],
      { entityType: 'block', entityId: 'b1' },
      propsMap
    )

    const overriddenBoss = boxTags.find((t) => t.tagId === tPerson.id && t.instanceId === 'inst_boss')!
    expect(overriddenBoss.origin).toBe('merged')
    expect(JSON.parse(overriddenBoss.values.find((v) => v.property_id === pPower.id)!.val_json)).toBe(999)
    expect(overriddenBoss.propertySources[pPower.id].isInherited).toBe(false)
  })

  it('restores virtual inheritance on blocks immediately after clearDescendantPropertyOverrides', () => {
    const tChar = tagRepo.createTag({ id: 't_char', name: '角色' })
    const pRank = tagRepo.createProperty({ id: 'p_rank', name: '评级', type: 'text' })
    tagRepo.attachPropertyToTag(tChar.id, pRank.id)

    const folder = folderRepo.createFolder({ id: 'f1', name: '攻略' })
    const doc = docRepo.createDocument({ id: 'd1', title: '人物志', folder_id: folder.id })
    const block = blockRepo.createBlock({
      id: 'b1',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: '段落',
      sort_order: 'a0',
    })

    tagRepo.setEntityTags('document', doc.id, [tChar.id])
    tagRepo.setEntityTagValue({
      entity_type: 'document',
      entity_id: doc.id,
      tag_id: tChar.id,
      instance_id: '',
      property_id: pRank.id,
      val_json: JSON.stringify('SSS'),
    })

    tagRepo.setBlockTagInstances(block.id, [{ instance_id: '', tag_id: tChar.id }])
    tagRepo.setBlockTagValue({
      block_id: block.id,
      tag_id: tChar.id,
      instance_id: '',
      property_id: pRank.id,
      val_json: JSON.stringify('A'),
    })

    // Clear block override from document level
    expect(tagRepo.clearDescendantPropertyOverrides('document', doc.id, tChar.id, pRank.id)).toBe(1)

    const batch = tagRepo.getBatchEntityTagsAndValues([
      { entityType: 'document', entityId: doc.id },
      { entityType: 'block', entityId: block.id },
    ])
    const docEff = resolveEffectiveTags(
      [],
      batch.tagsByKey[`document:${doc.id}`],
      batch.valuesByKey[`document:${doc.id}`],
      { entityType: 'document', entityId: doc.id },
      cache.getEffectivePropertiesMap()
    )
    const blockEff = resolveEffectiveTags(
      docEff,
      batch.tagsByKey[`block:${block.id}`],
      batch.valuesByKey[`block:${block.id}`],
      { entityType: 'block', entityId: block.id },
      cache.getEffectivePropertiesMap()
    )

    const rankVal = blockEff[0].values.find((v) => v.property_id === pRank.id)
    expect(JSON.parse(rankVal!.val_json)).toBe('SSS')
    expect(blockEff[0].propertySources[pRank.id].isInherited).toBe(true)
  })
})
