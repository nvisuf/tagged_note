import { describe, it, expect, afterEach, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { RawHtmlBlock, sanitizeRawHtml, pasteHtmlBlockFromClipboard } from './RawHtmlBlock'

function createEditor(content = '<p></p>') {
  return new Editor({
    extensions: [StarterKit, RawHtmlBlock],
    content,
  })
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
})
