import React from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TagBadge } from '../../components/tags/TagBadge'
import {
  formatSpatialSourceLabel,
  resolveEffectiveTags,
  type EffectiveTagInstance,
} from '../../services/tag-inheritance'
import type { Tag } from '../../types/domain'
import { getBoxTagBindings } from '../../utils/tag-instance'
import type { BoxEditorContextValue } from './BoxEditorContext'

function getFallbackTag(ctx: BoxEditorContextValue, tagId: string): Tag {
  return (
    ctx.tagDefinitions[tagId] || {
      id: tagId,
      name: tagId,
      color: '#8b5cf6',
      created_at: 0,
      updated_at: 0,
      deleted_at: null,
    }
  )
}

export function collectBoxChainBlockIds(
  editor: Editor,
  pos: number | undefined,
  blockId: string
): string[] {
  const ids: string[] = []
  if (blockId) ids.push(blockId)
  if (typeof pos === 'number' && pos >= 0 && pos <= editor.state.doc.content.size) {
    const $pos = editor.state.doc.resolve(pos)
    for (let d = 1; d <= $pos.depth; d++) {
      const ancestor = $pos.node(d)
      if (ancestor.type.name === 'boxBlock') {
        const ancestorBlockId = (ancestor.attrs.blockId as string) || ''
        if (ancestorBlockId) ids.push(ancestorBlockId)
      }
    }
  }
  return ids
}

export function collectAncestorBoxBlockIds(
  editor: Editor,
  pos: number | undefined
): string[] {
  const ids: string[] = []
  if (typeof pos === 'number' && pos >= 0 && pos <= editor.state.doc.content.size) {
    const $pos = editor.state.doc.resolve(pos)
    for (let d = 1; d <= $pos.depth; d++) {
      const ancestor = $pos.node(d)
      if (ancestor.type.name === 'boxBlock') {
        const ancestorBlockId = (ancestor.attrs.blockId as string) || ''
        if (ancestorBlockId) ids.push(ancestorBlockId)
      }
    }
  }
  return ids
}

export function resolveAncestorBoxEffectiveTags({
  editor,
  pos,
  ctx,
}: {
  editor: Editor
  pos: number | undefined
  ctx: BoxEditorContextValue
}): EffectiveTagInstance[] {
  let ancestorEffective = ctx.docInheritedTags || []

  if (typeof pos === 'number' && pos >= 0 && pos <= editor.state.doc.content.size) {
    const $pos = editor.state.doc.resolve(pos)
    for (let d = 1; d <= $pos.depth; d++) {
      const ancestor = $pos.node(d)
      if (ancestor.type.name === 'boxBlock') {
        const ancestorBlockId = (ancestor.attrs.blockId as string) || ''
        const ancestorBindings = getBoxTagBindings(ancestor.attrs)
        const ancestorBlockValues = ctx.blockValuesStore.getBlockValues(ancestorBlockId)
        ancestorEffective = resolveEffectiveTags(
          ancestorEffective,
          ancestorBindings,
          ancestorBlockValues,
          { entityType: 'block', entityId: ancestorBlockId || `depth_${d}` },
          ctx.tagProperties
        )
      }
    }
  }

  return ancestorEffective
}

export function resolveBoxEffectiveTags({
  editor,
  node,
  pos,
  blockId,
  ctx,
}: {
  editor: Editor
  node: ProseMirrorNode
  pos: number | undefined
  blockId: string
  ctx: BoxEditorContextValue
}): EffectiveTagInstance[] {
  const tagBindings = getBoxTagBindings(node.attrs)
  const blockValues = ctx.blockValuesStore.getBlockValues(blockId)
  const ancestorEffective = resolveAncestorBoxEffectiveTags({ editor, pos, ctx })

  return resolveEffectiveTags(
    ancestorEffective,
    tagBindings,
    blockValues,
    { entityType: 'block', entityId: blockId },
    ctx.tagProperties
  )
}

export const BoxOwnTagBadges: React.FC<{
  items: EffectiveTagInstance[]
  blockId: string
  ctx: BoxEditorContextValue
}> = ({ items, blockId, ctx }) => (
  <>
    {items.map((item) => (
      <TagBadge
        key={`${item.tagId}::${item.instanceId}`}
        tag={getFallbackTag(ctx, item.tagId)}
        presetId={item.presetId}
        properties={ctx.tagProperties[item.tagId] || []}
        values={item.values}
        propertySources={item.propertySources}
        presets={ctx.presets}
        allTags={ctx.allTags}
        onNavigateToTag={ctx.onNavigateToTag}
        onUpdateValue={(propId, rawVal, numMin, numMax) =>
          ctx.onUpdatePropertyValue(
            blockId,
            item.tagId,
            propId,
            rawVal,
            numMin,
            numMax,
            item.instanceId
          )
        }
        onRemove={() => ctx.onRemoveTag(blockId, item.tagId, item.instanceId)}
      />
    ))}
  </>
)

export const BoxInheritedTagBadges: React.FC<{
  items: EffectiveTagInstance[]
  blockId: string
  ctx: BoxEditorContextValue
  keyPrefix: string
}> = ({ items, blockId, ctx, keyPrefix }) => (
  <>
    {items.map((item) => (
      <TagBadge
        key={`${keyPrefix}-${item.source.entityType}-${item.source.entityId}-${item.tagId}::${item.instanceId}`}
        tag={getFallbackTag(ctx, item.tagId)}
        presetId={item.presetId}
        properties={ctx.tagProperties[item.tagId] || []}
        values={item.values}
        presets={ctx.presets}
        allTags={ctx.allTags}
        inherited
        inheritedSourceLabel={formatSpatialSourceLabel(item.inheritedFrom ?? item.source)}
        onOverride={
          item.instanceId !== '' && ctx.onOverrideInheritedTag && blockId
            ? () => ctx.onOverrideInheritedTag!(blockId, item)
            : undefined
        }
      />
    ))}
  </>
)
