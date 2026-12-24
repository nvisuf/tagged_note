import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import {
  cleanWebClipboardHtml,
  hasSemanticRichHtml,
  looksLikeMarkdown,
  markdownToEditorHtml,
} from './paste-utils'
import { createEditorExtensions, createEditorProps } from '../views/tiptap-editor/editor-config'
import type { Tag, TagPreset } from '../types/domain'

function createTestEditor(initialContent?: Record<string, any>) {
  const editorRef: { current: Editor | null } = { current: null }
  const allTagsRef = { current: [] as Tag[] }
  const presetsRef = { current: [] as TagPreset[] }
  const onSelectTagRef = { current: () => {} }
  const onSelectPresetRef = { current: () => {} }
  const documentIdRef = { current: 'doc_paste_test' }
  const assetRepoRef = { current: undefined }
  const showImageLinkHintRef = { current: () => {} }
  const persistAndMergeBlockTagValuesRef = { current: () => {} }

  const editor = new Editor({
    extensions: createEditorExtensions({
      editorId: 'ed_paste_test',
      editorRef,
      allTagsRef,
      presetsRef,
      onSelectTagRef,
      onSelectPresetRef,
    }),
    editorProps: createEditorProps({
      editorId: 'ed_paste_test',
      editorRef,
      documentIdRef,
      assetRepoRef,
      showImageLinkHintRef,
      persistAndMergeBlockTagValuesRef,
    }),
    content: initialContent ?? {
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'blk_1', width: 100, collapsed: false },
          content: [{ type: 'paragraph' }],
        },
      ],
    },
  })
  editorRef.current = editor
  return editor
}

function dispatchPaste(
  editor: Editor,
  data: { plain?: string; html?: string; files?: File[] }
) {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
  const clipboardData = {
    getData: (type: string) => {
      if (type === 'text/plain') return data.plain ?? ''
      if (type === 'text/html') return data.html ?? ''
      return ''
    },
    files: data.files ?? [],
    types: [
      ...(data.plain ? ['text/plain'] : []),
      ...(data.html ? ['text/html'] : []),
    ],
  }
  Object.defineProperty(event, 'clipboardData', { value: clipboardData })
  editor.view.dom.dispatchEvent(event)
  return event
}

function getFirstBox(editor: Editor): any {
  return editor.getJSON().content![0]
}

function dispatchCtrlShiftV(editor: Editor) {
  const event = new KeyboardEvent('keydown', {
    key: 'V',
    ctrlKey: true,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  })
  editor.view.dom.dispatchEvent(event)
  return event
}

describe('paste-utils', () => {
  describe('looksLikeMarkdown', () => {
    it('detects common block and inline Markdown syntax', () => {
      expect(looksLikeMarkdown('# Title')).toBe(true)
      expect(looksLikeMarkdown('### Sub heading')).toBe(true)
      expect(looksLikeMarkdown('- item 1\n- item 2')).toBe(true)
      expect(looksLikeMarkdown('1. first\n2. second')).toBe(true)
      expect(looksLikeMarkdown('1. single ordered item')).toBe(true)
      expect(looksLikeMarkdown('- [ ] todo\n- [x] done')).toBe(true)
      expect(looksLikeMarkdown('> quoted text')).toBe(true)
      expect(looksLikeMarkdown('```ts\nconst x = 1\n```')).toBe(true)
      expect(looksLikeMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe(true)
      expect(looksLikeMarkdown('above\n---\nbelow')).toBe(true)
      expect(looksLikeMarkdown('$$E = mc^2$$')).toBe(true)
      expect(looksLikeMarkdown('Check [Google](https://google.com)')).toBe(true)
      expect(looksLikeMarkdown('![pic](https://example.com/a.png)')).toBe(true)
      expect(looksLikeMarkdown('This is **bold** text')).toBe(true)
      expect(looksLikeMarkdown('This is __bold__ text')).toBe(true)
      expect(looksLikeMarkdown('This is ~~deleted~~ text')).toBe(true)
      expect(looksLikeMarkdown('Use `const a = 1` here')).toBe(true)
      expect(looksLikeMarkdown('This is *italic* text')).toBe(true)
      expect(looksLikeMarkdown('Formula $E=mc^2$ inside text')).toBe(true)
    })

    it('avoids false positives for tags, currency, plain text, and bare URLs', () => {
      expect(looksLikeMarkdown('#标签')).toBe(false)
      expect(looksLikeMarkdown('#tag1 #tag2')).toBe(false)
      expect(looksLikeMarkdown('$100')).toBe(false)
      expect(looksLikeMarkdown('价格 $50 到 $80')).toBe(false)
      expect(looksLikeMarkdown('Cost is $50 - $60')).toBe(false)
      expect(looksLikeMarkdown('普通中文句子，没有任何格式。')).toBe(false)
      expect(looksLikeMarkdown('Just a normal English sentence.')).toBe(false)
      expect(looksLikeMarkdown('https://example.com/page')).toBe(false)
      expect(looksLikeMarkdown('   ')).toBe(false)
    })
  })

  describe('hasSemanticRichHtml', () => {
    it('detects semantic webpage HTML and ignores VS Code styled Markdown wrappers', () => {
      expect(hasSemanticRichHtml('<h2>Heading</h2>')).toBe(true)
      expect(hasSemanticRichHtml('<p>Hello <strong>world</strong></p>')).toBe(true)
      expect(hasSemanticRichHtml('<span style="font-weight:700">Bold</span>')).toBe(true)
      expect(hasSemanticRichHtml('<span style="color:red;background:white">Plain</span>')).toBe(false)
      expect(
        hasSemanticRichHtml(
          '<div><span style="font-weight:bold;color:#569cd6"># Title</span></div>',
          '# Title\n\nSome **bold** text'
        )
      ).toBe(false)
    })
  })

  describe('cleanWebClipboardHtml', () => {
    it('strips visual styles and unsafe elements while keeping semantics', () => {
      const dirty = `
        <script>alert(1)</script>
        <h2 style="color:red;font-size:28px;background:white" class="title" id="h2-1">标题</h2>
        <p style="font-family:Arial;color:#333;background-color:#fff" data-bg-color="#fff">
          <font color="blue">普通</font>
          <span style="font-weight:700;color:green">粗体</span>
          <span style="font-style:italic;background:yellow">斜体</span>
          <span style="text-decoration:line-through">删除</span>
          <a href="https://example.com" target="_blank" style="color:purple">链接</a>
        </p>
        <pre><code class="hljs language-ts" style="background:#000">const a = 1</code></pre>
        <ul>
          <li><input type="checkbox" checked disabled /> 已完成</li>
          <li><input type="checkbox" /> 待办</li>
          <li>普通项</li>
        </ul>
        <p><img src="https://example.com/img.png" alt="demo" width="400" height="200" style="border:1px solid red" /></p>
      `
      const cleaned = cleanWebClipboardHtml(dirty)
      const doc = new DOMParser().parseFromString(cleaned, 'text/html')

      expect(doc.querySelector('script')).toBeNull()
      expect(doc.querySelector('font')).toBeNull()
      expect(doc.querySelector('[style]')).toBeNull()
      expect(doc.querySelector('[data-bg-color]')).toBeNull()
      expect(doc.querySelector('h2')?.textContent).toBe('标题')
      expect(doc.querySelector('strong')?.textContent).toBe('粗体')
      expect(doc.querySelector('em')?.textContent).toBe('斜体')
      expect(doc.querySelector('s')?.textContent).toBe('删除')
      expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com')
      expect(doc.querySelector('pre code')?.getAttribute('class')).toBe('language-ts')

      const taskList = doc.querySelector('ul[data-type="taskList"]')
      expect(taskList).not.toBeNull()
      const taskItems = taskList!.querySelectorAll('li[data-type="taskItem"]')
      expect(taskItems.length).toBe(2)
      expect(taskItems[0].getAttribute('data-checked')).toBe('true')
      expect(taskItems[1].getAttribute('data-checked')).toBe('false')

      // Mixed normal item split into a separate ul
      const normalUl = Array.from(doc.querySelectorAll('ul')).find(
        (ul) => ul.getAttribute('data-type') !== 'taskList'
      )
      expect(normalUl?.textContent?.trim()).toBe('普通项')

      // Standalone image unwrapped from <p> and dimensions stripped
      const img = doc.querySelector('img')
      expect(img?.parentElement?.tagName.toLowerCase()).toBe('body')
      expect(img?.getAttribute('width')).toBeNull()
    })
  })

  describe('markdownToEditorHtml', () => {
    it('converts Markdown features including math, task lists, tables, and standalone images', () => {
      const md = [
        '# Title',
        '',
        'Paragraph with **bold**, $E=mc^2$, price $100, and #标签.',
        '',
        '- [x] Done task',
        '- [ ] Open task',
        '',
        '| Col1 | Col2 |',
        '| --- | --- |',
        '| V1 | V2 |',
        '',
        '```js',
        'console.log("$notMath$")',
        '```',
        '',
        '![ext](https://example.com/a.png)',
        '',
        '$$',
        'a^2 + b^2 = c^2',
        '$$',
      ].join('\n')

      const html = markdownToEditorHtml(md)
      const doc = new DOMParser().parseFromString(html, 'text/html')

      expect(doc.querySelector('h1')?.textContent).toBe('Title')
      expect(doc.querySelector('strong')?.textContent).toBe('bold')
      expect(doc.querySelector('span[data-type="inline-math"]')?.getAttribute('data-latex')).toBe('E=mc^2')
      expect(doc.body.textContent).toContain('$100')
      expect(doc.body.textContent).toContain('#标签')

      const taskItems = doc.querySelectorAll('ul[data-type="taskList"] > li[data-type="taskItem"]')
      expect(taskItems.length).toBe(2)
      expect(taskItems[0].getAttribute('data-checked')).toBe('true')
      expect(taskItems[1].getAttribute('data-checked')).toBe('false')

      expect(doc.querySelector('table')).not.toBeNull()
      expect(doc.querySelector('pre code')?.getAttribute('class')).toBe('language-js')
      expect(doc.querySelector('pre code')?.textContent).toContain('$notMath$')

      const img = doc.querySelector('img')
      expect(img?.getAttribute('src')).toBe('https://example.com/a.png')
      expect(img?.parentElement?.tagName.toLowerCase()).toBe('body')

      const blockMath = doc.querySelector('div[data-type="block-math"]')
      expect(blockMath?.getAttribute('data-latex')).toBe('a^2 + b^2 = c^2')
    })

    it('keeps #标签 as plain paragraph and leaves $100 untouched', () => {
      const html = markdownToEditorHtml('#标签\n\n售价 $100')
      const doc = new DOMParser().parseFromString(html, 'text/html')
      expect(doc.querySelector('h1')).toBeNull()
      expect(doc.querySelector('span[data-type="inline-math"]')).toBeNull()
      expect(doc.body.textContent).toContain('#标签')
      expect(doc.body.textContent).toContain('$100')
    })
  })

  describe('TipTap editor paste integration', () => {
    it('pastes multi-block Markdown into sibling blocks inside the single current boxBlock', () => {
      const editor = createTestEditor()
      editor.commands.focus(2)

      const md = [
        '# Title',
        '',
        'Text with **bold** and $E=mc^2$',
        '',
        '- [x] done',
        '',
        '| A | B |',
        '| --- | --- |',
        '| 1 | 2 |',
        '',
        '![ext](https://example.com/a.png)',
        '',
        '$$a^2+b^2=c^2$$',
      ].join('\n')

      const ev = dispatchPaste(editor, { plain: md })
      expect(ev.defaultPrevented).toBe(true)

      const json = editor.getJSON()
      expect(json.content?.length).toBe(1)
      const box = json.content![0]
      expect(box.type).toBe('boxBlock')

      const childTypes = (box.content ?? []).map((n: any) => n.type)
      expect(childTypes).toEqual([
        'heading',
        'paragraph',
        'taskList',
        'table',
        'image',
        'blockMath',
      ])
      // Ensure no nested boxBlock was created
      expect(childTypes).not.toContain('boxBlock')

      const para: any = box.content![1]
      expect(para.content?.some((n: any) => n.type === 'inlineMath' && n.attrs?.latex === 'E=mc^2')).toBe(true)
      expect(para.content?.some((n: any) => n.marks?.some((m: any) => m.type === 'bold'))).toBe(true)

      editor.destroy()
    })

    it('merges inline Markdown inside an existing paragraph', () => {
      const editor = createTestEditor({
        type: 'doc',
        content: [
          {
            type: 'boxBlock',
            attrs: { blockId: 'blk_1', width: 100, collapsed: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello world' }] }],
          },
        ],
      })
      // Position cursor right after "hello "
      editor.commands.setTextSelection(8)

      dispatchPaste(editor, { plain: '**bold**' })

      const box = getFirstBox(editor)
      expect(box.content?.length).toBe(1)
      expect(box.content![0].type).toBe('paragraph')
      expect(box.content![0].content?.some((n: any) => n.text === 'bold' && n.marks?.some((m: any) => m.type === 'bold'))).toBe(true)
      expect(editor.getText()).toContain('hello boldworld')

      editor.destroy()
    })

    it('strips web HTML color, background-color, and font-size while keeping heading and bold', () => {
      const editor = createTestEditor()
      editor.commands.focus(2)

      dispatchPaste(editor, {
        html: '<h2 style="color:red;background-color:white;font-size:24px">Web H2</h2><p style="background-color:white"><span style="color:red;font-size:24px"><strong>Important</strong> text</span></p>',
        plain: 'Web H2\nImportant text',
      })

      const box = getFirstBox(editor)
      expect(box.content?.[0]?.type).toBe('heading')
      expect(box.content?.[0]?.attrs?.backgroundColor).toBeNull()
      const para = box.content?.[1]
      expect(para?.type).toBe('paragraph')
      expect(para?.attrs?.backgroundColor).toBeNull()

      const boldNode = para?.content?.find((n: any) => n.text === 'Important')
      expect(boldNode?.marks?.map((m: any) => m.type)).toEqual(['bold'])

      editor.destroy()
    })

    it('pastes unsemantic styled web HTML as clean plain text', () => {
      const editor = createTestEditor()
      editor.commands.focus(2)

      dispatchPaste(editor, {
        html: '<span style="color:red;background:white">hello</span>',
        plain: 'hello',
      })

      const box = getFirstBox(editor)
      const para = box.content![0]
      expect(para.type).toBe('paragraph')
      expect(para.attrs?.backgroundColor).toBeNull()
      expect(para.content?.[0]?.text).toBe('hello')
      expect(para.content?.[0]?.marks).toBeUndefined()

      editor.destroy()
    })

    it('parses VS Code syntax-highlighted Markdown HTML wrapper as Markdown', () => {
      const editor = createTestEditor()
      editor.commands.focus(2)

      dispatchPaste(editor, {
        html: '<div style="background:#1e1e1e;color:#d4d4d4"><span style="font-weight:bold;color:#569cd6"># VSCode Title</span></div>',
        plain: '# VSCode Title\n\nBody **strong**',
      })

      const box = getFirstBox(editor)
      expect(box.content?.[0]?.type).toBe('heading')
      expect(box.content?.[0]?.content?.[0]?.text).toBe('VSCode Title')
      expect(box.content?.[1]?.type).toBe('paragraph')

      editor.destroy()
    })

    it('forces raw plain text paste on Ctrl+Shift+V for both Markdown and rich HTML', () => {
      const editor = createTestEditor()
      editor.commands.focus(2)

      dispatchCtrlShiftV(editor)
      dispatchPaste(editor, { plain: '# Title\n**bold**' })

      let box = getFirstBox(editor)
      expect(box.content?.every((n: any) => n.type === 'paragraph')).toBe(true)
      expect(editor.getText()).toContain('# Title')
      expect(editor.getText()).toContain('**bold**')

      // Rich HTML should also stay plain text on Ctrl+Shift+V
      editor.commands.selectAll()
      dispatchCtrlShiftV(editor)
      dispatchPaste(editor, {
        html: '<h2>Big</h2><p><strong>Rich</strong></p>',
        plain: 'Big\nRich',
      })

      box = getFirstBox(editor)
      expect(box.content?.every((n: any) => n.type === 'paragraph')).toBe(true)
      expect(editor.getText()).toContain('Big')
      expect(editor.getText()).toContain('Rich')

      editor.destroy()
    })

    it('pastes raw Markdown text verbatim inside a codeBlock', () => {
      const editor = createTestEditor({
        type: 'doc',
        content: [
          {
            type: 'boxBlock',
            attrs: { blockId: 'blk_1', width: 100, collapsed: false },
            content: [{ type: 'codeBlock' }],
          },
        ],
      })
      editor.commands.setTextSelection(2)

      const rawMd = '# Not a heading\n**not bold**'
      dispatchPaste(editor, { plain: rawMd })

      const box = getFirstBox(editor)
      expect(box.content?.length).toBe(1)
      expect(box.content![0].type).toBe('codeBlock')
      expect(box.content![0].content?.[0]?.text).toBe(rawMd)

      editor.destroy()
    })
  })
})
