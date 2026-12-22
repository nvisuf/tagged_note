import { Extension, InputRule } from '@tiptap/core'

const BLOCK_MATH_REGEX = /^\$\$([^$\n]+)\$\$$/
const INLINE_MATH_CONTENT_REGEX = /^\S(?:[^$\n]*\S)?$/

/**
 * Standard Markdown math input rules:
 * - `$$...$$` -> blockMath node
 * - `$...$` (not preceded by `$`, no leading/trailing spaces inside delimiters) -> inlineMath node
 */
export const MarkdownMathInputRules = Extension.create({
  name: 'markdownMathInputRules',
  priority: 1050,

  addInputRules() {
    const rules: InputRule[] = []
    const blockMathType = this.editor.schema.nodes.blockMath
    const inlineMathType = this.editor.schema.nodes.inlineMath

    if (blockMathType) {
      rules.push(
        new InputRule({
          find: BLOCK_MATH_REGEX,
          handler: ({ state, range, match }) => {
            const latex = match[1]?.trim()
            if (!latex) return
            const { tr } = state
            const $from = state.doc.resolve(range.from)
            const node = blockMathType.create({ latex })
            const canReplaceBlock =
              $from.depth > 0 &&
              $from.parent.isTextblock &&
              range.from === $from.start() &&
              range.to === $from.end() &&
              $from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), blockMathType)
            if (canReplaceBlock) {
              tr.replaceWith($from.before(), $from.after(), node)
            } else {
              tr.replaceWith(range.from, range.to, node)
            }
          },
        })
      )
    }

    if (inlineMathType) {
      rules.push(
        new InputRule({
          find: (text: string) => {
            if (!text.endsWith('$') || text.endsWith('$$')) return null
            const endIdx = text.length - 1
            const startIdx = text.lastIndexOf('$', endIdx - 1)
            if (startIdx < 0) return null
            // Ignore double-dollar openings (`$$expr$`)
            if (startIdx > 0 && text[startIdx - 1] === '$') return null
            const latex = text.slice(startIdx + 1, endIdx)
            if (!INLINE_MATH_CONTENT_REGEX.test(latex)) return null
            return {
              index: startIdx,
              text: text.slice(startIdx),
              data: { latex },
            }
          },
          handler: ({ state, range, match }) => {
            const data = (match as unknown as { data?: { latex?: string } }).data
            const latex = data?.latex ?? match[0].slice(1, -1)
            if (!latex || !INLINE_MATH_CONTENT_REGEX.test(latex)) return
            state.tr.replaceWith(range.from, range.to, inlineMathType.create({ latex }))
          },
        })
      )
    }

    return rules
  },
})
