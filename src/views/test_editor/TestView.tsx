import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import { TextStyleKit } from '@tiptap/extension-text-style'
import { ListKit } from '@tiptap/extension-list'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import DragHandle from '@tiptap/extension-drag-handle-react'
import { useEditor, EditorContent } from '@tiptap/react'
import { Toolbar } from '../../editor/components/EditorToolBar'
import { BlockActionMenu } from '../../editor/components/BlockActionMenu'
import { RawHtmlBlock } from '../../editor/extensions/RawHtmlBlock'
import { useState } from 'react'

const DRAG_HANDLE_POSITION = {
  placement: 'left-start' as const,
}

const NESTED_CONFIG = {
  edgeDetection: {
    threshold: -12,
    edges: ['left' as const],
  },
}

export const TestView: React.FC = () => {
  const [hoveredPos, setHoveredPos] = useState<number | null>(null)
  const editor = useEditor({
    extensions: [
      StarterKit,
      TextStyleKit,
      Image,
      TableKit,
      ListKit,
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Placeholder.configure({
        placeholder: 'Type / for commands...',
      }),
      RawHtmlBlock,
    ],
    content: `
      <h1>The Complete Guide to Modern Web Development</h1>
      <ul>
          <p>
          paragraph
           <br/>
           shift+enter
          </p>
          <ul>
            <p>
            another sub list
            <br/>
            shift+enter
            </p>
            <li>sub list item</li>
          </ul>
          <p>
           another paragraph
          </p>
          
      </ul>

      
      <ul data-type="taskList">
        <li data-type="taskItem" data-checked="true">A list item</li>
        <li data-type="taskItem" data-checked="false">And another one</li>
      </ul>

      <p>Web development has evolved significantly over the past decade. What once required multiple tools and complex setups can now be accomplished with modern frameworks and libraries that prioritize developer experience.</p>

        <img src="https://unsplash.it/500/500" alt="Random Image" />

        <p dir="rtl">تجربة سحب هذا النص توضح كيف يجب أن يلتصق شبح السحب بالمؤشر حتى داخل المحتوى من اليمين إلى اليسار.</p>

        <h2>Getting Started</h2>
      <p>Before diving into the technical details, it's important to understand the foundational concepts that make modern web development possible.</p>

      <blockquote>
        <p>"The best code is no code at all. Every new line of code you willingly bring into the world is code that has to be debugged, code that has to be read and understood." - Jeff Atwood</p>
      </blockquote>

      <p>This philosophy guides much of modern development practices, emphasizing simplicity and maintainability over complexity.</p>

      <table>
        <thead>
          <tr>
            <th>Feature</th>
            <th>Description</th>
            <th>Example</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Component-Based Architecture</td>
            <td>Breaks down the UI into reusable components.</td>
            <td><code>&lt;MyComponent /&gt;</code></td>
          </tr>
          <tr>
            <td>Virtual DOM</td>
            <td>Improves performance by minimizing direct DOM manipulation.</td>
            <td><code>&lt;VirtualDOMComponent /&gt;</code></td>
          </tr>
        </tbody>
      </table>

      <hr>

      <h2>Key Technologies</h2>
      <p>Here are the essential technologies every web developer should be familiar with:</p>

      <ul>
        <li>HTML5 and semantic markup</li>
        <li>CSS3 with modern layout techniques
          <ul>
            <li>Flexbox for one-dimensional layouts</li>
            <ul>
              <li>Flexbox for one-dimensional layouts</li>
              <li>Flexbox for one-dimensional layouts</li>
              <li>Flexbox for one-dimensional layouts</li>
            </ul>
            <li>Grid for two-dimensional layouts</li>
            <li>Custom properties (CSS variables)</li>
          </ul>
        </li>
        <li>JavaScript (ES6+)</li>
        <li>TypeScript for type safety</li>
      </ul>

      <h3>Framework Comparison</h3>
      <p>Choosing the right framework depends on your project requirements:</p>

      <ol>
        <li>React - Component-based UI library</li>
        <li>Vue - Progressive framework</li>
        <li>Angular - Full-featured platform</li>
        <li>Svelte - Compile-time framework</li>
      </ol>

      <hr>

      <h2>Best Practices</h2>
      <p>Following established best practices ensures your code remains maintainable and scalable.</p>

      <blockquote>
        <p>Always write code as if the person who ends up maintaining it is a violent psychopath who knows where you live.</p>
      </blockquote>

      <h3>Code Organization</h3>
      <p>A well-organized codebase is crucial for long-term project success. Consider these principles:</p>

      <ul>
        <li>Separation of concerns</li>
        <li>DRY (Don't Repeat Yourself)</li>
        <li>KISS (Keep It Simple, Stupid)</li>
      </ul>

      <p>By following these guidelines, you'll create applications that are easier to maintain, test, and extend over time.</p>
    `,
  })

  if (!editor) return null

  return (
    <div className="relative bg-card border border-border rounded-xl py-6 pl-10 pr-6 min-h-[480px] shadow-sm">

      <DragHandle
        editor={editor}
        computePositionConfig={DRAG_HANDLE_POSITION}
        nested={NESTED_CONFIG}
        onNodeChange={({ pos }) => {
          if (pos >= 0) setHoveredPos(pos)
        }}
      >
        <BlockActionMenu editor={editor} pos={hoveredPos} />
      </DragHandle>

      <Toolbar editor={editor} />
      <EditorContent editor={editor}
        className="focus:outline-none min-h-[420px] text-foreground text-sm leading-relaxed [&_.tiptap]:outline-none [&_.tiptap]:min-h-[400px]"
      />

    </div>
  )
}

