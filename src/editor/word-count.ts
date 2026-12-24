import type { Node as ProseMirrorNode } from '@tiptap/pm/model'

// CJK Unified Ideographs (Ext A, Basic, Compatibility), Hiragana, Katakana, Hangul Syllables
const CJK_CHAR_REGEX =
  /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]/g

// Contiguous Latin/alphanumeric words (supports apostrophes, hyphens, underscores inside a word)
const LATIN_WORD_REGEX = /[A-Za-z0-9]+(?:['’_-][A-Za-z0-9]+)*/g

/**
 * Counts words across mixed CJK and Latin text.
 * Each CJK character counts as 1; each contiguous alphanumeric token counts as 1.
 * Punctuation and whitespace are ignored.
 */
export function countWords(text: string): number {
  if (!text) return 0
  const cjkMatches = text.match(CJK_CHAR_REGEX)
  const latinMatches = text.match(LATIN_WORD_REGEX)
  return (cjkMatches?.length ?? 0) + (latinMatches?.length ?? 0)
}

/**
 * Counts Unicode code points excluding all whitespace.
 * Also strips synthetic single-space leaf placeholders emitted by TipTap's CharacterCount
 * for atom nodes (e.g. dateDivider, image).
 */
export function countCharsNoSpaces(text: string): number {
  if (!text) return 0
  const stripped = text.replace(/\s+/g, '')
  return stripped ? Array.from(stripped).length : 0
}

/**
 * Counts Unicode code points across real text nodes in [from, to], including spaces.
 * Traversing text nodes directly avoids inflating counts with atom-node leaf placeholders.
 */
export function countCharsWithSpaces(
  doc: ProseMirrorNode,
  from = 0,
  to = doc.content.size
): number {
  const safeFrom = Math.max(0, from)
  const safeTo = Math.min(doc.content.size, to)
  if (safeFrom >= safeTo) return 0

  let total = 0
  doc.nodesBetween(safeFrom, safeTo, (node, pos) => {
    if (!node.isText || !node.text) return true
    const startOffset = Math.max(0, safeFrom - pos)
    const endOffset = Math.min(node.text.length, safeTo - pos)
    if (endOffset > startOffset) {
      total += Array.from(node.text.slice(startOffset, endOffset)).length
    }
    return false
  })
  return total
}

/**
 * Counts boxBlock nodes in the document.
 */
export function countBoxes(doc: ProseMirrorNode): number {
  let count = 0
  doc.descendants((node) => {
    if (node.type.name === 'boxBlock') {
      count += 1
    }
    return true
  })
  return count
}

/**
 * Estimates reading time in minutes at ~300 words/characters per minute.
 */
export function estimateReadingMinutes(words: number): number {
  if (!Number.isFinite(words) || words <= 0) return 0
  return Math.max(1, Math.ceil(words / 300))
}

export interface SelectionWordCountStats {
  words: number
  charsNoSpaces: number
  charsWithSpaces: number
}

/**
 * Computes word and character stats for a selection range [from, to].
 */
export function computeSelectionStats(
  doc: ProseMirrorNode,
  from: number,
  to: number
): SelectionWordCountStats {
  const safeFrom = Math.max(0, from)
  const safeTo = Math.min(doc.content.size, to)
  if (safeFrom >= safeTo) {
    return { words: 0, charsNoSpaces: 0, charsWithSpaces: 0 }
  }
  const text = doc.textBetween(safeFrom, safeTo, '\n', '')
  return {
    words: countWords(text),
    charsNoSpaces: countCharsNoSpaces(text),
    charsWithSpaces: countCharsWithSpaces(doc, safeFrom, safeTo),
  }
}
