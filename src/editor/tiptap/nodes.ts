import { Node, mergeAttributes } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { BlockNodeView } from './BlockNodeView'
import {
  handleEnterInBlockContainer,
  splitBlockContainerAtSelection,
  mergeBlockContainerBackward,
  indentBlockContainer,
  outdentBlockContainer,
} from './commands'

/**
 * Custom Document: top-level children are `blockContainer+`
 */
export const CustomDocument = Document.extend({
  content: 'blockContainer+',
})

/**
 * BlockBody: holds the block's own content node(s) (paragraph, heading, list, codeBlock, image, etc.)
 */
export const BlockBody = Node.create({
  name: 'blockBody',
  content: 'block+',
  defining: true,

  parseHTML() {
    return [{ tag: 'div[data-type="block-body"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'block-body' }), 0]
  },
})

/**
 * BlockContainer: Nestable block unit.
 * Every block (root or nested child) has its own blockId, timestamps, tags, collapsed state, and DragHandle.
 */
export const BlockContainer = Node.create({
  name: 'blockContainer',
  group: 'blockContainer',
  content: 'blockBody blockContainer*',
  defining: true,
  draggable: true,

  parseHTML() {
    return [{ tag: 'div[data-type="block-container"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'block-container' }), 0]
  },

  addNodeView() {
    return ReactNodeViewRenderer(BlockNodeView)
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => handleEnterInBlockContainer(this.editor),
      'Mod-Enter': () => splitBlockContainerAtSelection(this.editor),
      Backspace: () => mergeBlockContainerBackward(this.editor),
      Tab: () => indentBlockContainer(this.editor),
      'Shift-Tab': () => outdentBlockContainer(this.editor),
    }
  },
})

/**
 * MediaImage: Native TipTap atomic media block (supports image / video / audio)
 */
export const MediaImage = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      mediaType: { default: 'image' },
    }
  },

  parseHTML() {
    return [
      {
        tag: 'img[src]',
        getAttrs: (el) => {
          const dom = el as HTMLElement
          return {
            src: dom.getAttribute('src'),
            alt: dom.getAttribute('alt'),
            title: dom.getAttribute('title'),
            mediaType: 'image',
          }
        },
      },
      {
        tag: 'video[src]',
        getAttrs: (el) => ({
          src: (el as HTMLElement).getAttribute('src'),
          mediaType: 'video',
        }),
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    const mediaType = HTMLAttributes.mediaType || 'image'
    if (mediaType === 'video') {
      return [
        'video',
        mergeAttributes({ controls: 'true', class: 'max-w-full rounded-lg my-1.5' }, HTMLAttributes),
      ]
    }
    if (mediaType === 'audio') {
      return [
        'audio',
        mergeAttributes({ controls: 'true', class: 'w-full my-1.5' }, HTMLAttributes),
      ]
    }
    return [
      'img',
      mergeAttributes({ class: 'max-w-full rounded-lg border border-border/50 my-1.5' }, HTMLAttributes),
    ]
  },
})
