import type { Editor } from '@tiptap/core'
import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { generateBlockId } from '../block-operations'

export interface SelectedBlockInfo {
  node: ProseMirrorNode
  pos: number
  endPos: number
}

/**
 * Finds the nearest ancestor `blockContainer` for a resolved position.
 */
export function findNearestBlockContainer($pos: ResolvedPos): {
  node: ProseMirrorNode
  pos: number
  depth: number
} | null {
  for (let d = $pos.depth; d >= 1; d--) {
    const n = $pos.node(d)
    if (n.type.name === 'blockContainer') {
      return { node: n, pos: $pos.before(d), depth: d }
    }
  }
  return null
}

/**
 * Returns a human-readable label for a blockContainer's type.
 */
export function getBlockTypeLabel(node: ProseMirrorNode): string {
  const body = node.firstChild
  const childBlockCount = Math.max(0, node.childCount - 1)
  const suffix = childBlockCount > 0 ? ` · 含${childBlockCount}子块` : ''

  if (!body || body.type.name !== 'blockBody') return `复合块${suffix}`
  if (body.childCount > 1) return `融合块(${body.childCount}段)${suffix}`

  const child = body.firstChild
  if (!child) return `空块${suffix}`

  let base = child.type.name
  switch (child.type.name) {
    case 'paragraph':
      base = '段落'
      break
    case 'heading':
      base = `H${child.attrs.level || 1} 标题`
      break
    case 'bulletList':
      base = '无序列表项'
      break
    case 'orderedList':
      base = '有序列表项'
      break
    case 'blockquote':
      base = '引用块'
      break
    case 'codeBlock':
      base = '代码块'
      break
    case 'image':
      base = child.attrs.mediaType === 'video' ? '视频' : child.attrs.mediaType === 'audio' ? '音频' : '图片'
      break
  }
  return `${base}${suffix}`
}

/**
 * Returns all top-level blockContainer nodes that intersect with the current selection.
 */
export function getSelectedTopLevelBlocks(editor: Editor): SelectedBlockInfo[] {
  const { doc, selection } = editor.state
  const { from, to } = selection
  const selectedBlocks: SelectedBlockInfo[] = []

  doc.forEach((node, pos) => {
    const endPos = pos + node.nodeSize
    const overlaps = Math.max(from, pos) < Math.min(to, endPos)
    const isInside = from >= pos && to <= endPos

    if (overlaps || (from === to && isInside)) {
      selectedBlocks.push({ node, pos, endPos })
    }
  })

  return selectedBlocks
}

/**
 * Mode B-1 (Nest as parent/child):
 * Keeps the first selected block as the parent blockContainer, and moves subsequent selected blocks
 * inside it as child blockContainers. Every block preserves its own blockId, timestamps, and tags!
 */
export function nestSelectedBlocks(editor: Editor): boolean {
  const selected = getSelectedTopLevelBlocks(editor)
  if (selected.length <= 1) return false

  const first = selected[0]
  const rest = selected.slice(1)
  const blockContainerType = editor.schema.nodes.blockContainer
  if (!blockContainerType) return false

  const existingChildren: ProseMirrorNode[] = []
  first.node.forEach((child) => existingChildren.push(child))

  const nestedChildren = [...existingChildren, ...rest.map((r) => r.node)]

  const newParent = blockContainerType.create(
    {
      ...first.node.attrs,
      collapsed: false,
      updatedAt: Date.now(),
    },
    Fragment.fromArray(nestedChildren)
  )

  const tr = editor.state.tr
  tr.setMeta('blockContainerMerged', true)
  tr.replaceWith(first.pos, first.endPos, newParent)

  const sizeDiff = newParent.nodeSize - first.node.nodeSize
  tr.delete(rest[0].pos + sizeDiff, rest[rest.length - 1].endPos + sizeDiff)

  editor.view.dispatch(tr)
  return true
}

/**
 * Mode B-2 (Flatten/Fuse into one blockBody):
 * Fuses the blockBody content of all selected blocks into the first block's blockBody,
 * unions all tags, preserves any child blockContainers, and deletes the extra outer containers.
 */
export function mergeSelectedBlocks(editor: Editor): boolean {
  const selected = getSelectedTopLevelBlocks(editor)
  if (selected.length <= 1) return false

  const first = selected[0]
  const rest = selected.slice(1)

  const blockContainerType = editor.schema.nodes.blockContainer
  const blockBodyType = editor.schema.nodes.blockBody
  if (!blockContainerType || !blockBodyType) return false

  const allTags = new Set<string>(Array.isArray(first.node.attrs.tags) ? first.node.attrs.tags : [])
  const fusedBodyNodes: ProseMirrorNode[] = []
  const preservedSubContainers: ProseMirrorNode[] = []

  const collectFromContainer = (container: ProseMirrorNode) => {
    const tags: string[] = Array.isArray(container.attrs.tags) ? container.attrs.tags : []
    tags.forEach((t) => allTags.add(t))

    container.forEach((child, _off, idx) => {
      if (idx === 0 && child.type === blockBodyType) {
        child.forEach((bodyChild) => fusedBodyNodes.push(bodyChild))
      } else if (child.type === blockContainerType) {
        preservedSubContainers.push(child)
      }
    })
  }

  collectFromContainer(first.node)
  rest.forEach((r) => collectFromContainer(r.node))

  const newBody = blockBodyType.create(null, Fragment.fromArray(fusedBodyNodes))
  const newFirstNode = blockContainerType.create(
    {
      ...first.node.attrs,
      tags: Array.from(allTags),
      updatedAt: Date.now(),
    },
    Fragment.fromArray([newBody, ...preservedSubContainers])
  )

  const tr = editor.state.tr
  tr.setMeta('blockContainerMerged', true)
  tr.replaceWith(first.pos, first.endPos, newFirstNode)

  const sizeDiff = newFirstNode.nodeSize - first.node.nodeSize
  tr.delete(rest[0].pos + sizeDiff, rest[rest.length - 1].endPos + sizeDiff)

  editor.view.dispatch(tr)
  return true
}

/**
 * Enter key behavior:
 * - Inside codeBlock or a fused multi-node blockBody (`body.childCount > 1`):
 *   returns `false` so ProseMirror handles Enter inside blockBody.
 * - Otherwise: splits out a new sibling `blockContainer` at the current nesting level
 *   (new blockId, empty tags). If inside a list item, continues the list in the new blockContainer.
 */
export function handleEnterInBlockContainer(editor: Editor): boolean {
  const { state } = editor
  const { $from } = state.selection
  const nearest = findNearestBlockContainer($from)
  if (!nearest) return false

  const containerNode = nearest.node
  const bodyNode = containerNode.firstChild
  if (!bodyNode || bodyNode.type.name !== 'blockBody') return false

  // Fused multi-node blockBody -> Enter creates new paragraph/item inside blockBody
  if (bodyNode.childCount > 1) {
    return false
  }

  const onlyContent = bodyNode.firstChild
  if (!onlyContent) return false

  if (onlyContent.type.name === 'codeBlock') {
    return false
  }

  if (onlyContent.type.name === 'bulletList' || onlyContent.type.name === 'orderedList') {
    return splitSingleListBlockOnEnter(editor, containerNode, nearest.pos, bodyNode)
  }

  return splitBlockAtCursorWithinSameLevel(editor, containerNode, nearest.pos, bodyNode)
}

function splitSingleListBlockOnEnter(
  editor: Editor,
  containerNode: ProseMirrorNode,
  containerPos: number,
  bodyNode: ProseMirrorNode
): boolean {
  const { state, view } = editor
  const { selection, schema } = state
  const { $from } = selection
  const blockContainerType = schema.nodes.blockContainer
  const blockBodyType = schema.nodes.blockBody
  const paragraphType = schema.nodes.paragraph
  const listItemType = schema.nodes.listItem

  if (!blockContainerType || !blockBodyType || !paragraphType || !listItemType) return false

  const listNode = bodyNode.firstChild!
  const currentParagraph = $from.parent
  const offsetInParent = $from.parentOffset
  const containerEnd = containerPos + containerNode.nodeSize
  const now = Date.now()

  // Preserve any nested sub-containers on the first container
  const subContainers: ProseMirrorNode[] = []
  containerNode.forEach((c, _off, idx) => {
    if (idx > 0) subContainers.push(c)
  })

  // Empty list item -> convert to plain paragraph in current blockContainer
  if (listNode.childCount === 1 && currentParagraph.textContent.length === 0) {
    const newBody = blockBodyType.create(null, paragraphType.create())
    const updated = blockContainerType.create(
      { ...containerNode.attrs, updatedAt: now },
      Fragment.fromArray([newBody, ...subContainers])
    )
    const tr = state.tr
    tr.replaceWith(containerPos, containerEnd, updated)
    tr.setSelection(TextSelection.near(tr.doc.resolve(containerPos + 3)))
    view.dispatch(tr)
    return true
  }

  const beforeSlice = currentParagraph.content.cut(0, offsetInParent)
  const afterSlice = currentParagraph.content.cut(offsetInParent)

  const firstList = listNode.type.create(
    listNode.attrs,
    listItemType.create(null, paragraphType.create(null, beforeSlice))
  )
  const secondList = listNode.type.create(
    listNode.attrs,
    listItemType.create(null, paragraphType.create(null, afterSlice))
  )

  const firstContainer = blockContainerType.create(
    { ...containerNode.attrs, updatedAt: now },
    Fragment.fromArray([blockBodyType.create(null, firstList), ...subContainers])
  )
  const secondContainer = blockContainerType.create(
    { blockId: generateBlockId(), createdAt: now, updatedAt: now, tags: [], collapsed: false },
    blockBodyType.create(null, secondList)
  )

  const tr = state.tr
  tr.replaceWith(containerPos, containerEnd, [firstContainer, secondContainer])
  const targetPos = containerPos + firstContainer.nodeSize + 4
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(targetPos, tr.doc.content.size))))
  view.dispatch(tr)
  return true
}

function splitBlockAtCursorWithinSameLevel(
  editor: Editor,
  containerNode: ProseMirrorNode,
  containerPos: number,
  bodyNode: ProseMirrorNode
): boolean {
  const { state, view } = editor
  const { selection, schema } = state
  const { $from } = selection
  const blockContainerType = schema.nodes.blockContainer
  const blockBodyType = schema.nodes.blockBody
  const paragraphType = schema.nodes.paragraph

  if (!blockContainerType || !blockBodyType || !paragraphType) return false

  const onlyContent = bodyNode.firstChild
  const containerEnd = containerPos + containerNode.nodeSize
  const now = Date.now()
  const newBlockAttrs = {
    blockId: generateBlockId(),
    createdAt: now,
    updatedAt: now,
    tags: [],
    collapsed: false,
  }

  const subContainers: ProseMirrorNode[] = []
  containerNode.forEach((c, _off, idx) => {
    if (idx > 0) subContainers.push(c)
  })

  if (onlyContent && onlyContent.isTextblock) {
    const offsetInText = $from.parentOffset
    const beforeSlice = onlyContent.content.cut(0, offsetInText)
    const afterSlice = onlyContent.content.cut(offsetInText)

    const firstInner = onlyContent.type.create(onlyContent.attrs, beforeSlice)
    const newInnerType = afterSlice.size === 0 ? paragraphType : onlyContent.type
    const secondInner = newInnerType.create(
      newInnerType === paragraphType ? {} : onlyContent.attrs,
      afterSlice
    )

    const firstContainer = blockContainerType.create(
      { ...containerNode.attrs, updatedAt: now },
      Fragment.fromArray([blockBodyType.create(null, firstInner), ...subContainers])
    )
    const secondContainer = blockContainerType.create(
      newBlockAttrs,
      blockBodyType.create(null, secondInner)
    )

    const tr = state.tr
    tr.replaceWith(containerPos, containerEnd, [firstContainer, secondContainer])
    const targetPos = containerPos + firstContainer.nodeSize + 3
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(targetPos, tr.doc.content.size))))
    view.dispatch(tr)
    return true
  }

  const newContainer = blockContainerType.create(
    newBlockAttrs,
    blockBodyType.create(null, paragraphType.create())
  )
  const tr = state.tr
  tr.insert(containerEnd, newContainer)
  tr.setSelection(TextSelection.near(tr.doc.resolve(containerEnd + 3)))
  view.dispatch(tr)
  return true
}

/**
 * Ctrl+Enter / Handle Split:
 * - If inside a fused multi-node blockBody: splits remaining body nodes out into a new blockContainer.
 * - If inside a nested child blockContainer: lifts/splits out to the outer root level!
 * - Otherwise: splits at cursor into a new blockContainer.
 */
export function splitBlockContainerAtSelection(editor: Editor): boolean {
  const { state, view } = editor
  const { selection, schema } = state
  const { $from } = selection
  const blockContainerType = schema.nodes.blockContainer
  const blockBodyType = schema.nodes.blockBody
  const paragraphType = schema.nodes.paragraph

  if (!blockContainerType || !blockBodyType || !paragraphType) return false

  const nearest = findNearestBlockContainer($from)
  if (!nearest) return false

  const containerNode = nearest.node
  const bodyNode = containerNode.firstChild
  if (!bodyNode || bodyNode.type !== blockBodyType) return false

  const now = Date.now()
  const newBlockAttrs = {
    blockId: generateBlockId(),
    createdAt: now,
    updatedAt: now,
    tags: [],
    collapsed: false,
  }

  // Case A: Inside a fused multi-node blockBody -> split body nodes at cursor's bodyChild index
  if (bodyNode.childCount > 1) {
    const bodyDepth = nearest.depth + 1
    const bodyChildIdx = $from.depth > bodyDepth ? $from.index(bodyDepth) : 0
    const splitIdx = $from.parentOffset === 0 && bodyChildIdx > 0 ? bodyChildIdx : bodyChildIdx + 1

    if (splitIdx < bodyNode.childCount) {
      const firstBodyNodes: ProseMirrorNode[] = []
      const secondBodyNodes: ProseMirrorNode[] = []
      bodyNode.forEach((c, _off, idx) => {
        if (idx < splitIdx) firstBodyNodes.push(c)
        else secondBodyNodes.push(c)
      })

      const subContainers: ProseMirrorNode[] = []
      containerNode.forEach((c, _off, idx) => {
        if (idx > 0) subContainers.push(c)
      })

      const firstContainer = blockContainerType.create(
        { ...containerNode.attrs, updatedAt: now },
        Fragment.fromArray([blockBodyType.create(null, Fragment.fromArray(firstBodyNodes)), ...subContainers])
      )
      const secondContainer = blockContainerType.create(
        newBlockAttrs,
        blockBodyType.create(null, Fragment.fromArray(secondBodyNodes))
      )

      const tr = state.tr
      tr.replaceWith(nearest.pos, nearest.pos + containerNode.nodeSize, [firstContainer, secondContainer])
      const targetPos = nearest.pos + firstContainer.nodeSize + 3
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(targetPos, tr.doc.content.size))))
      view.dispatch(tr)
      return true
    }
  }

  // Case B: Nested child blockContainer -> insert a fresh blockContainer right after the root ancestor
  if (nearest.depth > 1) {
    const rootNode = $from.node(1)
    const rootEnd = $from.before(1) + rootNode.nodeSize
    const newOutside = blockContainerType.create(
      newBlockAttrs,
      blockBodyType.create(null, paragraphType.create())
    )
    const tr = state.tr
    tr.insert(rootEnd, newOutside)
    tr.setSelection(TextSelection.near(tr.doc.resolve(rootEnd + 3)))
    view.dispatch(tr)
    return true
  }

  return splitBlockAtCursorWithinSameLevel(editor, containerNode, nearest.pos, bodyNode)
}

/**
 * Tab: Indents the current blockContainer into the previous sibling blockContainer as a child.
 */
export function indentBlockContainer(editor: Editor): boolean {
  const { state, view } = editor
  const { $from } = state.selection
  const nearest = findNearestBlockContainer($from)
  if (!nearest) return false

  const parentDepth = nearest.depth - 1
  const parentNode = $from.node(parentDepth)
  const indexInParent = $from.index(parentDepth)

  // Need a previous sibling blockContainer to nest into
  const firstChildOffset = parentNode.type.name === 'blockContainer' ? 1 : 0
  if (indexInParent <= firstChildOffset) return false

  const prevSibling = parentNode.child(indexInParent - 1)
  if (prevSibling.type.name !== 'blockContainer') return false

  const prevPos = nearest.pos - prevSibling.nodeSize
  const currEnd = nearest.pos + nearest.node.nodeSize

  const prevChildren: ProseMirrorNode[] = []
  prevSibling.forEach((c) => prevChildren.push(c))
  prevChildren.push(nearest.node)

  const updatedPrev = prevSibling.type.create(
    { ...prevSibling.attrs, collapsed: false, updatedAt: Date.now() },
    Fragment.fromArray(prevChildren)
  )

  const tr = state.tr
  tr.setMeta('blockContainerMerged', true)
  tr.replaceWith(prevPos, currEnd, updatedPrev)
  const targetPos = prevPos + updatedPrev.nodeSize - nearest.node.nodeSize + 3
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(targetPos, tr.doc.content.size))))
  view.dispatch(tr)
  return true
}

/**
 * Shift+Tab: Outdents a nested child blockContainer out to its grandparent level.
 */
export function outdentBlockContainer(editor: Editor): boolean {
  const { state, view } = editor
  const { $from } = state.selection
  const nearest = findNearestBlockContainer($from)
  if (!nearest || nearest.depth <= 1) return false

  const parentContainer = $from.node(nearest.depth - 1)
  if (parentContainer.type.name !== 'blockContainer') return false

  const parentPos = $from.before(nearest.depth - 1)
  const parentEnd = parentPos + parentContainer.nodeSize
  const indexInParent = $from.index(nearest.depth - 1)

  const remainingInParent: ProseMirrorNode[] = []
  parentContainer.forEach((child, _off, idx) => {
    if (idx !== indexInParent) remainingInParent.push(child)
  })

  const updatedParent = parentContainer.type.create(
    { ...parentContainer.attrs, updatedAt: Date.now() },
    Fragment.fromArray(remainingInParent)
  )

  const tr = state.tr
  tr.setMeta('blockContainerMerged', true)
  tr.replaceWith(parentPos, parentEnd, [updatedParent, nearest.node])
  const targetPos = parentPos + updatedParent.nodeSize + 3
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(targetPos, tr.doc.content.size))))
  view.dispatch(tr)
  return true
}

/**
 * Backspace at the very beginning of a blockContainer merges its blockBody into the previous sibling blockContainer.
 */
export function mergeBlockContainerBackward(editor: Editor): boolean {
  const { state, view } = editor
  const { selection } = state
  if (!selection.empty) return false

  const { $from } = selection
  const nearest = findNearestBlockContainer($from)
  if (!nearest) return false

  const bodyDepth = nearest.depth + 1
  if ($from.depth < bodyDepth + 1) return false

  // Must be at start of the first node inside blockBody
  if ($from.index(nearest.depth) !== 0 || $from.index(bodyDepth) !== 0 || $from.parentOffset !== 0) {
    return false
  }
  for (let d = bodyDepth + 1; d < $from.depth; d++) {
    if ($from.index(d) !== 0) return false
  }

  const parentDepth = nearest.depth - 1
  const parentNode = $from.node(parentDepth)
  const indexInParent = $from.index(parentDepth)
  const firstContainerIndex = parentNode.type.name === 'blockContainer' ? 1 : 0

  // If this is the first child inside a parent container, Backspace outdents it!
  if (indexInParent === firstContainerIndex && nearest.depth > 1) {
    return outdentBlockContainer(editor)
  }

  if (indexInParent <= firstContainerIndex) return false

  const prevContainer = parentNode.child(indexInParent - 1)
  if (prevContainer.type.name !== 'blockContainer') return false

  const prevPos = nearest.pos - prevContainer.nodeSize
  const currEnd = nearest.pos + nearest.node.nodeSize

  const prevTags: string[] = Array.isArray(prevContainer.attrs.tags) ? prevContainer.attrs.tags : []
  const currTags: string[] = Array.isArray(nearest.node.attrs.tags) ? nearest.node.attrs.tags : []
  const mergedTags = Array.from(new Set([...prevTags, ...currTags]))

  const prevBody = prevContainer.firstChild!
  const currBody = nearest.node.firstChild!

  const prevBodyNodes: ProseMirrorNode[] = []
  prevBody.forEach((c) => prevBodyNodes.push(c))
  const currBodyNodes: ProseMirrorNode[] = []
  currBody.forEach((c) => currBodyNodes.push(c))

  const lastPrev = prevBodyNodes[prevBodyNodes.length - 1]
  const firstCurr = currBodyNodes[0]

  let mergedBodyNodes: ProseMirrorNode[]
  let cursorOffsetInBody = 1

  if (
    lastPrev &&
    firstCurr &&
    lastPrev.isTextblock &&
    firstCurr.isTextblock &&
    lastPrev.type.name !== 'codeBlock' &&
    firstCurr.type.name !== 'codeBlock'
  ) {
    const combinedContent = lastPrev.content.append(firstCurr.content)
    const mergedTextNode = lastPrev.type.create(lastPrev.attrs, combinedContent)

    let offset = 1
    for (let i = 0; i < prevBodyNodes.length - 1; i++) {
      offset += prevBodyNodes[i].nodeSize
    }
    offset += 1 + lastPrev.content.size
    cursorOffsetInBody = offset

    mergedBodyNodes = [...prevBodyNodes.slice(0, -1), mergedTextNode, ...currBodyNodes.slice(1)]
  } else {
    let offset = 1
    for (const c of prevBodyNodes) {
      offset += c.nodeSize
    }
    cursorOffsetInBody = offset + 1
    mergedBodyNodes = [...prevBodyNodes, ...currBodyNodes]
  }

  const preservedChildren: ProseMirrorNode[] = []
  prevContainer.forEach((c, _off, idx) => {
    if (idx > 0) preservedChildren.push(c)
  })
  nearest.node.forEach((c, _off, idx) => {
    if (idx > 0) preservedChildren.push(c)
  })

  const newPrevBody = prevBody.type.create(null, Fragment.fromArray(mergedBodyNodes))
  const newPrevContainer = prevContainer.type.create(
    { ...prevContainer.attrs, tags: mergedTags, updatedAt: Date.now() },
    Fragment.fromArray([newPrevBody, ...preservedChildren])
  )

  const tr = state.tr
  tr.setMeta('blockContainerMerged', true)
  tr.replaceWith(prevPos, currEnd, newPrevContainer)
  const targetCursor = Math.min(prevPos + 1 + cursorOffsetInBody, tr.doc.content.size)
  tr.setSelection(TextSelection.near(tr.doc.resolve(targetCursor)))
  view.dispatch(tr)
  return true
}

/**
 * Splits a blockContainer that contains a multi-item list into individual blockContainers (1 listItem per block).
 */
export function splitListItemsIntoBlocks(editor: Editor, containerPos: number): boolean {
  const { state, view } = editor
  const node = state.doc.nodeAt(containerPos)
  if (!node || node.type.name !== 'blockContainer') return false

  const blockContainerType = state.schema.nodes.blockContainer
  const blockBodyType = state.schema.nodes.blockBody
  if (!blockContainerType || !blockBodyType) return false

  const bodyNode = node.firstChild
  if (!bodyNode || bodyNode.type !== blockBodyType) return false

  const subContainers: ProseMirrorNode[] = []
  node.forEach((c, _off, idx) => {
    if (idx > 0) subContainers.push(c)
  })

  const newContainers: ProseMirrorNode[] = []
  let didSplit = false
  const now = Date.now()

  bodyNode.forEach((child, _off, childIdx) => {
    if ((child.type.name === 'bulletList' || child.type.name === 'orderedList') && child.childCount > 1) {
      didSplit = true
      child.forEach((listItem, _itemOff, itemIdx) => {
        const singleList = child.type.create(child.attrs, Fragment.from(listItem))
        const isFirst = childIdx === 0 && itemIdx === 0
        newContainers.push(
          blockContainerType.create(
            isFirst
              ? { ...node.attrs, updatedAt: now }
              : { blockId: generateBlockId(), createdAt: now, updatedAt: now, tags: [], collapsed: false },
            Fragment.fromArray(
              isFirst
                ? [blockBodyType.create(null, singleList), ...subContainers]
                : [blockBodyType.create(null, singleList)]
            )
          )
        )
      })
    } else {
      const isFirst = childIdx === 0 && newContainers.length === 0
      newContainers.push(
        blockContainerType.create(
          isFirst
            ? { ...node.attrs, updatedAt: now }
            : { blockId: generateBlockId(), createdAt: now, updatedAt: now, tags: [], collapsed: false },
          blockBodyType.create(null, child)
        )
      )
    }
  })

  if (!didSplit) return false

  const tr = state.tr
  tr.replaceWith(containerPos, containerPos + node.nodeSize, newContainers)
  view.dispatch(tr)
  return true
}
