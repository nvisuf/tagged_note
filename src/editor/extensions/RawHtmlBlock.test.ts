import { describe, it, expect, afterEach, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { BoxBlock, BoxDocument } from './BoxBlock'
import {
  RawHtmlBlock,
  sanitizeRawHtml,
  pasteHtmlBlockFromClipboard,
  getRawHtmlSummaryText,
  extractSourceUrlFromRawHtml,
  formatSourceDisplay,
} from './RawHtmlBlock'
import {
  buildRawHtmlExportFilename,
  buildStandaloneHtmlDocument,
  exportRawHtmlBlock,
} from '../raw-html-export'

function createEditor(content = '<p></p>') {
  return new Editor({
    extensions: [StarterKit, RawHtmlBlock],
    content,
  })
}

function createBoxEditor(content: string) {
  return new Editor({
    extensions: [
      BoxDocument,
      BoxBlock,
      StarterKit.configure({ document: false }),
      RawHtmlBlock,
    ],
    content,
  })
}

function findFirstNodePos(editor: Editor, typeName: string): number {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === typeName) {
      found = pos
      return false
    }
    return true
  })
  return found
}

describe('RawHtmlBlock', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sanitizeRawHtml preserves styles and rich markup while stripping XSS payloads', () => {
    const dirty =
      '<style>.card { color: red; }</style><div class="card" style="padding: 8px;" onclick="alert(1)"><img src="x" onerror="alert(2)"><strong>Hello</strong><script>alert(3)</script><iframe src="https://evil.test"></iframe></div>'

    const clean = sanitizeRawHtml(dirty)

    expect(clean).toContain('<style>.card { color: red; }</style>')
    expect(clean).toContain('<strong>Hello</strong>')
    expect(clean).toContain('style="padding: 8px;"')
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('<iframe')
    expect(clean).not.toContain('onerror')
    expect(clean).not.toContain('onclick')
  })

  it('sanitizeRawHtml preserves Wikipedia MathML markup and removes annotation source text', () => {
    const wikiMath =
      '<p>即 <math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mstyle displaystyle="true"><msub><mi>A</mi><mi>j</mi></msub><mo>∈</mo><mi>J</mi></mstyle></mrow><annotation encoding="application/x-tex">A_j \\in J</annotation><annotation-xml encoding="MathML-Content"><ci>A</ci></annotation-xml></semantics></math>。</p>'

    const clean = sanitizeRawHtml(wikiMath)

    expect(clean).toContain('<math')
    expect(clean).toContain('<mrow>')
    expect(clean).toContain('<msub>')
    expect(clean).toContain('<mi>A</mi>')
    expect(clean).toContain('<mo>∈</mo>')
    expect(clean).toContain('<mstyle')
    expect(clean).not.toContain('<annotation')
    expect(clean).not.toContain('A_j \\in J')
  })

  it('sanitizeRawHtml preserves local SVG <use> references for MathJax while stripping external/javascript hrefs', () => {
    const mathJaxSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs><path id="MJX-84-NCM-N-2286" d="M669 87Z"></path></defs><g><use data-c="2286" xlink:href="#MJX-84-NCM-N-2286"></use><use href="https://evil.test/x.svg#a"></use><use xlink:href="javascript:alert(1)"></use></g></svg>'

    const clean = sanitizeRawHtml(mathJaxSvg)

    expect(clean).toContain('<use')
    expect(clean).toContain('#MJX-84-NCM-N-2286')
    expect(clean).not.toContain('https://evil.test')
    expect(clean).not.toContain('javascript:')
  })

  it('insertRawHtmlBlock inserts a rawHtmlBlock node and serializes data-type="raw-html-block"', () => {
    const editor = createEditor('<p>Intro</p>')
    const inserted = editor.commands.insertRawHtmlBlock(
      '<p style="color: blue;">Rich</p><script>evil()</script>'
    )

    expect(inserted).toBe(true)

    const json = editor.getJSON()
    const rawNode = json.content?.find((node) => node.type === 'rawHtmlBlock')
    expect(rawNode).toBeDefined()
    expect(rawNode?.attrs?.html).toContain('<p style="color: blue;">Rich</p>')
    expect(rawNode?.attrs?.html).not.toContain('<script')

    const serialized = editor.getHTML()
    expect(serialized).toContain('data-type="raw-html-block"')
    expect(serialized).toContain('data-html=')

    const reloaded = createEditor(serialized)
    const reloadedNode = reloaded.getJSON().content?.find((node) => node.type === 'rawHtmlBlock')
    expect(reloadedNode?.attrs?.html).toContain('<p style="color: blue;">Rich</p>')

    editor.destroy()
    reloaded.destroy()
  })

  it('pasteHtmlBlockFromClipboard reads text/html and falls back to text/plain', async () => {
    const editor = createEditor('<p></p>')

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        read: vi.fn().mockResolvedValue([
          {
            types: ['text/html', 'text/plain'],
            getType: async (type: string) =>
              new Blob(
                [type === 'text/html' ? '<div><b>From HTML</b></div>' : 'plain fallback'],
                { type }
              ),
          },
        ]),
      },
    })

    const res1 = await pasteHtmlBlockFromClipboard(editor)
    expect(res1).toEqual({ ok: true })
    expect(editor.getHTML()).toContain('data-type="raw-html-block"')
    expect(editor.getHTML()).toContain('From HTML')

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        read: vi.fn().mockResolvedValue([
          {
            types: ['text/plain'],
            getType: async () => new Blob(['<span>Plain HTML source</span>'], { type: 'text/plain' }),
          },
        ]),
      },
    })

    const res2 = await pasteHtmlBlockFromClipboard(editor)
    expect(res2).toEqual({ ok: true })
    expect(editor.getHTML()).toContain('Plain HTML source')

    editor.destroy()
  })

  it('pasteHtmlBlockFromClipboard returns error when clipboard is empty or denied', async () => {
    const editor = createEditor('<p></p>')

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        read: vi.fn().mockResolvedValue([
          {
            types: ['text/plain'],
            getType: async () => new Blob(['   '], { type: 'text/plain' }),
          },
        ]),
      },
    })

    const emptyRes = await pasteHtmlBlockFromClipboard(editor)
    expect(emptyRes).toEqual({ ok: false, reason: '剪贴板为空' })

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        read: vi.fn().mockRejectedValue(new Error('Permission denied')),
      },
    })

    const deniedRes = await pasteHtmlBlockFromClipboard(editor)
    expect(deniedRes.ok).toBe(false)
    expect(deniedRes.reason).toContain('剪贴板权限')

    editor.destroy()
  })

  it('sanitizeRawHtml preserves safe links with target="_blank" and rel while stripping javascript: URLs', () => {
    const input =
      '<p>参考 <a href="https://example.com/docs" title="Docs">官方文档</a> 和 <a href="javascript:alert(1)">恶意链接</a></p>'
    const clean = sanitizeRawHtml(input)

    expect(clean).toContain('href="https://example.com/docs"')
    expect(clean).toContain('target="_blank"')
    expect(clean).toContain('rel="noopener noreferrer"')
    expect(clean).toContain('title="Docs"')
    expect(clean).not.toContain('javascript:')
  })

  it('persists collapsed state on rawHtmlBlock and extracts summary text cleanly', () => {
    const editor = createEditor('<p></p>')
    editor.commands.insertContent({
      type: 'rawHtmlBlock',
      attrs: {
        html: '<style>.x{color:red}</style><p>这是一段 <a href="https://example.com">带链接的HTML</a> 内容</p>',
        collapsed: true,
      },
    })

    const html = editor.getHTML()
    expect(html).toContain('data-collapsed="true"')

    const reloaded = createEditor(html)
    const node = reloaded.getJSON().content?.find((n) => n.type === 'rawHtmlBlock')
    expect(node?.attrs?.collapsed).toBe(true)

    expect(
      getRawHtmlSummaryText('<style>.a{}</style><p>第一行   <strong>摘要</strong></p>')
    ).toBe('第一行 摘要')

    editor.destroy()
    reloaded.destroy()
  })

  it('extracts sourceUrl from raw clipboard metadata when available', () => {
    const cfHtml = [
      'Version:0.9',
      'StartHTML:00000097',
      'SourceURL:https://docs.example.com/guide/tiptap?tab=1',
      '<!--StartFragment--><p>Hello</p><!--EndFragment-->',
    ].join('\n')
    expect(extractSourceUrlFromRawHtml(cfHtml)).toBe('https://docs.example.com/guide/tiptap?tab=1')

    expect(
      extractSourceUrlFromRawHtml('<base href="https://news.example.org/post/42"><p>Body</p>')
    ).toBe('https://news.example.org/post/42')

    expect(
      extractSourceUrlFromRawHtml(
        '<link rel="canonical" href="https://blog.example.dev/article"><p>Body</p>'
      )
    ).toBe('https://blog.example.dev/article')

    expect(
      extractSourceUrlFromRawHtml('<!-- SourceURL: https://comment.example.net/page --><p>Hi</p>')
    ).toBe('https://comment.example.net/page')

    expect(extractSourceUrlFromRawHtml('<p>No metadata</p>')).toBe('')
    expect(formatSourceDisplay('https://docs.example.com/guide/tiptap?tab=1')).toBe(
      'docs.example.com/guide/tiptap'
    )
    expect(formatSourceDisplay('本地手册第 3 章')).toBe('本地手册第 3 章')
  })

  it('auto-populates and persists sourceUrl on rawHtmlBlock HTML round-trip', () => {
    const editor = createEditor('<p></p>')
    editor.commands.insertRawHtmlBlock(
      'SourceURL:https://developer.mozilla.org/en-US/docs/Web/API/Clipboard\n<p>Clipboard API</p>'
    )

    const html = editor.getHTML()
    expect(html).toContain('data-source-url="https://developer.mozilla.org/en-US/docs/Web/API/Clipboard"')

    const reloaded = createEditor(html)
    const node = reloaded.getJSON().content?.find((n) => n.type === 'rawHtmlBlock')
    expect(node?.attrs?.sourceUrl).toBe('https://developer.mozilla.org/en-US/docs/Web/API/Clipboard')

    // Manual sourceUrl overrides metadata if supplied
    editor.commands.insertRawHtmlBlock('<p>Manual</p>', '自定义来源笔记')
    const secondNode = editor
      .getJSON()
      .content?.filter((n) => n.type === 'rawHtmlBlock')
      .at(-1)
    expect(secondNode?.attrs?.sourceUrl).toBe('自定义来源笔记')

    editor.destroy()
    reloaded.destroy()
  })

  it('exits rawHtmlBlock to a paragraph in parent boxBlock on Alt-Enter and reuses empty trailing paragraph', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block"><div data-type="raw-html-block" data-html="<p>Widget</p>"></div></div>'
    )

    const rawPos = findFirstNodePos(editor, 'rawHtmlBlock')
    expect(rawPos).toBeGreaterThanOrEqual(0)
    editor.commands.setNodeSelection(rawPos)

    const altEnterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      altKey: true,
      bubbles: true,
      cancelable: true,
    })
    const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, altEnterEvent))
    expect(handled).toBe(true)

    const box = editor.state.doc.child(0)
    expect(box.childCount).toBe(2)
    expect(box.child(0).type.name).toBe('rawHtmlBlock')
    expect(box.child(1).type.name).toBe('paragraph')
    expect(box.child(1).content.size).toBe(0)

    const { $from } = editor.state.selection
    expect($from.depth).toBe(2)
    expect($from.node(1).type.name).toBe('boxBlock')
    expect($from.parent.type.name).toBe('paragraph')
    expect($from.index(1)).toBe(1)

    // Calling exitRawHtmlBlockToParent again reuses existing empty trailing paragraph
    expect(editor.commands.exitRawHtmlBlockToParent(rawPos)).toBe(true)
    expect(editor.state.doc.child(0).childCount).toBe(2)
    expect(editor.state.selection.$from.index(1)).toBe(1)

    editor.destroy()
  })

  it('creates a sibling boxBlock after rawHtmlBlock on Mod-Enter without deleting the HTML block', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block"><div data-type="raw-html-block" data-html="<p>Card</p>"></div></div>'
    )

    const rawPos = findFirstNodePos(editor, 'rawHtmlBlock')
    editor.commands.setNodeSelection(rawPos)

    const modEnterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, modEnterEvent))
    expect(handled).toBe(true)

    expect(editor.state.doc.childCount).toBe(2)
    const firstBox = editor.state.doc.child(0)
    const secondBox = editor.state.doc.child(1)
    expect(firstBox.childCount).toBe(1)
    expect(firstBox.child(0).type.name).toBe('rawHtmlBlock')
    expect(secondBox.childCount).toBe(1)
    expect(secondBox.child(0).type.name).toBe('paragraph')

    const { $from } = editor.state.selection
    expect($from.node(1)).toBe(secondBox)

    editor.destroy()
  })

  it('deletes sole rawHtmlBlock in a boxBlock by replacing with an empty paragraph and moving cursor inside', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block"><div data-type="raw-html-block" data-html="<p>Only</p>"></div></div>'
    )

    const rawPos = findFirstNodePos(editor, 'rawHtmlBlock')
    editor.commands.setNodeSelection(rawPos)

    const backspaceEvent = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    })
    const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, backspaceEvent))
    expect(handled).toBe(true)

    expect(editor.state.doc.childCount).toBe(1)
    const box = editor.state.doc.child(0)
    expect(box.type.name).toBe('boxBlock')
    expect(box.childCount).toBe(1)
    expect(box.child(0).type.name).toBe('paragraph')
    expect(box.child(0).content.size).toBe(0)

    const { $from } = editor.state.selection
    expect($from.depth).toBe(2)
    expect($from.node(1)).toBe(box)
    expect($from.parent.type.name).toBe('paragraph')

    editor.destroy()
  })

  it('deletes rawHtmlBlock with sibling paragraphs and keeps cursor inside parent boxBlock', () => {
    const editor = createBoxEditor(
      '<div data-type="box-block"><p>Before</p></div><div data-type="box-block"><div data-type="raw-html-block" data-html="<p>Middle</p>"></div><p>After</p></div>'
    )

    const rawPos = findFirstNodePos(editor, 'rawHtmlBlock')
    expect(editor.commands.deleteRawHtmlBlockAt(rawPos)).toBe(true)

    expect(editor.state.doc.childCount).toBe(2)
    const secondBox = editor.state.doc.child(1)
    expect(secondBox.childCount).toBe(1)
    expect(secondBox.child(0).type.name).toBe('paragraph')
    expect(secondBox.child(0).textContent).toBe('After')

    const { $from } = editor.state.selection
    expect($from.node(1)).toBe(secondBox)

    editor.destroy()
  })

  it('persists rawHtmlBlock width across HTML serialization and omits default 100%', () => {
    const editor = createEditor('<p></p>')
    editor.commands.insertContent([
      {
        type: 'rawHtmlBlock',
        attrs: { html: '<p>Half</p>', width: 50 },
      },
      {
        type: 'rawHtmlBlock',
        attrs: { html: '<p>Full</p>', width: 100 },
      },
    ])

    const html = editor.getHTML()
    expect(html).toContain('data-width="50"')
    expect(html).not.toContain('data-width="100"')

    const reloaded = createEditor(html)
    const blocks = reloaded.getJSON().content?.filter((n) => n.type === 'rawHtmlBlock') ?? []
    expect(blocks).toHaveLength(2)
    expect(blocks[0]?.attrs?.width).toBe(50)
    expect(blocks[1]?.attrs?.width).toBe(100)

    editor.destroy()
    reloaded.destroy()
  })

  it('insertRawHtmlBlock preserves original rawHtml while sanitizing html, and round-trips data-raw-html', () => {
    const editor = createEditor('<p></p>')
    const original = '<p style="color: blue;">Rich</p><script>evil()</script>'

    expect(editor.commands.insertRawHtmlBlock(original)).toBe(true)

    const rawNode = editor.getJSON().content?.find((node) => node.type === 'rawHtmlBlock')
    expect(rawNode?.attrs?.html).toContain('<p style="color: blue;">Rich</p>')
    expect(rawNode?.attrs?.html).not.toContain('<script')
    expect(rawNode?.attrs?.rawHtml).toBe(original)

    const serialized = editor.getHTML()
    expect(serialized).toContain('data-raw-html=')

    const reloaded = createEditor(serialized)
    const reloadedNode = reloaded.getJSON().content?.find((node) => node.type === 'rawHtmlBlock')
    expect(reloadedNode?.attrs?.rawHtml).toBe(original)
    expect(reloadedNode?.attrs?.html).not.toContain('<script')

    editor.destroy()
    reloaded.destroy()
  })

  it('buildStandaloneHtmlDocument supports sanitized and raw modes with optional base href', () => {
    const sanitizedDoc = buildStandaloneHtmlDocument(
      '<p>Hello</p><script>alert(1)</script>',
      { title: 'Sample & "Quote"', sourceUrl: 'https://example.com/post?a=1&b=2', mode: 'sanitized' }
    )
    expect(sanitizedDoc).toContain('<!DOCTYPE html>')
    expect(sanitizedDoc).toContain('<title>Sample &amp; &quot;Quote&quot;</title>')
    expect(sanitizedDoc).toContain('<base href="https://example.com/post?a=1&amp;b=2">')
    expect(sanitizedDoc).toContain('<p>Hello</p>')
    expect(sanitizedDoc).not.toContain('<script>')

    const rawFragmentDoc = buildStandaloneHtmlDocument(
      '<p>Raw</p><script>keepMe()</script>',
      { title: 'RawFrag', sourceUrl: 'javascript:alert(1)', mode: 'raw' }
    )
    expect(rawFragmentDoc).toContain('<!DOCTYPE html>')
    expect(rawFragmentDoc).toContain('<script>keepMe()</script>')
    expect(rawFragmentDoc).not.toContain('<base href=')

    const cfFullDoc =
      'Version:0.9\r\nStartHTML:00000100\r\nSourceURL:https://example.com\r\n<!DOCTYPE html><html><body><script>raw()</script></body></html>'
    expect(buildStandaloneHtmlDocument(cfFullDoc, { mode: 'raw' })).toBe(
      '<!DOCTYPE html><html><body><script>raw()</script></body></html>'
    )
  })

  it('buildRawHtmlExportFilename sanitizes illegal characters and adds -raw suffix', () => {
    expect(buildRawHtmlExportFilename('<h1>Hello: World/Test?</h1>', 'sanitized')).toBe(
      'Hello-World-Test.html'
    )
    expect(buildRawHtmlExportFilename('<h1>Hello: World/Test?</h1>', 'raw')).toBe(
      'Hello-World-Test-raw.html'
    )
    expect(buildRawHtmlExportFilename('<div>   </div>', 'sanitized')).toBe('html-block.html')
  })

  it('exportRawHtmlBlock skips raw export when rawHtml is empty and downloads Blob when valid', () => {
    expect(exportRawHtmlBlock({ html: '<p>Old</p>', rawHtml: '' }, 'raw')).toBe(false)

    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    const createObjectURLMock = vi.fn(() => 'blob:mock-url')
    const revokeObjectURLMock = vi.fn()
    URL.createObjectURL = createObjectURLMock
    URL.revokeObjectURL = revokeObjectURLMock
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    vi.useFakeTimers()
    try {
      const ok = exportRawHtmlBlock(
        {
          html: '<p>Clean</p>',
          rawHtml: '<p>Raw</p><script>1</script>',
          sourceUrl: 'https://example.com',
        },
        'raw'
      )
      expect(ok).toBe(true)
      expect(createObjectURLMock).toHaveBeenCalledTimes(1)
      expect(clickSpy).toHaveBeenCalledTimes(1)

      vi.runAllTimers()
      expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-url')
    } finally {
      vi.useRealTimers()
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
    }
  })
})
