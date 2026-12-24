import { describe, it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import { CharacterCount } from '@tiptap/extensions'
import StarterKit from '@tiptap/starter-kit'
import { BoxBlock } from './extensions/BoxBlock'
import { BoxTimelineDocument, DateDivider } from './extensions/DateDivider'
import {
  computeSelectionStats,
  countBoxes,
  countCharsNoSpaces,
  countCharsWithSpaces,
  countWords,
  estimateReadingMinutes,
} from './word-count'

function createWordCountTestEditor(content: any) {
  return new Editor({
    extensions: [
      BoxTimelineDocument,
      BoxBlock,
      DateDivider,
      StarterKit.configure({ document: false, trailingNode: false }),
      CharacterCount.configure({
        textCounter: countCharsNoSpaces,
        wordCounter: countWords,
      }),
    ],
    content,
  })
}

describe('word-count helpers', () => {
  it('counts mixed CJK characters and Latin words while ignoring punctuation and spaces', () => {
    expect(countWords('')).toBe(0)
    expect(countWords('   ，。！？；：()[]')).toBe(0)
    expect(countWords('你好世界')).toBe(4)
    expect(countWords('Hello, world!')).toBe(2)
    expect(countWords('你好 TipTap 3.33，这是 well-tested 示例！')).toBe(10)
  })

  it('counts chars without spaces properly including surrogate pairs', () => {
    expect(countCharsNoSpaces('')).toBe(0)
    expect(countCharsNoSpaces('   \n\t  ')).toBe(0)
    expect(countCharsNoSpaces('a b\nc')).toBe(3)
    expect(countCharsNoSpaces('你好 😀')).toBe(3)
  })

  it('estimates reading time accurately', () => {
    expect(estimateReadingMinutes(0)).toBe(0)
    expect(estimateReadingMinutes(-5)).toBe(0)
    expect(estimateReadingMinutes(1)).toBe(1)
    expect(estimateReadingMinutes(300)).toBe(1)
    expect(estimateReadingMinutes(301)).toBe(2)
  })

  it('integrates with official TipTap CharacterCount and ignores dateDivider atom nodes', () => {
    const emptyEditor = createWordCountTestEditor({
      type: 'doc',
      content: [
        { type: 'dateDivider', attrs: { level: 'year', date: '2026' } },
        { type: 'dateDivider', attrs: { level: 'day', date: '2026-12-24' } },
        { type: 'boxBlock', content: [{ type: 'paragraph' }] },
      ],
    })

    expect(emptyEditor.storage.characterCount.words()).toBe(0)
    expect(emptyEditor.storage.characterCount.characters()).toBe(0)
    expect(countCharsWithSpaces(emptyEditor.state.doc)).toBe(0)
    expect(countBoxes(emptyEditor.state.doc)).toBe(1)
    emptyEditor.destroy()

    const editor = createWordCountTestEditor({
      type: 'doc',
      content: [
        { type: 'dateDivider', attrs: { level: 'day', date: '2026-12-24' } },
        {
          type: 'boxBlock',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '你好 world' }] }],
        },
        {
          type: 'boxBlock',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '第二盒' }] }],
        },
      ],
    })

    expect(editor.storage.characterCount.words()).toBe(6) // 你(1)+好(1)+world(1)+第(1)+二(1)+盒(1)
    expect(editor.storage.characterCount.characters()).toBe(10) // 你好(2)+world(5)+第二盒(3)
    expect(countCharsWithSpaces(editor.state.doc)).toBe(11) // includes the single real space between 你好 and world
    expect(countBoxes(editor.state.doc)).toBe(2)

    // Selection over "你好 world" inside first box
    let firstTextStart = -1
    editor.state.doc.descendants((node, pos) => {
      if (firstTextStart === -1 && node.isText && node.text === '你好 world') {
        firstTextStart = pos
        return false
      }
      return true
    })
    expect(firstTextStart).toBeGreaterThan(0)
    const selStats = computeSelectionStats(editor.state.doc, firstTextStart, firstTextStart + 8)
    expect(selStats).toEqual({
      words: 3,
      charsNoSpaces: 7,
      charsWithSpaces: 8,
    })

    // Empty range
    expect(computeSelectionStats(editor.state.doc, 2, 2)).toEqual({
      words: 0,
      charsNoSpaces: 0,
      charsWithSpaces: 0,
    })

    editor.destroy()
  })
})
