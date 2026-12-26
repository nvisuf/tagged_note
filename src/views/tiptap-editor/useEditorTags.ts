import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { BlockRepository } from '../../db/repositories/block-repo'
import type { DocumentRepository } from '../../db/repositories/document-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import {
  resolveAncestorChainEffectiveTags,
  resolveEffectiveTags,
  type EffectiveTagInstance,
} from '../../services/tag-inheritance'
import type { EffectiveTagProperty, TagSchemaCacheReader } from '../../services/tag-schema-cache'
import type { BlockTagValue, Tag, TagPreset } from '../../types/domain'
import { BlockValuesStore } from '../../editor/components/BoxEditorContext'
import { generateBlockId } from '../../editor/block-operations'
import {
  broadcastPeerTagValueDeleted,
  broadcastPeerTagValues,
  broadcastSyncGroupTagValues,
} from '../../editor/editor-registry'
import { generateTagInstanceId, getBoxTagBindings, getTagIdsFromBindings, type BoxTagBinding, areTagPropertiesEqual, doesValuesMatchPreset } from '../../utils/tag-instance'
import { generateUniqueEntityUid } from '../../utils/tag-uid'
import { useAppStore } from '../../store/useAppStore'

export type BatchTagTarget = string[] | { blockIds?: string[]; positions?: number[] }

function resolveTargetBoxMatches(
  doc: ProseMirrorNode,
  target: BatchTagTarget
): Array<{ pos: number; node: ProseMirrorNode }> {
  const blockIds = Array.isArray(target) ? target : target.blockIds ?? []
  const positions = Array.isArray(target) ? [] : target.positions ?? []
  const seenPos = new Set<number>()
  const matches: Array<{ pos: number; node: ProseMirrorNode }> = []

  for (const pos of positions) {
    if (!Number.isInteger(pos) || pos < 0 || pos >= doc.content.size || seenPos.has(pos)) continue
    const node = doc.nodeAt(pos)
    if (node?.type.name === 'boxBlock') {
      seenPos.add(pos)
      matches.push({ pos, node })
    }
  }

  if (blockIds.length > 0) {
    const targetSet = new Set(blockIds.filter(Boolean))
    doc.descendants((node, pos) => {
      if (node.type.name === 'boxBlock' && !seenPos.has(pos)) {
        const id = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
        if (id && targetSet.has(id)) {
          seenPos.add(pos)
          matches.push({ pos, node })
        }
      }
      return true
    })
  }

  return matches
}

export function findBoxBlockById(
  doc: ProseMirrorNode,
  blockId: string
): { node: ProseMirrorNode; pos: number } | null {
  let found: { node: ProseMirrorNode; pos: number } | null = null
  doc.descendants((node, pos) => {
    if (node.type.name === 'boxBlock' && node.attrs.blockId === blockId) {
      found = { node, pos }
      return false
    }
    return true
  })
  return found
}

export function dispatchBoxTagBindings(
  editor: Editor,
  pos: number,
  node: ProseMirrorNode,
  nextBindings: BoxTagBinding[]
): void {
  const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
    ...node.attrs,
    tagInstances: nextBindings,
    tags: getTagIdsFromBindings(nextBindings),
    updatedAt: Date.now(),
  })
  editor.view.dispatch(tr)
}

export function getBoxTagIdsByBlockId(editor: Editor, blockId: string): string[] {
  const match = findBoxBlockById(editor.state.doc, blockId)
  return match && Array.isArray(match.node.attrs.tags) ? match.node.attrs.tags : []
}

interface UseEditorTagsParams {
  editorId?: string
  editorRef: React.MutableRefObject<Editor | null>
  documentId: string
  documentTitle: string
  docRepo?: MaybeAsyncRepo<DocumentRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  blockRepo?: MaybeAsyncRepo<BlockRepository>
  tagRepo?: MaybeAsyncRepo<TagRepository>
  tagSchemaCache?: TagSchemaCacheReader
  externalTagVersion: number
}

export function useEditorTags({
  editorId,
  editorRef,
  documentId,
  documentTitle,
  docRepo,
  folderRepo,
  blockRepo,
  tagRepo,
  tagSchemaCache,
  externalTagVersion,
}: UseEditorTagsParams) {
  const [tagVersion, setTagVersion] = useState(0)
  const [schemaVersion, setSchemaVersion] = useState(0)
  const tagDataVersion = useAppStore((s) => s.tagDataVersion)
  const blockValuesStore = useMemo(() => new BlockValuesStore(), [])
  const blockValuesMapRef = useRef<Record<string, BlockTagValue[]>>({})
  const [allTags, setAllTags] = useState<Tag[]>([])
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [tagPropsMap, setTagPropsMap] = useState<Record<string, EffectiveTagProperty[]>>({})
  const [folderInheritedTags, setFolderInheritedTags] = useState<EffectiveTagInstance[]>([])
  const [docInheritedTags, setDocInheritedTags] = useState<EffectiveTagInstance[]>([])

  const updateBlockValuesMap = useCallback(
    (
      updater:
        | Record<string, BlockTagValue[]>
        | ((prev: Record<string, BlockTagValue[]>) => Record<string, BlockTagValue[]>)
    ) => {
      const prev = blockValuesStore.getMap()
      const next = typeof updater === 'function' ? updater(prev) : updater
      blockValuesMapRef.current = next
      blockValuesStore.setMap(next)
    },
    [blockValuesStore]
  )

  const bumpTagVersion = useCallback(() => setTagVersion((v) => v + 1), [])

  useEffect(() => {
    if (!tagSchemaCache) return
    return tagSchemaCache.subscribe(() => setSchemaVersion((v) => v + 1))
  }, [tagSchemaCache])

  const tagDefinitions = useMemo(() => {
    const defMap: Record<string, Tag> = {}
    for (const t of allTags) defMap[t.id] = t
    return defMap
  }, [allTags])

  const tagNamesMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const t of allTags) map[t.id] = t.name
    return map
  }, [allTags])

  // Load tag schema, presets & effective properties (cache fast-path with repo fallback)
  useEffect(() => {
    if (!tagRepo) {
      setAllTags([])
      setPresets([])
      setTagPropsMap({})
      return
    }
    let cancelled = false
    Promise.all([Promise.resolve(tagRepo.listTags()), Promise.resolve(tagRepo.listAllPresets())])
      .then(async ([tagsList, presetList]) => {
        if (cancelled) return
        setAllTags(tagsList)
        setPresets(presetList)

        if (tagSchemaCache) {
          setTagPropsMap(tagSchemaCache.getEffectivePropertiesMap())
          return
        }

        const defMap: Record<string, Tag> = {}
        for (const t of tagsList) defMap[t.id] = t

        const pMap: Record<string, EffectiveTagProperty[]> = {}
        for (const t of tagsList) {
          const seen = new Set<string>()
          const list: EffectiveTagProperty[] = []
          const directProps = await tagRepo.getTagProperties(t.id)
          if (cancelled) return
          for (const p of directProps) {
            if (!seen.has(p.id)) {
              seen.add(p.id)
              list.push({ ...p, inheritedFromTagId: null })
            }
          }
          const ancIds = await tagRepo.getAncestorTagIds(t.id)
          if (cancelled) return
          for (const ancId of ancIds) {
            const ancTag = defMap[ancId]
            const ancProps = await tagRepo.getTagProperties(ancId)
            if (cancelled) return
            for (const p of ancProps) {
              if (!seen.has(p.id)) {
                seen.add(p.id)
                list.push({
                  ...p,
                  tag_id: t.id,
                  inheritedFromTagId: ancId,
                  inheritedFromTagName: ancTag?.name,
                })
              }
            }
          }
          pMap[t.id] = list
        }
        if (!cancelled) setTagPropsMap(pMap)
      })
      .catch((err) => console.error('Failed to load editor tag schemas:', err))

    return () => {
      cancelled = true
    }
  }, [tagRepo, tagSchemaCache, tagVersion, externalTagVersion, schemaVersion, tagDataVersion])

  // Load folder & document inherited tags
  useEffect(() => {
    if (!tagRepo || !documentId) {
      setFolderInheritedTags([])
      setDocInheritedTags([])
      return
    }
    let cancelled = false
    ;(async () => {
      const doc = docRepo ? await docRepo.getDocument(documentId) : null
      if (cancelled) return
      const ancestorFolderIds =
        doc?.folder_id && folderRepo
          ? await folderRepo.getAncestorFolderIds(doc.folder_id, { includeSelf: true })
          : []
      if (cancelled) return

      const entities: Array<{ entityType: 'folder' | 'document'; entityId: string }> = [
        ...ancestorFolderIds.map((id) => ({ entityType: 'folder' as const, entityId: id })),
        { entityType: 'document' as const, entityId: documentId },
      ]
      const [batch, ancestorFolders] = await Promise.all([
        Promise.resolve(tagRepo.getBatchEntityTagsAndValues(entities)),
        Promise.all(
          ancestorFolderIds.map((fid) => Promise.resolve(folderRepo?.getFolder(fid) ?? null))
        ),
      ])
      if (cancelled) return

      const folderChain = ancestorFolderIds.map((fid, idx) => {
        const folder = ancestorFolders[idx]
        return {
          source: { entityType: 'folder' as const, entityId: fid, label: folder?.name || fid },
          bindings: batch.tagsByKey[`folder:${fid}`] || [],
          values: batch.valuesByKey[`folder:${fid}`] || [],
        }
      })

      const fInherited = resolveAncestorChainEffectiveTags(folderChain, tagPropsMap)
      const dInherited = resolveEffectiveTags(
        fInherited,
        batch.tagsByKey[`document:${documentId}`] || [],
        batch.valuesByKey[`document:${documentId}`] || [],
        { entityType: 'document', entityId: documentId, label: doc?.title || documentTitle },
        tagPropsMap
      )

      setFolderInheritedTags(fInherited)
      setDocInheritedTags(dInherited)
    })().catch((err) => console.error('Failed to load inherited document tags:', err))

    return () => {
      cancelled = true
    }
  }, [
    tagRepo,
    docRepo,
    folderRepo,
    documentId,
    documentTitle,
    tagPropsMap,
    tagVersion,
    externalTagVersion,
    schemaVersion,
  ])

  // Load block tag property values
  useEffect(() => {
    if (!blockRepo || !tagRepo || !documentId) return
    let cancelled = false
    ;(async () => {
      const blocks = await blockRepo.getBlocksByDocument(documentId)
      if (cancelled || blocks.length === 0) {
        if (!cancelled) updateBlockValuesMap({})
        return
      }
      const batch = await tagRepo.getBatchEntityTagsAndValues(
        blocks.map((b) => ({ entityType: 'block' as const, entityId: b.id }))
      )
      if (cancelled) return
      const valMap: Record<string, BlockTagValue[]> = {}
      for (const b of blocks) {
        valMap[b.id] = (batch.valuesByKey[`block:${b.id}`] || []).map((v) => ({
          block_id: v.entity_id,
          tag_id: v.tag_id,
          instance_id: v.instance_id,
          property_id: v.property_id,
          val_json: v.val_json,
          val_num_min: v.val_num_min,
          val_num_max: v.val_num_max,
        }))
      }
      updateBlockValuesMap(valMap)
    })().catch((err) => console.error('Failed to load block tag values:', err))

    return () => {
      cancelled = true
    }
  }, [blockRepo, tagRepo, documentId, tagVersion, externalTagVersion, updateBlockValuesMap])

  const allTagsRef = useRef<Tag[]>(allTags)
  const presetsRef = useRef<TagPreset[]>(presets)
  const tagPropsMapRef = useRef<Record<string, EffectiveTagProperty[]>>(tagPropsMap)
  const tagRepoRef = useRef(tagRepo)
  allTagsRef.current = allTags
  presetsRef.current = presets
  tagPropsMapRef.current = tagPropsMap
  tagRepoRef.current = tagRepo

  const persistAndMergeBlockTagValues = useCallback((records: BlockTagValue[]) => {
    if (records.length === 0) return
    const grouped: Record<string, BlockTagValue[]> = {}
    for (const record of records) {
      try {
        void Promise.resolve(tagRepoRef.current?.setBlockTagValue(record)).catch((err) =>
          console.error('Failed to save block tag value:', err)
        )
      } catch {
        // Ignore missing tag/property foreign keys when pasting deleted schemas
      }
      if (!grouped[record.block_id]) grouped[record.block_id] = []
      grouped[record.block_id].push(record)
    }
    updateBlockValuesMap((prev) => {
      const next = { ...prev }
      for (const [bId, vals] of Object.entries(grouped)) {
        const merged = new Map<string, BlockTagValue>()
        for (const item of next[bId] || []) {
          merged.set(`${item.tag_id}::${item.instance_id ?? ''}::${item.property_id}`, item)
        }
        for (const item of vals) {
          merged.set(`${item.tag_id}::${item.instance_id ?? ''}::${item.property_id}`, item)
        }
        next[bId] = Array.from(merged.values())
      }
      return next
    })
  }, [updateBlockValuesMap])

  const mergePeerTagValues = useCallback(
    (records: BlockTagValue[]) => {
      if (records.length === 0) return
      const grouped: Record<string, BlockTagValue[]> = {}
      for (const r of records) {
        if (!grouped[r.block_id]) grouped[r.block_id] = []
        grouped[r.block_id].push(r)
      }
      updateBlockValuesMap((prev) => {
        const next = { ...prev }
        for (const [bId, vals] of Object.entries(grouped)) {
          const merged = new Map<string, BlockTagValue>()
          for (const item of next[bId] || []) {
            merged.set(`${item.tag_id}::${item.instance_id ?? ''}::${item.property_id}`, item)
          }
          for (const item of vals) {
            merged.set(`${item.tag_id}::${item.instance_id ?? ''}::${item.property_id}`, item)
          }
          next[bId] = Array.from(merged.values())
        }
        return next
      })
    },
    [updateBlockValuesMap]
  )

  const removePeerTagValue = useCallback(
    (info: { blockId: string; tagId: string; propertyId?: string; instanceId?: string }) => {
      updateBlockValuesMap((prev) => {
        const existing = prev[info.blockId]
        if (!existing) return prev
        const next = existing.filter((v) => {
          if (v.tag_id !== info.tagId) return true
          if (info.instanceId !== undefined && (v.instance_id ?? '') !== info.instanceId) return true
          if (info.propertyId !== undefined && v.property_id !== info.propertyId) return true
          return false
        })
        return { ...prev, [info.blockId]: next }
      })
    },
    [updateBlockValuesMap]
  )

  const persistAndMergeBlockTagValuesRef = useRef(persistAndMergeBlockTagValues)
  persistAndMergeBlockTagValuesRef.current = persistAndMergeBlockTagValues

  const applyTagToBlocks = useCallback(
    (tag: Tag, target: BatchTagTarget) => {
      const editor = editorRef.current
      if (!editor) return
      const matches = resolveTargetBoxMatches(editor.state.doc, target)
      if (matches.length === 0) return

      const props = tagPropsMapRef.current[tag.id] || []
      const tr = editor.state.tr
      let changed = false
      for (const match of matches) {
        const existingId = typeof match.node.attrs.blockId === 'string' ? match.node.attrs.blockId : ''
        const bId = existingId || generateBlockId()
        const bindings = getBoxTagBindings(match.node.attrs)
        const blockValues = existingId ? blockValuesMapRef.current[existingId] || [] : []
        const hasIdentical = bindings.some((b) => {
          if (b.tagId !== tag.id || b.presetId) return false
          const instValues = blockValues.filter(
            (v) => v.tag_id === tag.id && (v.instance_id ?? '') === b.instanceId
          )
          return areTagPropertiesEqual(instValues, {}, props)
        })
        if (!hasIdentical) {
          const hasPrimary = bindings.some((b) => b.tagId === tag.id && b.instanceId === '')
          const nextInstanceId = hasPrimary ? generateTagInstanceId() : ''
          const nextBindings = [...bindings, { instanceId: nextInstanceId, tagId: tag.id }]
          tr.setNodeMarkup(match.pos, undefined, {
            ...match.node.attrs,
            blockId: bId,
            tagInstances: nextBindings,
            tags: getTagIdsFromBindings(nextBindings),
            updatedAt: Date.now(),
          })
          changed = true
        }
      }
      if (changed) {
        tr.setMeta('keepMultiSelect', true)
        editor.view.dispatch(tr)
      }
    },
    [editorRef]
  )

  const applyTagToBlock = useCallback(
    (tag: Tag, targetBlockId: string) => {
      applyTagToBlocks(tag, [targetBlockId])
    },
    [applyTagToBlocks]
  )

  const applyPresetToBlocks = useCallback(
    (preset: TagPreset, target: BatchTagTarget) => {
      const editor = editorRef.current
      if (!editor) return
      const matches = resolveTargetBoxMatches(editor.state.doc, target)
      if (matches.length === 0) return

      const props = tagPropsMapRef.current[preset.tag_id] || []
      const tr = editor.state.tr
      const recordsToUpdate: BlockTagValue[] = []
      let changed = false

      for (const match of matches) {
        const existingId = typeof match.node.attrs.blockId === 'string' ? match.node.attrs.blockId : ''
        const bId = existingId || generateBlockId()
        const bindings = getBoxTagBindings(match.node.attrs)
        const blockValues = existingId ? blockValuesMapRef.current[existingId] || [] : []
        const hasIdentical = bindings.some((b) => {
          if (b.tagId !== preset.tag_id) return false
          if ((b.presetId ?? '') !== preset.id) return false
          const instValues = blockValues.filter(
            (v) => v.tag_id === preset.tag_id && (v.instance_id ?? '') === b.instanceId
          )
          return areTagPropertiesEqual(instValues, preset.preset_values || {}, props)
        })
        if (!hasIdentical) {
          const addedInstanceId = generateTagInstanceId()
          const nextBindings = [
            ...bindings,
            { instanceId: addedInstanceId, tagId: preset.tag_id, presetId: preset.id },
          ]
          tr.setNodeMarkup(match.pos, undefined, {
            ...match.node.attrs,
            blockId: bId,
            tagInstances: nextBindings,
            tags: getTagIdsFromBindings(nextBindings),
            updatedAt: Date.now(),
          })
          changed = true
          if (tagRepoRef.current) {
            for (const [propId, val] of Object.entries(preset.preset_values || {})) {
              if (val === undefined || val === null || val === '') continue
              recordsToUpdate.push({
                block_id: bId,
                tag_id: preset.tag_id,
                instance_id: addedInstanceId,
                property_id: propId,
                val_json: JSON.stringify(val),
                val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
                val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
              })
            }
          }
        }
      }

      if (changed) {
        tr.setMeta('keepMultiSelect', true)
        editor.view.dispatch(tr)
      }
      if (recordsToUpdate.length > 0) {
        persistAndMergeBlockTagValues(recordsToUpdate)
      }
    },
    [editorRef, persistAndMergeBlockTagValues]
  )

  const applyPresetToBlock = useCallback(
    (preset: TagPreset, targetBlockId: string) => {
      applyPresetToBlocks(preset, [targetBlockId])
    },
    [applyPresetToBlocks]
  )

  const handleOverrideInheritedTag = useCallback(
    (targetBlockId: string, item: EffectiveTagInstance) => {
      const editor = editorRef.current
      if (!editor || !targetBlockId) return
      const match = findBoxBlockById(editor.state.doc, targetBlockId)
      if (!match) return

      const bindings = getBoxTagBindings(match.node.attrs)
      const exists = bindings.some(
        (b) => b.tagId === item.tagId && b.instanceId === item.instanceId
      )
      if (!exists) {
        dispatchBoxTagBindings(editor, match.pos, match.node, [
          ...bindings,
          {
            instanceId: item.instanceId,
            tagId: item.tagId,
            ...(item.presetId ? { presetId: item.presetId } : {}),
          },
        ])
      }
    },
    [editorRef]
  )

  const handleRemoveTag = useCallback(
    (targetBlockId: string, tagIdToRemove: string, instanceIdToRemove?: string) => {
      const editor = editorRef.current
      if (!editor || !targetBlockId) return
      const match = findBoxBlockById(editor.state.doc, targetBlockId)
      const syncGroupId =
        match && typeof match.node.attrs.syncGroupId === 'string' && match.node.attrs.syncGroupId
          ? match.node.attrs.syncGroupId
          : null
      if (match) {
        const bindings = getBoxTagBindings(match.node.attrs)
        const nextBindings = bindings.filter(
          (b) =>
            !(
              b.tagId === tagIdToRemove &&
              (instanceIdToRemove === undefined || b.instanceId === instanceIdToRemove)
            )
        )
        dispatchBoxTagBindings(editor, match.pos, match.node, nextBindings)
      }

      if (tagRepo) {
        if (instanceIdToRemove !== undefined) {
          void Promise.resolve(
            tagRepo.deleteBlockTagInstanceValues(targetBlockId, tagIdToRemove, instanceIdToRemove)
          ).catch((err) => console.error('Failed to delete block tag values:', err))
          if (syncGroupId && blockRepo) {
            void Promise.resolve(
              blockRepo.propagateSyncGroupDeleteInstanceValues(
                syncGroupId,
                targetBlockId,
                tagIdToRemove,
                instanceIdToRemove
              )
            ).catch(() => {})
          }
        }
        if (editorId) {
          broadcastPeerTagValueDeleted(editorId, documentId, {
            blockId: targetBlockId,
            tagId: tagIdToRemove,
            instanceId: instanceIdToRemove,
          })
        }
        updateBlockValuesMap((prev) => {
          const next = (prev[targetBlockId] || []).filter(
            (v) =>
              !(
                v.tag_id === tagIdToRemove &&
                (instanceIdToRemove === undefined || (v.instance_id ?? '') === instanceIdToRemove)
              )
          )
          return { ...prev, [targetBlockId]: next }
        })
      }
    },
    [editorRef, tagRepo, blockRepo, editorId, documentId, updateBlockValuesMap]
  )

  const handleUpdatePropertyValue = useCallback(
    (
      blockId: string,
      tagId: string,
      propertyId: string,
      rawVal: any,
      numMin?: number,
      numMax?: number,
      instanceId: string = ''
    ) => {
      if (!tagRepo || !blockId) return
      const isEmpty =
        rawVal === undefined ||
        rawVal === null ||
        rawVal === '' ||
        (Array.isArray(rawVal) && rawVal.length === 0)

      const existing = blockValuesMapRef.current[blockId] || []
      const filtered = existing.filter(
        (v) =>
          !(
            v.tag_id === tagId &&
            (v.instance_id ?? '') === instanceId &&
            v.property_id === propertyId
          )
      )

      const liveMatch = editorRef.current ? findBoxBlockById(editorRef.current.state.doc, blockId) : null
      const liveSyncGroupId =
        liveMatch && typeof liveMatch.node.attrs.syncGroupId === 'string' && liveMatch.node.attrs.syncGroupId
          ? liveMatch.node.attrs.syncGroupId
          : null

      let nextBlockValues: BlockTagValue[]
      if (isEmpty) {
        void Promise.resolve(
          tagRepo.deleteBlockTagValue(blockId, tagId, propertyId, instanceId)
        ).catch((err) => console.error('Failed to delete block tag value:', err))
        if (liveSyncGroupId && blockRepo) {
          void Promise.resolve(
            blockRepo.propagateSyncGroupTagValue(liveSyncGroupId, blockId, {
              tag_id: tagId,
              instance_id: instanceId,
              property_id: propertyId,
              val_json: null,
            })
          ).catch(() => {})
        }
        if (editorId) {
          broadcastPeerTagValueDeleted(editorId, documentId, {
            blockId,
            tagId,
            propertyId,
            instanceId,
          })
        }
        nextBlockValues = filtered
      } else {
        const record: BlockTagValue = {
          block_id: blockId,
          tag_id: tagId,
          instance_id: instanceId,
          property_id: propertyId,
          val_json: JSON.stringify(rawVal),
          val_num_min: numMin,
          val_num_max: numMax,
        }
        void Promise.resolve(tagRepo.setBlockTagValue(record)).catch((err) =>
          console.error('Failed to set block tag value:', err)
        )
        if (liveSyncGroupId && blockRepo) {
          void Promise.resolve(
            blockRepo.propagateSyncGroupTagValue(liveSyncGroupId, blockId, {
              tag_id: tagId,
              instance_id: instanceId,
              property_id: propertyId,
              val_json: record.val_json,
              val_num_min: numMin ?? null,
              val_num_max: numMax ?? null,
            })
          ).catch(() => {})
        }
        if (liveSyncGroupId) {
          broadcastSyncGroupTagValues(liveSyncGroupId, blockId, [record])
        }
        if (editorId) {
          broadcastPeerTagValues(editorId, documentId, [record])
        }
        nextBlockValues = [...filtered, record]
      }

      // Check if this edited tag instance no longer matches its bound preset, or now matches another instance
      let mergedIntoOther = false
      let unboundPreset = false
      let effectivePresetId: string | undefined
      const editor = editorRef.current
      if (editor) {
        const match = findBoxBlockById(editor.state.doc, blockId)
        if (match) {
          const props = tagPropsMapRef.current[tagId] || []
          const editedInstValues = nextBlockValues.filter(
            (v) => v.tag_id === tagId && (v.instance_id ?? '') === instanceId
          )
          const bindings = getBoxTagBindings(match.node.attrs)
          const currentBinding = bindings.find(
            (b) => b.tagId === tagId && b.instanceId === instanceId
          )
          effectivePresetId = currentBinding?.presetId

          if (currentBinding?.presetId) {
            const boundPreset = presetsRef.current.find((p) => p.id === currentBinding.presetId)
            if (boundPreset && !doesValuesMatchPreset(editedInstValues, boundPreset, props)) {
              effectivePresetId = undefined
              unboundPreset = true
            }
          }

          const matchingOther = bindings.find((b) => {
            if (b.tagId !== tagId || b.instanceId === instanceId) return false
            if ((b.presetId ?? '') !== (effectivePresetId ?? '')) return false
            const otherValues = nextBlockValues.filter(
              (v) => v.tag_id === tagId && (v.instance_id ?? '') === b.instanceId
            )
            return areTagPropertiesEqual(editedInstValues, otherValues, props)
          })

          if (matchingOther) {
            mergedIntoOther = true
            dispatchBoxTagBindings(
              editor,
              match.pos,
              match.node,
              bindings.filter((b) => !(b.tagId === tagId && b.instanceId === instanceId))
            )
          } else if (unboundPreset) {
            dispatchBoxTagBindings(
              editor,
              match.pos,
              match.node,
              bindings.map((b) =>
                b.tagId === tagId && b.instanceId === instanceId
                  ? { instanceId: b.instanceId, tagId: b.tagId }
                  : b
              )
            )
          }
        }
      }

      if (mergedIntoOther) {
        void Promise.resolve(tagRepo.deleteBlockTagInstanceValues(blockId, tagId, instanceId)).catch(
          () => {}
        )
        nextBlockValues = nextBlockValues.filter(
          (v) => !(v.tag_id === tagId && (v.instance_id ?? '') === instanceId)
        )
      } else if (unboundPreset) {
        void Promise.resolve(
          tagRepo.updateBlockTagInstancePreset(blockId, tagId, instanceId, null)
        ).catch(() => {})
      }

      updateBlockValuesMap((prev) => ({ ...prev, [blockId]: nextBlockValues }))
    },
    [editorRef, tagRepo, blockRepo, editorId, documentId, updateBlockValuesMap]
  )

  const handleCreateTagForBlocks = useCallback(
    async (name: string, target: BatchTagTarget) => {
      if (!tagRepo) return
      const isEmpty = Array.isArray(target)
        ? target.length === 0
        : (target.blockIds?.length ?? 0) === 0 && (target.positions?.length ?? 0) === 0
      if (isEmpty) return
      const [liveTags, trashedTags] = await Promise.all([
        Promise.resolve(tagRepo.listTags()),
        Promise.resolve(tagRepo.listTrashedTags()),
      ])
      const existingIds = new Set<string>([...liveTags, ...trashedTags].map((t) => t.id))
      const newTag = await tagRepo.createTag({
        id: generateUniqueEntityUid('tag_', name, existingIds),
        name,
        color: '#8b5cf6',
      })
      bumpTagVersion()
      applyTagToBlocks(newTag, target)
    },
    [tagRepo, bumpTagVersion, applyTagToBlocks]
  )

  const handleCreateTag = useCallback(
    async (name: string, targetBlockId: string) => {
      await handleCreateTagForBlocks(name, [targetBlockId])
    },
    [handleCreateTagForBlocks]
  )

  const onSelectTagRef = useRef<(tag: Tag, blockId: string) => void>(() => {})
  const onSelectPresetRef = useRef<(preset: TagPreset, blockId: string) => void>(() => {})
  onSelectTagRef.current = applyTagToBlock
  onSelectPresetRef.current = applyPresetToBlock

  return {
    allTags,
    presets,
    tagPropsMap,
    tagDefinitions,
    tagNamesMap,
    folderInheritedTags,
    docInheritedTags,
    blockValuesStore,
    allTagsRef,
    presetsRef,
    blockValuesMapRef,
    persistAndMergeBlockTagValuesRef,
    onSelectTagRef,
    onSelectPresetRef,
    bumpTagVersion,
    applyTagToBlock,
    applyTagToBlocks,
    applyPresetToBlock,
    applyPresetToBlocks,
    handleOverrideInheritedTag,
    handleRemoveTag,
    handleUpdatePropertyValue,
    handleCreateTag,
    handleCreateTagForBlocks,
    mergePeerTagValues,
    removePeerTagValue,
  }
}
