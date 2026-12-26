import React from 'react'
import type { Editor } from '@tiptap/core'
import {
  Box,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  GitBranch,
  Hash,
  History,
  SlidersHorizontal,
  Split,
  Tag as TagIcon,
  X,
} from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { EntityTagBar } from '../../components/tags/EntityTagBar'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import { Toolbar } from '../../editor/components/EditorToolBar'
import {
  clearMultiSelect,
  getMultiSelectSummary,
  type MultiSelectState,
} from '../../editor/extensions/MultiSelect'
import type { EffectiveTagInstance } from '../../services/tag-inheritance'
import type { EffectiveTagProperty } from '../../services/tag-schema-cache'
import type { DocumentDisplayOptions } from '../../store/useAppStore'
import type { DocumentSortMode, Tag, TagPreset } from '../../types/domain'

type ToggleOptionKey =
  | 'showBoxBorders'
  | 'showTags'
  | 'showInheritedTags'
  | 'showTimestamps'
  | 'showUid'
  | 'showDateDividers'

const DISPLAY_TOGGLE_ITEMS: Array<{
  key: ToggleOptionKey
  label: string
  title: string
  icon: React.ComponentType<{ className?: string }>
}> = [
    { key: 'showBoxBorders', label: '边框', title: '切换正文中显示盒子边框', icon: Box },
    { key: 'showTags', label: '标签', title: '切换正文中显示标签', icon: TagIcon },
    { key: 'showInheritedTags', label: '继承标签', title: '切换显示从父盒继承的标签', icon: GitBranch },
    { key: 'showTimestamps', label: '时间戳', title: '切换正文中显示时间戳', icon: CalendarClock },
    { key: 'showUid', label: 'UID', title: '切换正文中显示块 UID', icon: Hash },
    { key: 'showDateDividers', label: '日期线', title: '切换正文中显示日期折叠线', icon: CalendarDays },
  ]

interface EditorHeaderBarProps {
  editor: Editor
  documentId: string
  documentTitle: string
  localTitle: string
  setLocalTitle: React.Dispatch<React.SetStateAction<string>>
  isComposingTitleRef: React.MutableRefObject<boolean>
  onTitleChange?: (newTitle: string) => void
  displayOptions: DocumentDisplayOptions
  onToggleDisplayOption: (key: keyof DocumentDisplayOptions) => void
  onOpenInsertDateDialog: () => void
  hasSnapshots: boolean
  historyDrawerOpen: boolean
  onToggleHistoryDrawer: () => void
  imageLinkHint: string | null
  saveStatus: 'saved' | 'saving' | 'idle'
  tagRepo?: MaybeAsyncRepo<TagRepository>
  allTags: Tag[]
  presets: TagPreset[]
  tagPropsMap: Record<string, EffectiveTagProperty[]>
  folderInheritedTags: EffectiveTagInstance[]
  onTagsChanged: () => void
  onTagClick?: (tagId: string) => void
  multiSelectState?: MultiSelectState
  sortMode?: DocumentSortMode
  onChangeSortMode?: (mode: DocumentSortMode) => void
}

export const EditorHeaderBar: React.FC<EditorHeaderBarProps> = ({
  editor,
  documentId,
  documentTitle,
  localTitle,
  setLocalTitle,
  isComposingTitleRef,
  onTitleChange,
  displayOptions,
  onToggleDisplayOption,
  onOpenInsertDateDialog,
  hasSnapshots,
  historyDrawerOpen,
  onToggleHistoryDrawer,
  imageLinkHint,
  saveStatus,
  tagRepo,
  allTags,
  presets,
  tagPropsMap,
  folderInheritedTags,
  onTagsChanged,
  onTagClick,
  multiSelectState,
  sortMode = 'manual',
  onChangeSortMode,
}) => {
  const { showTags, showInheritedTags } = displayOptions
  const activeDisplayCount = DISPLAY_TOGGLE_ITEMS.filter(({ key }) =>
    Boolean(displayOptions[key] ?? false)
  ).length

  return (
    <>
      {/* Unified Sticky Toolbar (含格式按钮、拆盒、显示开关与保存状态) */}
      <div className="sticky top-2 z-30 rounded-lg bg-card/95 backdrop-blur py-1 px-1">
        <Toolbar
          editor={editor}
          multiSelectState={multiSelectState}
          className="flex flex-wrap items-center gap-1 p-1.5 bg-card border border-border rounded-lg shadow-sm"
          extraActions={
            <>
              <div className="w-px h-4 bg-border mx-1" />
              <button
                type="button"
                onClick={() => editor.chain().focus().insertSiblingBox().run()}
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs font-medium text-foreground transition-colors"
                title="在光标处拆出新的独立 Block (Ctrl+Enter)"
              >
                <Split className="w-3.5 h-3.5 text-violet-400" />
                <span>拆盒 / 新建</span>
              </button>

              <button
                type="button"
                onClick={onOpenInsertDateDialog}
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs font-medium text-foreground transition-colors"
                title="输入日期并在对应时间位置插入日期线与新盒子"
              >
                <CalendarPlus className="w-3.5 h-3.5 text-violet-400" />
                <span>+ 日期线</span>
              </button>

              <div className="ml-auto flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                {multiSelectState && multiSelectState.selectedPositions.length > 0 && (() => {
                  const summary = getMultiSelectSummary(editor.state.doc, multiSelectState)
                  if (summary.count === 0) return null
                  return (
                    <span
                      data-testid="toolbar-multi-select-pill"
                      title="点击任意选中项的左侧手柄打开批量菜单，Esc 取消多选"
                      className="inline-flex items-center gap-1 px-2 py-0.5 mr-1 rounded-full bg-blue-500/15 text-blue-500 text-[11px] font-medium whitespace-nowrap"
                    >
                      <span>已选 {summary.count} 项</span>
                      {summary.excludedCount > 0 && (
                        <span className="opacity-80">· 排除 {summary.excludedCount}</span>
                      )}
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => clearMultiSelect(editor)}
                        className="p-0.5 rounded-full hover:bg-blue-500/20 transition-colors"
                        aria-label="清除多选"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </span>
                  )
                })()}
                {onChangeSortMode && (
                  <select
                    data-testid="doc-sort-mode-select"
                    aria-label="盒子排序方式"
                    title="切换当前文档顶级盒子的排序方式"
                    value={sortMode}
                    onChange={(e) => onChangeSortMode(e.target.value as DocumentSortMode)}
                    className="h-6 px-1.5 rounded border border-border bg-background text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-ring mr-1"
                  >
                    <option value="manual">默认排序</option>
                    <option value="date_asc">日期正序 ↑</option>
                    <option value="date_desc">日期倒序 ↓</option>
                  </select>
                )}

                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      data-testid="toggle-display-options-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                        activeDisplayCount > 0
                          ? 'bg-violet-500/20 text-violet-400 font-medium'
                          : 'hover:bg-accent'
                      }`}
                      title="切换正文显示项（可多选）"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>显示</span>
                      {activeDisplayCount > 0 && (
                        <span
                          data-testid="display-options-active-count"
                          className="inline-flex items-center justify-center min-w-[14px] h-3.5 px-1 rounded-full bg-violet-500/25 text-[10px] leading-none font-semibold"
                        >
                          {activeDisplayCount}
                        </span>
                      )}
                      <ChevronDown className="w-3 h-3 opacity-70" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="end"
                    onOpenAutoFocus={(e) => e.preventDefault()}
                    data-testid="display-options-popover"
                    className="w-44 p-1"
                  >
                    <div role="menu" aria-label="正文显示项" className="flex flex-col gap-0.5">
                      {DISPLAY_TOGGLE_ITEMS.map(({ key, label, title, icon: Icon }) => {
                        const active = Boolean(displayOptions[key] ?? false)
                        return (
                          <button
                            key={key}
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={active}
                            title={title}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => onToggleDisplayOption(key)}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs transition-colors text-left ${
                              active
                                ? 'bg-violet-500/20 text-violet-400 font-medium'
                                : 'text-foreground hover:bg-accent'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="flex-1">{label}</span>
                            <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                              {active && <Check className="w-3.5 h-3.5 text-violet-400" />}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </PopoverContent>
                </Popover>

                {hasSnapshots && (
                  <button
                    type="button"
                    onClick={onToggleHistoryDrawer}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${historyDrawerOpen
                        ? 'bg-violet-500/20 text-violet-400 font-medium'
                        : 'hover:bg-accent'
                      }`}
                    title="打开文档历史快照与对比恢复"
                    data-testid="toggle-history-drawer-btn"
                  >
                    <History className="w-3 h-3" />
                    <span>历史</span>
                  </button>
                )}

                {imageLinkHint && (
                  <span
                    data-testid="editor-image-link-hint"
                    className="text-[11px] text-cyan-400 px-1.5"
                  >
                    {imageLinkHint}
                  </span>
                )}

                {saveStatus === 'saving' && (
                  <span className="flex items-center gap-1 pl-1 text-amber-500 font-mono">
                    <Clock className="w-3.5 h-3.5 animate-spin" />
                  </span>
                )}
                {saveStatus === 'saved' && (
                  <span className="flex items-center gap-1 pl-1 text-emerald-500 font-mono">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
            </>
          }
        />
      </div>

      {/* Document Title at Top of Editor Body (Notion/Typora-style) */}
      {onTitleChange && (
        <div className="px-1 pt-1">
          <input
            type="text"
            data-testid="editor-document-title-input"
            value={localTitle}
            onCompositionStart={() => {
              isComposingTitleRef.current = true
            }}
            onCompositionEnd={(e) => {
              isComposingTitleRef.current = false
              const nextTitle = e.currentTarget.value
              setLocalTitle(nextTitle)
              onTitleChange(nextTitle)
            }}
            onChange={(e) => {
              const nextTitle = e.target.value
              setLocalTitle(nextTitle)
              if (!isComposingTitleRef.current && !(e.nativeEvent as InputEvent).isComposing) {
                onTitleChange(nextTitle)
              }
            }}
            placeholder="无标题文档"
            className="w-full bg-transparent text-2xl font-bold tracking-tight text-foreground placeholder:text-muted-foreground/50 focus:outline-none"
          />
        </div>
      )}

      {/* Document-Level Tag Bar (when showTags is enabled) */}
      {tagRepo && showTags && (
        <div
          data-testid="document-tag-bar-container"
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-card/70 border border-border/70 text-xs"
        >
          <span className="text-[11px] font-medium text-muted-foreground shrink-0">文档标签:</span>
          <EntityTagBar
            entityType="document"
            entityId={documentId}
            entityLabel={documentTitle}
            tagRepo={tagRepo}
            allTags={allTags}
            presets={presets}
            tagPropertiesMap={tagPropsMap}
            parentEffectiveTags={folderInheritedTags}
            showInherited={showInheritedTags}
            onChanged={onTagsChanged}
            onNavigateToTag={onTagClick}
            compact
          />
        </div>
      )}
    </>
  )
}
