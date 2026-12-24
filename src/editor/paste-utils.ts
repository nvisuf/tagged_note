import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import {
  DOMParser as ProseMirrorDOMParser,
  Fragment,
  Slice,
  type Node as ProseMirrorNode,
} from '@tiptap/pm/model'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { extractSingleUrlFromText } from './link-utils'

const ALLOWED_PASTE_TAGS = [
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'strike',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'a',
  'img',
  'sup',
  'sub',
  'div',
  'span',
]

const ALLOWED_PASTE_ATTRS = [
  'href',
  'src',
  'alt',
  'title',
  'colspan',
  'rowspan',
  'start',
  'class',
  'data-type',
  'data-checked',
  'data-latex',
]

const NON_CONTENT_TAGS = [
  'script',
  'style',
  'meta',
  'link',
  'noscript',
  'iframe',
  'object',
  'embed',
  'svg',
  'form',
  'button',
  'select',
  'textarea',
  'canvas',
  'template',
]

const ALLOWED_DATA_TYPES = new Set(['taskList', 'taskItem', 'block-math', 'inline-math'])

const SEMANTIC_HTML_SELECTOR =
  'h1, h2, h3, h4, h5, h6, strong, b, em, i, u, s, del, strike, ul, ol, li, table, tr, th, td, blockquote, pre, code, a[href], img[src], hr, sup, sub'

const INLINE_MATH_CONTENT_CHAR_REGEX = /[a-zA-Z\\^_=+\u0370-\u03ff\u2200-\u22ff]/
const CURRENCY_LIKE_PROSE_REGEX = /^\d+(?:[.,]\d+)?\s+[a-zA-Z\u4e00-\u9fff]/
const PURE_NUMBER_REGEX = /^[\d.,\s]+$/
const INLINE_MATH_REGEX = /\$(?!\s)(?!\$)([^$\n]+?)(?<!\s)\$(?!\$)(?!\d)/g
const INLINE_MATH_HEAD_REGEX = /^\$(?!\s)(?!\$)([^$\n]+?)(?<!\s)\$(?!\$)(?!\d)/

const BLOCK_CODE_FENCE_REGEX = /(?:^|\n)[ \t]{0,3}(`{3,}|~{3,})/
const BLOCK_HEADING_REGEX = /^[ \t]{0,3}#{1,6}[ \t]+\S/m
const BLOCK_TASK_ITEM_REGEX = /^[ \t]{0,3}[-*+][ \t]+\[[ xX]\][ \t]+\S/m
const TABLE_DELIMITER_ROW_REGEX =
  /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/
const BLOCK_QUOTE_REGEX = /^[ \t]{0,3}>[ \t]+\S/m
const BLOCK_BULLET_LIST_REGEX = /^[ \t]{0,3}[-*+][ \t]+\S/m
const BLOCK_ORDERED_LIST_LINE_REGEX = /^[ \t]{0,3}\d+\.[ \t]+\S/gm
const BLOCK_ORDERED_LIST_START_ONE_REGEX = /^[ \t]{0,3}1\.[ \t]+\S/m
const BLOCK_HR_REGEX = /^[ \t]{0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/m
const BLOCK_MATH_REGEX = /\$\$[\s\S]+?\$\$/

const INLINE_IMAGE_MD_REGEX =
  /!\[[^\]]*\]\((?:https?:\/\/|\/|data:image\/)[^)\s]+(?:\s+"[^"]*")?\)/
const INLINE_LINK_MD_REGEX =
  /\[[^\]\n]+\]\((?:https?:\/\/|mailto:|\/|#)[^)\s]+(?:\s+"[^"]*")?\)/
const INLINE_BOLD_STAR_REGEX = /\*\*[^\s*](?:[^*\n]*[^\s*])?\*\*/
const INLINE_BOLD_UNDER_REGEX = /(?:^|[^\w])__[^\s_](?:[^_\n]*[^\s_])?__(?=$|[^\w])/
const INLINE_STRIKE_REGEX = /~~[^\s~](?:[^~\n]*[^\s~])?~~/
const INLINE_CODE_REGEX = /`[^`\n]+`/
const INLINE_ITALIC_REGEX =
  /(?:^|[\s(（【「])\*[^\s*](?:[^*\n]*[^\s*])?\*(?=$|[\s.,!?;:)）】」，。！？；：])/

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

function isLikelyInlineMathContent(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (PURE_NUMBER_REGEX.test(trimmed)) return false
  if (CURRENCY_LIKE_PROSE_REGEX.test(trimmed)) return false
  return INLINE_MATH_CONTENT_CHAR_REGEX.test(trimmed)
}

function hasInlineMathSignal(text: string): boolean {
  INLINE_MATH_REGEX.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_MATH_REGEX.exec(text)) !== null) {
    const startIdx = match.index
    if (startIdx > 0 && (text[startIdx - 1] === '\\' || text[startIdx - 1] === '$')) {
      continue
    }
    if (isLikelyInlineMathContent(match[1])) {
      return true
    }
  }
  return false
}

function hasGfmTable(text: string): boolean {
  const lines = text.split('\n')
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].includes('|') && TABLE_DELIMITER_ROW_REGEX.test(lines[i + 1])) {
      return true
    }
  }
  return false
}

export function isCursorInCodeBlock(state: EditorState): boolean {
  const { $from } = state.selection
  for (let d = $from.depth; d >= 0; d--) {
    if ($from.node(d).type.name === 'codeBlock') {
      return true
    }
  }
  return false
}

export function insertPlainTextPreserveLines(view: EditorView, text: string): boolean {
  const normalized = normalizeNewlines(text)
  const { state } = view

  if (isCursorInCodeBlock(state) || !normalized.includes('\n')) {
    view.dispatch(state.tr.insertText(normalized).scrollIntoView())
    return true
  }

  const paragraphType = state.schema.nodes.paragraph
  if (!paragraphType) {
    view.dispatch(state.tr.insertText(normalized).scrollIntoView())
    return true
  }

  const lines = normalized.split('\n')
  const paragraphs = lines.map((line) =>
    paragraphType.create(null, line ? state.schema.text(line) : null)
  )
  const slice = new Slice(Fragment.from(paragraphs), 1, 1)
  view.dispatch(state.tr.replaceSelection(slice).scrollIntoView())
  return true
}

export function looksLikeMarkdown(text: string): boolean {
  const normalized = normalizeNewlines(text)
  const trimmed = normalized.replace(/^\n+|\n+$/g, '')
  if (!trimmed.trim()) return false
  if (extractSingleUrlFromText(trimmed)) return false

  // Block-level signals
  if (BLOCK_CODE_FENCE_REGEX.test(trimmed)) return true
  if (BLOCK_HEADING_REGEX.test(trimmed)) return true
  if (BLOCK_TASK_ITEM_REGEX.test(trimmed)) return true
  if (hasGfmTable(trimmed)) return true
  if (BLOCK_QUOTE_REGEX.test(trimmed)) return true
  if (BLOCK_BULLET_LIST_REGEX.test(trimmed)) return true

  const orderedMatches = trimmed.match(BLOCK_ORDERED_LIST_LINE_REGEX)
  if ((orderedMatches && orderedMatches.length >= 2) || BLOCK_ORDERED_LIST_START_ONE_REGEX.test(trimmed)) {
    return true
  }

  if (trimmed.includes('\n') && BLOCK_HR_REGEX.test(trimmed)) return true

  const blockMathMatch = BLOCK_MATH_REGEX.exec(trimmed)
  if (blockMathMatch && blockMathMatch[0].slice(2, -2).trim().length > 0) return true

  // Inline-level signals
  if (INLINE_IMAGE_MD_REGEX.test(trimmed)) return true
  if (INLINE_LINK_MD_REGEX.test(trimmed)) return true
  if (INLINE_BOLD_STAR_REGEX.test(trimmed)) return true
  if (INLINE_BOLD_UNDER_REGEX.test(trimmed)) return true
  if (INLINE_STRIKE_REGEX.test(trimmed)) return true
  if (INLINE_CODE_REGEX.test(trimmed)) return true
  if (INLINE_ITALIC_REGEX.test(trimmed)) return true
  if (hasInlineMathSignal(trimmed)) return true

  return false
}

function getInlineSemanticFlags(el: HTMLElement): {
  bold: boolean
  italic: boolean
  strike: boolean
  underline: boolean
} {
  const weight = (el.style.fontWeight || '').trim().toLowerCase()
  const numericWeight = Number.parseInt(weight, 10)
  const bold = weight === 'bold' || weight === 'bolder' || (Number.isFinite(numericWeight) && numericWeight >= 600)

  const fontStyle = (el.style.fontStyle || '').trim().toLowerCase()
  const italic = fontStyle === 'italic' || fontStyle === 'oblique'

  const decoration = `${el.style.textDecoration || ''} ${el.style.textDecorationLine || ''}`.toLowerCase()
  const strike = decoration.includes('line-through')
  const underline = decoration.includes('underline')

  return { bold, italic, strike, underline }
}

function hasAncestorTag(el: Element, tags: string[]): boolean {
  let curr = el.parentElement
  while (curr) {
    if (tags.includes(curr.tagName.toLowerCase())) return true
    curr = curr.parentElement
  }
  return false
}

export function hasSemanticRichHtml(html: string, plainText?: string): boolean {
  if (!html || !html.trim()) return false
  const doc = new window.DOMParser().parseFromString(html, 'text/html')
  if (doc.body.querySelector(SEMANTIC_HTML_SELECTOR)) {
    return true
  }

  // Prevent VS Code / IDE syntax-highlighted raw Markdown HTML from overriding Markdown parsing
  if (plainText && looksLikeMarkdown(plainText)) {
    return false
  }

  const spans = doc.body.querySelectorAll('span')
  for (const span of spans) {
    const flags = getInlineSemanticFlags(span)
    if (flags.bold || flags.italic || flags.strike || flags.underline) {
      return true
    }
  }
  return false
}

function findLeadingCheckbox(li: HTMLLIElement): HTMLInputElement | null {
  const firstEl = li.firstElementChild
  if (
    firstEl &&
    firstEl.tagName.toLowerCase() === 'input' &&
    (firstEl as HTMLInputElement).type.toLowerCase() === 'checkbox'
  ) {
    // Only treat as leading if no non-whitespace text precedes it
    let prev = firstEl.previousSibling
    while (prev) {
      if (prev.nodeType === Node.TEXT_NODE && (prev.textContent || '').trim().length > 0) {
        return null
      }
      prev = prev.previousSibling
    }
    return firstEl as HTMLInputElement
  }

  if (firstEl && firstEl.tagName.toLowerCase() === 'p') {
    let prevP = firstEl.previousSibling
    while (prevP) {
      if (prevP.nodeType === Node.TEXT_NODE && (prevP.textContent || '').trim().length > 0) {
        return null
      }
      prevP = prevP.previousSibling
    }
    const innerFirst = firstEl.firstElementChild
    if (
      innerFirst &&
      innerFirst.tagName.toLowerCase() === 'input' &&
      (innerFirst as HTMLInputElement).type.toLowerCase() === 'checkbox'
    ) {
      let prevInner = innerFirst.previousSibling
      while (prevInner) {
        if (prevInner.nodeType === Node.TEXT_NODE && (prevInner.textContent || '').trim().length > 0) {
          return null
        }
        prevInner = prevInner.previousSibling
      }
      return innerFirst as HTMLInputElement
    }
  }

  return null
}

function trimLeadingWhitespaceText(container: Node): void {
  const first = container.firstChild
  if (first && first.nodeType === Node.TEXT_NODE) {
    const next = (first.textContent || '').replace(/^\s+/, '')
    if (next) {
      first.textContent = next
    } else {
      container.removeChild(first)
    }
  }
}

function convertTaskLists(doc: Document): void {
  const lists = Array.from(doc.body.querySelectorAll('ul'))
  // Process innermost lists first so splitting doesn't break traversal order
  lists.reverse()

  for (const ul of lists) {
    const items = Array.from(ul.children).filter(
      (child): child is HTMLLIElement => child.tagName.toLowerCase() === 'li'
    )
    if (items.length === 0) continue

    let taskCount = 0
    for (const li of items) {
      const checkbox = findLeadingCheckbox(li)
      if (!checkbox) continue
      const isChecked = checkbox.checked || checkbox.hasAttribute('checked')
      const parentOfCheckbox = checkbox.parentElement
      checkbox.remove()
      if (parentOfCheckbox) {
        trimLeadingWhitespaceText(parentOfCheckbox)
      }
      li.setAttribute('data-type', 'taskItem')
      li.setAttribute('data-checked', isChecked ? 'true' : 'false')
      taskCount++
    }

    if (taskCount === 0) continue

    if (taskCount === items.length) {
      ul.setAttribute('data-type', 'taskList')
      continue
    }

    // Split mixed ul into separate taskList / bulletList siblings for ProseMirror's strict schema
    const parent = ul.parentNode
    if (!parent) continue
    const fragment = doc.createDocumentFragment()
    let currentList: HTMLUListElement | null = null
    let currentIsTask: boolean | null = null

    for (const li of items) {
      const isTask = li.getAttribute('data-type') === 'taskItem'
      if (!currentList || currentIsTask !== isTask) {
        currentList = doc.createElement('ul')
        if (isTask) currentList.setAttribute('data-type', 'taskList')
        currentIsTask = isTask
        fragment.appendChild(currentList)
      }
      currentList.appendChild(li)
    }

    parent.replaceChild(fragment, ul)
  }
}

function unwrapElement(el: Element): void {
  const parent = el.parentNode
  if (!parent) return
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el)
  }
  parent.removeChild(el)
}

function unwrapStandaloneImages(doc: Document): void {
  const paragraphs = Array.from(doc.body.querySelectorAll('p'))
  for (const p of paragraphs) {
    const significantNodes = Array.from(p.childNodes).filter((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        return (node.textContent || '').trim().length > 0
      }
      return true
    })
    if (
      significantNodes.length === 1 &&
      significantNodes[0].nodeType === Node.ELEMENT_NODE &&
      (significantNodes[0] as Element).tagName.toLowerCase() === 'img'
    ) {
      unwrapElement(p)
    }
  }
}

const FORBID_PASTE_ATTRS = [
  'style',
  'id',
  'color',
  'bgcolor',
  'face',
  'size',
  'align',
  'valign',
  'width',
  'height',
  'srcset',
  'sizes',
  'dir',
  'lang',
  'data-bg-color',
]

function stripDisallowedAttributes(doc: Document): void {
  for (const el of Array.from(doc.body.querySelectorAll('*'))) {
    const tag = el.tagName.toLowerCase()
    const isCodeInPre = tag === 'code' && el.parentElement?.tagName.toLowerCase() === 'pre'

    let preservedLangClass: string | null = null
    if (isCodeInPre) {
      const classList = (el.getAttribute('class') || '').split(/\s+/)
      const langClass = classList.find((c) => /^language-[a-z0-9_+-]+$/i.test(c))
      if (langClass) preservedLangClass = langClass
    }

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (
        name === 'class' ||
        name === 'target' ||
        name === 'rel' ||
        FORBID_PASTE_ATTRS.includes(name)
      ) {
        el.removeAttribute(attr.name)
        continue
      }
      if (name.startsWith('data-')) {
        if (name === 'data-type' && ALLOWED_DATA_TYPES.has(attr.value)) {
          continue
        }
        if (name === 'data-checked' || name === 'data-latex') {
          continue
        }
        el.removeAttribute(attr.name)
      }
    }

    if (preservedLangClass) {
      el.setAttribute('class', preservedLangClass)
    }
  }
}

function sanitizeEditorHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ALLOWED_PASTE_TAGS,
    ALLOWED_ATTR: ALLOWED_PASTE_ATTRS,
    ALLOW_DATA_ATTR: true,
    FORBID_ATTR: FORBID_PASTE_ATTRS,
  })
}

export function cleanWebClipboardHtml(html: string): string {
  if (!html || !html.trim()) return ''
  const doc = new window.DOMParser().parseFromString(html, 'text/html')

  for (const tag of NON_CONTENT_TAGS) {
    for (const el of Array.from(doc.body.querySelectorAll(tag))) {
      el.remove()
    }
  }

  // Convert semantic inline styles on span/font before stripping style attributes
  const styledEls = Array.from(doc.body.querySelectorAll('span, font')).reverse()
  for (const el of styledEls) {
    if (el.getAttribute('data-type') === 'inline-math') continue
    const flags = getInlineSemanticFlags(el as HTMLElement)
    const wrappers: string[] = []
    if (flags.bold && !hasAncestorTag(el, ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b'])) {
      wrappers.push('strong')
    }
    if (flags.italic && !hasAncestorTag(el, ['em', 'i'])) {
      wrappers.push('em')
    }
    if (flags.strike && !hasAncestorTag(el, ['s', 'del', 'strike'])) {
      wrappers.push('s')
    }
    if (flags.underline && !hasAncestorTag(el, ['u', 'a'])) {
      wrappers.push('u')
    }

    if (wrappers.length > 0) {
      let inner: Node = doc.createDocumentFragment()
      while (el.firstChild) {
        inner.appendChild(el.firstChild)
      }
      for (const tagName of wrappers) {
        const wrapper = doc.createElement(tagName)
        wrapper.appendChild(inner)
        inner = wrapper
      }
      el.appendChild(inner)
    }
  }

  convertTaskLists(doc)

  for (const input of Array.from(doc.body.querySelectorAll('input'))) {
    input.remove()
  }

  // Strip visual styling & unsafe/internal attributes
  stripDisallowedAttributes(doc)

  // Unwrap presentational font & span elements (preserving inline-math)
  for (const el of Array.from(doc.body.querySelectorAll('font, span')).reverse()) {
    if (el.tagName.toLowerCase() === 'span' && el.getAttribute('data-type') === 'inline-math') {
      continue
    }
    unwrapElement(el)
  }

  unwrapStandaloneImages(doc)

  return sanitizeEditorHtml(doc.body.innerHTML)
}

const markdownParser = new Marked({
  gfm: true,
  breaks: true,
  extensions: [
    {
      name: 'blockMath',
      level: 'block',
      start(src: string) {
        return src.indexOf('$$')
      },
      tokenizer(src: string) {
        const match = /^\$\$\s*\n?([\s\S]+?)\n?\s*\$\$(?:\n|$)/.exec(src)
        if (!match) return undefined
        const latex = match[1].trim()
        if (!latex) return undefined
        return {
          type: 'blockMath',
          raw: match[0],
          latex,
        }
      },
      renderer(token) {
        const latex = typeof token.latex === 'string' ? token.latex : ''
        return `<div data-type="block-math" data-latex="${escapeHtmlAttr(latex)}"></div>\n`
      },
    },
    {
      name: 'inlineMath',
      level: 'inline',
      start(src: string) {
        INLINE_MATH_REGEX.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = INLINE_MATH_REGEX.exec(src)) !== null) {
          const idx = match.index
          if (idx > 0 && (src[idx - 1] === '\\' || src[idx - 1] === '$')) {
            continue
          }
          if (isLikelyInlineMathContent(match[1])) {
            return idx
          }
        }
        return undefined
      },
      tokenizer(src: string) {
        const match = INLINE_MATH_HEAD_REGEX.exec(src)
        if (!match) return undefined
        const latex = match[1]
        if (!isLikelyInlineMathContent(latex)) return undefined
        return {
          type: 'inlineMath',
          raw: match[0],
          latex,
        }
      },
      renderer(token) {
        const latex = typeof token.latex === 'string' ? token.latex : ''
        return `<span data-type="inline-math" data-latex="${escapeHtmlAttr(latex)}"></span>`
      },
    },
  ],
})

export function markdownToEditorHtml(markdown: string): string {
  const normalized = normalizeNewlines(markdown)
  if (!normalized.trim()) return ''

  const rendered = markdownParser.parse(normalized)
  const rawHtml = typeof rendered === 'string' ? rendered : ''
  if (!rawHtml.trim()) return ''

  const doc = new window.DOMParser().parseFromString(rawHtml, 'text/html')
  convertTaskLists(doc)
  for (const input of Array.from(doc.body.querySelectorAll('input'))) {
    input.remove()
  }
  stripDisallowedAttributes(doc)
  unwrapStandaloneImages(doc)

  return sanitizeEditorHtml(doc.body.innerHTML)
}

function unwrapBoxBlocks(fragment: Fragment): Fragment {
  if (fragment.childCount === 0) return fragment
  let allBoxBlocks = true
  fragment.forEach((child) => {
    if (child.type.name !== 'boxBlock') {
      allBoxBlocks = false
    }
  })
  if (!allBoxBlocks) return fragment

  const children: ProseMirrorNode[] = []
  fragment.forEach((box) => {
    box.content.forEach((inner) => {
      children.push(inner)
    })
  })
  return Fragment.from(children)
}

export function insertHtmlIntoCurrentBox(view: EditorView, html: string): boolean {
  if (!html || !html.trim()) return false
  const { state } = view
  const { schema, selection } = state

  const wrapper = document.createElement('div')
  wrapper.innerHTML = html

  const pmParser = ProseMirrorDOMParser.fromSchema(schema)
  const boxBlockType = schema.nodes.boxBlock
  let slice: Slice
  if (boxBlockType) {
    const dummyBox = boxBlockType.create()
    slice = pmParser.parseSlice(wrapper, { context: dummyBox.resolve(0) })
  } else {
    slice = pmParser.parseSlice(wrapper)
  }

  const unwrappedContent = unwrapBoxBlocks(slice.content)
  if (unwrappedContent.size === 0) return false

  const tr = state.tr
  const { $from } = selection

  // Case 1: Empty paragraph inside a block container (e.g. boxBlock) that accepts the pasted nodes
  if (
    selection.empty &&
    $from.parent.type.name === 'paragraph' &&
    $from.parent.content.size === 0 &&
    $from.depth >= 1 &&
    $from.node(-1).canReplace($from.index(-1), $from.indexAfter(-1), unwrappedContent)
  ) {
    tr.replaceWith($from.before(), $from.after(), unwrappedContent).scrollIntoView()
    view.dispatch(tr)
    return true
  }

  // Case 2a: Single paragraph -> merge inline at cursor / replace selection inline
  if (unwrappedContent.childCount === 1 && unwrappedContent.firstChild?.type.name === 'paragraph') {
    const inlineSlice = new Slice(unwrappedContent, 1, 1)
    tr.replaceSelection(inlineSlice).scrollIntoView()
    view.dispatch(tr)
    return true
  }

  // Case 2b: Multi-block or non-paragraph block paste -> keep block structure intact
  const openStart =
    unwrappedContent.firstChild?.type.name === 'paragraph' ? slice.openStart : 0
  const openEnd =
    unwrappedContent.lastChild?.type.name === 'paragraph' ? slice.openEnd : 0
  tr.replaceSelection(new Slice(unwrappedContent, openStart, openEnd)).scrollIntoView()
  view.dispatch(tr)
  return true
}
