import { mergeAttributes } from '@tiptap/core'
import Image, { type SetImageOptions } from '@tiptap/extension-image'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { BoxImageNodeView } from '../components/BoxImageNodeView'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    inlineImage: {
      setInlineImage: (options: SetImageOptions & { mediaId?: string | null }) => ReturnType
    }
  }
}

const mediaIdAttribute = {
  mediaId: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute('data-media-id') || null,
    renderHTML: (attributes: Record<string, unknown>) => {
      if (!attributes.mediaId) return {}
      return { 'data-media-id': String(attributes.mediaId) }
    },
  },
}

/**
 * 块级图片扩展：在官方 Image 基础上预留 mediaId 属性，用于后续与相册/数据库资产联动。
 * 同时在替换 src 且未显式指定 width/height 时重置 ResizableNodeView 残留的行内尺寸样式。
 */
export const BoxImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...mediaIdAttribute,
    }
  },

  addNodeView() {
    return ReactNodeViewRenderer(BoxImageNodeView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null
        return Boolean(
          target?.closest?.(
            '[data-image-tag-bar="true"], [data-resize-handle], [data-external-image-download="true"]'
          )
        )
      },
    })
  },
})

/**
 * 行内图片扩展：支持在文字流内插入并拖动右上角等比缩放，同时预留 mediaId。
 */
export const InlineImage = Image.extend({
  name: 'inlineImage',
  priority: 110,

  addOptions() {
    return {
      ...this.parent?.(),
      inline: true,
      allowBase64: true,
      HTMLAttributes: {},
      resize: {
        enabled: true,
        directions: ['top-right'],
        minWidth: 20,
        minHeight: 20,
        alwaysPreserveAspectRatio: true,
      },
    }
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      ...mediaIdAttribute,
    }
  },

  parseHTML() {
    return [
      {
        tag: this.options.allowBase64
          ? 'img[data-inline-image="true"][src]'
          : 'img[data-inline-image="true"][src]:not([src^="data:"])',
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'img',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        'data-inline-image': 'true',
      }),
    ]
  },

  addNodeView() {
    const parentFactory = this.parent?.()
    if (!parentFactory) return null

    return (props) => {
      const view = parentFactory(props)
      if (!view || typeof view.update !== 'function') return view

      let lastSrc = props.node.attrs.src
      const originalUpdate = view.update.bind(view)
      view.update = (updatedNode, decorations, innerDecorations) => {
        const prevSrc = lastSrc
        const ok = originalUpdate(updatedNode, decorations, innerDecorations)
        if (ok && updatedNode.type.name === 'inlineImage') {
          const nextSrc = updatedNode.attrs.src
          if (nextSrc !== prevSrc) {
            const img =
              view.dom instanceof HTMLImageElement
                ? view.dom
                : view.dom?.querySelector?.('img')
            if (img) {
              if (updatedNode.attrs.width == null) {
                img.style.width = ''
                img.removeAttribute('width')
              }
              if (updatedNode.attrs.height != null) {
                img.style.height = `${updatedNode.attrs.height}px`
              } else {
                img.style.height = ''
                img.removeAttribute('height')
              }
            }
          }
          lastSrc = nextSrc
        }
        return ok
      }

      return view
    }
  },

  addCommands() {
    return {
      setInlineImage:
        (options) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: options,
          })
        },
    }
  },

  addInputRules() {
    return []
  },
})
