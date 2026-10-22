# Tagged Note MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local-first, block-based personal knowledge management app featuring Notion-like document editing, Tana-like Supertags with typed properties and semantic relations, and fast SQLite-backed search.

**Architecture:** Local-first single-page application built with React, Vite, and Tailwind CSS; document editing driven by Tiptap (ProseMirror) using custom atomic Block and Tag nodes; persistence abstracted through a Repository pattern with an embedded SQLite database (FTS5 full-text search and relational indexes).

**Tech Stack:** React 19, TypeScript, Vite, Tailwind CSS, shadcn/ui, Lucide React, Tiptap v2, Zustand, SQLite (sql.js / sqlite-wasm), Vitest.

**Spec:** [plan.md](file:///d:/new/projects/tagged_note_take3/plan.md/plan.md) and ADRs in [docs/adr/](file:///d:/new/projects/tagged_note_take3/docs/adr/)

## Global Constraints

- **Language & Runtime:** TypeScript strictly typed (`strict: true`), Vite build target ES2022+.
- **Design & UI:** Tailwind CSS with dark mode class strategy (`class="dark"`), shadcn/ui-compatible components, no bulky third-party design suites.
- **Data Integrity:** Every Block has a permanent unique ID (`block_xxx`); Tag has a permanent unique UID (`tag_xxx`).
- **Database Engine:** SQLite with FTS5 enabled; all database operations go through Repository interfaces, never raw driver calls scattered in components.
- **Zero Cloud Dependence:** Complete offline operation with zero remote server requirements.

## Review Focus

1. **Tag Rename Propagation:** Renaming a tag's display name or UID updates all inline badges, block metadata, and property references without data loss or broken links.
2. **Block Splitting & Merging Integrity:** Splitting a block preserves the original ID on the first part and assigns a fresh ID to the second part; merging blocks via multi-select or backspace turns them into intra-block soft breaks (`Shift+Enter`) while merging tags.
3. **Property Range Search:** Querying numerical ranges (e.g., age `25-45`) correctly matches exact values (`30`), overlapping ranges (`20-30`), open intervals (`>25`), and excludes undefined/mismatched rows.
4. **Debounced Persistence Race Conditions:** Quick typing followed by immediate navigation or tab closing flushes the debounced write queue without losing uncommitted keystrokes.
5. **FTS5 Full-Text Search Tokenization:** Searching partial or multi-word queries returns matching blocks with millisecond response time without breaking on special punctuation (e.g. `#`, `[[`, `]]`).

---

### Task 1: Project Scaffolding & Tooling Setup

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `tsconfig.node.json`
- Create: `vite.config.ts`
- Create: `tailwind.config.js`
- Create: `postcss.config.js`
- Create: `index.html`
- Create: `src/index.css`
- Create: `src/main.tsx`
- Create: `src/App.tsx`
- Test: `vitest.config.ts`, `src/App.test.tsx`

**Interfaces:**
- Produces: Working React + Vite + Tailwind + Vitest development and test environment.

- [ ] **Step 1: Write failing test for app mount**
```tsx
import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import App from './App'

describe('App Root', () => {
  it('renders application shell', () => {
    render(<App />)
    expect(screen.getByTestId('app-shell')).toBeDefined()
  })
})
```

- [ ] **Step 2: Initialize project files and dependencies**
Run `npm init -y` or setup `package.json` with React, Vite, Tailwind CSS, Lucide React, Vitest, `@testing-library/react`.

- [ ] **Step 3: Implement minimal App component in `src/App.tsx`**
```tsx
export default function App() {
  return <div data-testid="app-shell" className="min-h-screen bg-background text-foreground">Tagged Note</div>
}
```

- [ ] **Step 4: Verify test and build pass**
Run: `npm test` and `npm run build`
Expected: PASS

- [ ] **Step 5: Commit**
```bash
git add package.json tsconfig.json vite.config.ts tailwind.config.js postcss.config.js src/
git commit -m "chore: scaffold react vite tailwind test setup"
```

---

### Task 2: Core Domain Types & Database Schema

**Files:**
- Create: `src/types/domain.ts`
- Create: `src/db/schema.sql`
- Test: `src/types/domain.test.ts`

**Interfaces:**
- Produces: TypeScript domain models:
  - `Document`: `{ id: string, title: string, created_at: number, updated_at: number }`
  - `Block`: `{ id: string, document_id: string, parent_block_id: string | null, type: string, content_json: string, content_text: string, sort_order: string, created_at: number, updated_at: number }`
  - `Tag`: `{ id: string, name: string, icon?: string, color?: string, created_at: number, updated_at: number }`
  - `TagProperty`: `{ id: string, tag_id: string, name: string, type: 'text' | 'number' | 'range' | 'select' | 'tag_ref', options_json?: string }`
  - `BlockTagValue`: `{ block_id: string, tag_id: string, property_id: string, val_json: string, val_num_min?: number, val_num_max?: number }`
  - `TagRelation`: `{ id: string, source_tag_id: string, relation_name: string, target_tag_id: string, inverse_name?: string, is_bidirectional: boolean }`

- [ ] **Step 1: Write type contract and schema validation test**
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Implement domain types in `src/types/domain.ts` and SQLite DDL in `src/db/schema.sql`**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**
```bash
git add src/types/domain.ts src/db/schema.sql src/types/domain.test.ts
git commit -m "feat: define core domain types and sqlite schema"
```

---

### Task 3: SQLite Storage Adapter & Repository Layer

**Files:**
- Create: `src/db/adapter.ts`
- Create: `src/db/sqlite-adapter.ts`
- Create: `src/db/repositories/document-repo.ts`
- Create: `src/db/repositories/block-repo.ts`
- Create: `src/db/repositories/tag-repo.ts`
- Create: `src/db/repositories/query-repo.ts`
- Test: `src/db/repositories/repositories.test.ts`

**Interfaces:**
- Consumes: `src/types/domain.ts`, `src/db/schema.sql`
- Produces:
  - `DocumentRepository`: `createDocument`, `getDocument`, `listDocuments`, `deleteDocument`
  - `BlockRepository`: `createBlock`, `updateBlock`, `deleteBlock`, `getBlocksByDocument`, `reorderBlock`
  - `TagRepository`: `createTag`, `updateTag`, `listTags`, `addTagProperty`, `setBlockTagProperties`, `createTagRelation`
  - `QueryRepository`: `searchFTS(query: string)`, `queryByTagAndProperties(tagId: string, filters: PropertyFilter[])`

- [ ] **Step 1: Write repository integration test for Block CRUD, Tag properties & Range queries**
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Implement SQLite adapter (using in-memory/sql.js) and repositories**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**
```bash
git add src/db/
git commit -m "feat: implement sqlite adapter and repository layer"
```

---

### Task 4: Zustand Stores & Application Layout Shell

**Files:**
- Create: `src/store/useAppStore.ts`
- Create: `src/components/ui/button.tsx`
- Create: `src/components/ui/dialog.tsx`
- Create: `src/components/ui/popover.tsx`
- Create: `src/components/layout/Sidebar.tsx`
- Create: `src/components/layout/Header.tsx`
- Modify: `src/App.tsx`
- Test: `src/components/layout/Sidebar.test.tsx`

**Interfaces:**
- Consumes: `src/db/repositories/document-repo.ts`
- Produces:
  - `useAppStore`: tracks `activeDocumentId`, `activeView` ('editor' | 'tags' | 'search'), `theme` ('dark' | 'light'), `selectedBlockIds`
  - Navigation between Document Editor, Tag Manager, and Search views.

- [ ] **Step 1: Write failing test for Sidebar navigation and dark mode toggle**
- [ ] **Step 2: Run test to verify failure**
- [ ] **Step 3: Implement Zustand store and layout components with Tailwind dark mode support**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**
```bash
git add src/store/ src/components/ src/App.tsx
git commit -m "feat: implement zustand store and responsive layout shell"
```

---

### Task 5: Tiptap Atomic Block Editor & Drag Reordering

**Files:**
- Create: `src/editor/TiptapEditor.tsx`
- Create: `src/editor/extensions/block-node.ts`
- Create: `src/editor/components/DragHandle.tsx`
- Create: `src/editor/hooks/useAutoSave.ts`
- Modify: `src/views/DocumentEditorView.tsx`
- Test: `src/editor/editor.test.tsx`

**Interfaces:**
- Consumes: `BlockRepository`, `useAppStore`
- Produces:
  - Tiptap editor instance rendering atomic Block containers (Paragraph, H1-H4, Checklist, Details).
  - Drag handle on hover to reorder blocks.
  - Enter splits block (new ID for tail); Backspace or multi-select merges blocks into intra-block soft breaks (`Shift+Enter`).
  - 300ms debounced persistence to SQLite.

- [ ] **Step 1: Write test verifying block split creates new ID and block merge preserves soft break**
- [ ] **Step 2: Run test to verify failure**
- [ ] **Step 3: Implement custom Tiptap BlockNode and useAutoSave hook**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**
```bash
git add src/editor/ src/views/DocumentEditorView.tsx
git commit -m "feat: implement tiptap atomic block editor with drag handle and soft merge"
```

---

### Task 6: Supertag Engine & Hover Property Popover

**Files:**
- Create: `src/editor/extensions/tag-node.ts`
- Create: `src/components/tags/TagBadge.tsx`
- Create: `src/components/tags/TagPropertyPopover.tsx`
- Create: `src/components/tags/TagAutocomplete.tsx`
- Test: `src/components/tags/TagBadge.test.tsx`

**Interfaces:**
- Consumes: `TagRepository`, `BlockRepository`
- Produces:
  - Typing `#` shows autocomplete dropdown with existing tags + create new tag option.
  - Selected tag renders as `TagBadge` inline or in block header.
  - Hovering `TagBadge` displays `TagPropertyPopover` allowing inline editing of properties (text, number, range, tag reference).

- [ ] **Step 1: Write test for tag badge rendering and property popover state update**
- [ ] **Step 2: Run test to verify failure**
- [ ] **Step 3: Implement TagNode extension, TagBadge, and TagPropertyPopover**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**
```bash
git add src/editor/extensions/tag-node.ts src/components/tags/
git commit -m "feat: implement supertag inline node and hover property popover"
```

---

### Task 7: Wikilinks & Backlinks Panel

**Files:**
- Create: `src/editor/extensions/wikilink-node.ts`
- Create: `src/components/links/WikilinkAutocomplete.tsx`
- Create: `src/components/links/BacklinksPanel.tsx`
- Modify: `src/views/DocumentEditorView.tsx`
- Test: `src/components/links/BacklinksPanel.test.tsx`

**Interfaces:**
- Consumes: `DocumentRepository`, `BlockRepository`
- Produces:
  - Typing `[[` prompts document autocomplete.
  - Clickable wikilink badges navigate between documents.
  - `BacklinksPanel` at the bottom of `DocumentEditorView` queries and renders blocks referencing the current document.

- [ ] **Step 1: Write test verifying backlinks discovery from referencing blocks**
- [ ] **Step 2: Run test to verify failure**
- [ ] **Step 3: Implement WikilinkNode extension and BacklinksPanel**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**
```bash
git add src/editor/extensions/wikilink-node.ts src/components/links/
git commit -m "feat: implement wikilinks and backlinks panel"
```

---

### Task 8: Tag Manager View & Query Search View

**Files:**
- Create: `src/views/TagManagerView.tsx`
- Create: `src/views/QuerySearchView.tsx`
- Create: `src/components/query/PropertyFilterBuilder.tsx`
- Modify: `src/App.tsx`
- Test: `src/views/TagManagerView.test.tsx`, `src/views/QuerySearchView.test.tsx`

**Interfaces:**
- Consumes: `TagRepository`, `QueryRepository`
- Produces:
  - `TagManagerView`: table/list of all tags with editable names/UIDs, default properties, and semantic relations (`source_tag -[relation]-> target_tag`).
  - `QuerySearchView`: FTS5 search bar + tag and property filter builder (e.g. `tag: #人物` AND `age: 25-45`).

- [ ] **Step 1: Write integration tests for tag management and query filtering**
- [ ] **Step 2: Run test to verify failure**
- [ ] **Step 3: Implement TagManagerView, QuerySearchView, and PropertyFilterBuilder**
- [ ] **Step 4: Run tests to verify all pass**
- [ ] **Step 5: Final verification and commit**
```bash
git add src/views/ src/components/query/
git commit -m "feat: implement tag manager view and query search view"
```
