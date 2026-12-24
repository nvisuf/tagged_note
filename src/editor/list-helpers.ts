import type { Node as ProseMirrorNode, NodeType, Schema } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'

export type ListContainerTypeName = 'bulletList' | 'orderedList' | 'taskList'

export const LIST_CONTAINER_TYPES = new Set<string>(['bulletList', 'orderedList', 'taskList'])
export const LIST_ITEM_TYPES = new Set<string>(['listItem', 'taskItem'])

export function isListContainerType(typeName: string): typeName is ListContainerTypeName {
  return LIST_CONTAINER_TYPES.has(typeName)
}

export function isListItemType(typeName: string): boolean {
  return LIST_ITEM_TYPES.has(typeName)
}

export function getParentListTypeName(
  doc: ProseMirrorNode,
  pos: number
): ListContainerTypeName | null {
  if (!Number.isInteger(pos) || pos < 0 || pos >= doc.content.size) return null
  const $pos = doc.resolve(pos)
  const parentName = $pos.parent.type.name
  return isListContainerType(parentName) ? parentName : null
}

export function defaultListContainerForItem(itemTypeName: string): ListContainerTypeName {
  return itemTypeName === 'taskItem' ? 'taskList' : 'bulletList'
}

export function coerceListItemForContainer(
  item: ProseMirrorNode,
  targetContainerType: ListContainerTypeName,
  schema: Schema
): ProseMirrorNode {
  if (targetContainerType === 'taskList') {
    if (item.type.name === 'taskItem') return item
    const taskItemType = schema.nodes.taskItem
    if (!taskItemType) return item
    return taskItemType.create({ checked: false }, item.content)
  }
  if (item.type.name === 'listItem') return item
  const listItemType = schema.nodes.listItem
  if (!listItemType) return item
  return listItemType.create(null, item.content)
}

export function wrapListItemsForBlockContainer(
  items: Array<{ node: ProseMirrorNode; sourceListType?: ListContainerTypeName | null }>,
  schema: Schema
): ProseMirrorNode[] {
  const result: ProseMirrorNode[] = []
  let pendingType: ListContainerTypeName | null = null
  let pendingItems: ProseMirrorNode[] = []

  const flush = () => {
    if (!pendingType || pendingItems.length === 0) {
      pendingType = null
      pendingItems = []
      return
    }
    const listType = schema.nodes[pendingType]
    if (listType) {
      result.push(listType.create(null, pendingItems))
    } else {
      result.push(...pendingItems)
    }
    pendingType = null
    pendingItems = []
  }

  for (const entry of items) {
    if (isListItemType(entry.node.type.name)) {
      const targetType = entry.sourceListType ?? defaultListContainerForItem(entry.node.type.name)
      const coerced = coerceListItemForContainer(entry.node, targetType, schema)
      if (pendingType === targetType) {
        pendingItems.push(coerced)
      } else {
        flush()
        pendingType = targetType
        pendingItems = [coerced]
      }
    } else {
      flush()
      result.push(entry.node)
    }
  }
  flush()

  return result
}

export function deleteNodeAndPruneEmptyLists(
  tr: Transaction,
  mappedStart: number,
  mappedEnd: number,
  paragraphType?: NodeType
): number {
  let delStart = mappedStart
  let delEnd = mappedEnd
  let $cur = tr.doc.resolve(delStart)

  while (
    $cur.depth >= 1 &&
    isListContainerType($cur.parent.type.name) &&
    $cur.parent.childCount === 1
  ) {
    delStart = $cur.before($cur.depth)
    delEnd = $cur.after($cur.depth)
    $cur = tr.doc.resolve(delStart)
  }

  if (
    $cur.depth >= 1 &&
    $cur.parent.type.name === 'column' &&
    $cur.parent.childCount === 1
  ) {
    delStart = $cur.before($cur.depth)
    delEnd = $cur.after($cur.depth)
    $cur = tr.doc.resolve(delStart)
    if (
      $cur.depth >= 1 &&
      $cur.parent.type.name === 'columnLayout' &&
      $cur.parent.childCount === 1
    ) {
      delStart = $cur.before($cur.depth)
      delEnd = $cur.after($cur.depth)
      $cur = tr.doc.resolve(delStart)
    }
  }

  if (
    $cur.depth > 0 &&
    $cur.parent.childCount === 1 &&
    paragraphType &&
    $cur.parent.type.contentMatch.matchType(paragraphType)
  ) {
    tr.replaceWith(delStart, delEnd, paragraphType.create())
    return delStart + 1
  }

  tr.delete(delStart, delEnd)
  return delStart
}

export type DropListContext =
  | {
      listDepth: number
      listContainerType: ListContainerTypeName
      directInList: true
      itemDepth: null
      itemPos: null
      itemNode: null
    }
  | {
      listDepth: number
      listContainerType: ListContainerTypeName
      directInList: false
      itemDepth: number
      itemPos: number
      itemNode: ProseMirrorNode
    }

export function findDropListContext(doc: ProseMirrorNode, pos: number): DropListContext | null {
  const clamped = Math.min(Math.max(0, pos), doc.content.size)
  const $pos = doc.resolve(clamped)
  const parentName = $pos.parent.type.name
  if (isListContainerType(parentName)) {
    return {
      listDepth: $pos.depth,
      listContainerType: parentName,
      directInList: true,
      itemDepth: null,
      itemPos: null,
      itemNode: null,
    }
  }
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d)
    if (isListItemType(node.type.name) && d - 1 >= 1) {
      const containerName = $pos.node(d - 1).type.name
      if (isListContainerType(containerName)) {
        return {
          listDepth: d - 1,
          listContainerType: containerName,
          directInList: false,
          itemDepth: d,
          itemPos: $pos.before(d),
          itemNode: node,
        }
      }
    }
  }
  return null
}

export function findOutermostListDepthInBox(doc: ProseMirrorNode, pos: number): number | null {
  const clamped = Math.min(Math.max(0, pos), doc.content.size)
  const $pos = doc.resolve(clamped)
  let outermost: number | null = null
  for (let d = $pos.depth; d >= 1; d--) {
    const name = $pos.node(d).type.name
    if (name === 'boxBlock' || name === 'column') break
    if (isListContainerType(name)) {
      outermost = d
    }
  }
  return outermost
}
