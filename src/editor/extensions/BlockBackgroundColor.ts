import { Extension } from '@tiptap/core'

export const BLOCK_BACKGROUND_NODE_TYPES = [
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'listItem',
  'taskItem',
] as const

const BLOCK_BACKGROUND_NODE_TYPE_SET = new Set<string>(BLOCK_BACKGROUND_NODE_TYPES)

export function supportsBlockBackgroundColor(typeName: string): boolean {
  return BLOCK_BACKGROUND_NODE_TYPE_SET.has(typeName)
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    blockBackgroundColor: {
      setNodeBackgroundColorAtPos: (pos: number, color: string | null) => ReturnType
    }
  }
}

export const BlockBackgroundColor = Extension.create({
  name: 'blockBackgroundColor',

  addGlobalAttributes() {
    return [
      {
        types: [...BLOCK_BACKGROUND_NODE_TYPES],
        attributes: {
          backgroundColor: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) =>
              element.getAttribute('data-bg-color') || element.style.backgroundColor || null,
            renderHTML: (attributes) => {
              const bg =
                typeof attributes.backgroundColor === 'string'
                  ? attributes.backgroundColor.trim()
                  : ''
              if (!bg) return {}
              return {
                'data-bg-color': bg,
                style: `background-color: ${bg}`,
              }
            },
          },
        },
      },
    ]
  },

  addCommands() {
    return {
      setNodeBackgroundColorAtPos:
        (pos: number, color: string | null) =>
        ({ state, tr, dispatch }) => {
          if (!Number.isInteger(pos) || pos < 0 || pos >= state.doc.content.size) {
            return false
          }
          const node = state.doc.nodeAt(pos)
          if (!node) return false
          const isBox = node.type.name === 'boxBlock'
          if (!isBox && !supportsBlockBackgroundColor(node.type.name)) {
            return false
          }

          const nextVal = typeof color === 'string' && color.trim() ? color.trim() : null
          const currentVal =
            typeof node.attrs.backgroundColor === 'string' && node.attrs.backgroundColor.trim()
              ? node.attrs.backgroundColor.trim()
              : null
          if (nextVal === currentVal) return false

          if (dispatch) {
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              backgroundColor: nextVal,
              ...(isBox ? { updatedAt: Date.now() } : {}),
            })
            tr.setMeta('skipAutoDateDivider', true)
            tr.setMeta('keepMultiSelect', true)
            dispatch(tr)
          }
          return true
        },
    }
  },
})
