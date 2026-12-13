import { mergeAttributes } from '@tiptap/core'
import Image, { type SetImageOptions } from '@tiptap/extension-image'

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
 */
export const BoxImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...mediaIdAttribute,
    }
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
