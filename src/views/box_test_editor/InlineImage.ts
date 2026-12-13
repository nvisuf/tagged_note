import { mergeAttributes } from '@tiptap/core'
import Image, { type SetImageOptions } from '@tiptap/extension-image'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    inlineImage: {
      setInlineImage: (options: SetImageOptions) => ReturnType
    }
  }
}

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
        (options: SetImageOptions) =>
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
