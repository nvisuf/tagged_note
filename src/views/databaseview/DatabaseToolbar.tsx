import React from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  CornerLeftUp,
  Eye,
  HardDrive,
  LayoutGrid,
  List as ListIcon,
  PanelRight,
  Plus,
  Redo2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  Table2,
  Tag as TagIcon,
  Undo2,
  X,
} from 'lucide-react'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Select,
} from '@/components/ui'
import { TagAutocompleteModal } from '../../components/tags/TagAutocompleteModal'
import { UNDO_HISTORY_LIMIT } from '../../services/undo-manager'
import {
  DATABASE_ZOOM_MAX,
  DATABASE_ZOOM_MIN,
  type DatabaseCardDisplayOptions,
  type DatabaseEntityScope,
  type DatabaseSortField,
  type DatabaseViewMode,
} from '../../store/useAppStore'
import type { AssetKind, Tag } from '../../types/domain'
import {
  ASSET_KIND_OPTIONS,
  CARD_DISPLAY_LABELS,
  RATING_FILTER_OPTIONS,
  SORT_FIELD_OPTIONS,
} from './database-utils'

export interface ParentNavInfo {
  label: string
  currentName?: string
  onClick: () => void
}

export const DatabaseParentNavBar: React.FC<{ info: ParentNavInfo | null }> = ({ info }) => {
  if (!info) return null
  return (
    <div
      data-testid="database-parent-nav"
      className="px-3 py-1.5 border-b border-border/60 bg-muted/15 flex items-center gap-2 text-xs shrink-0"
    >
      <button
        type="button"
        data-testid="database-go-parent-btn"
        onClick={(e) => {
          e.stopPropagation()
          info.onClick()
        }}
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-border/70 bg-background/80 hover:bg-accent text-foreground font-medium transition-colors"
      >
        <CornerLeftUp className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
        <span className="truncate max-w-[16rem]">{info.label}</span>
      </button>
      {info.currentName && (
        <span className="text-[11px] text-muted-foreground truncate">
          当前：{info.currentName}
        </span>
      )}
    </div>
  )
}

interface DatabaseToolbarProps {
  entityScope: DatabaseEntityScope
  onChangeEntityScope: (scope: DatabaseEntityScope) => void
  scopeTitle: string
  scopeTitleTooltip: string
  scopeDisplayCount: number
  showIncludeSubfoldersToggle: boolean
  includeSubfolders: boolean
  onChangeIncludeSubfolders: (checked: boolean) => void
  searchText: string
  onChangeSearchText: (text: string) => void
  showFilterBar: boolean
  onToggleFilterBar: () => void
  activeFilterCount: number
  viewMode: DatabaseViewMode
  onChangeViewMode: (mode: DatabaseViewMode) => void
  zoomSize: number
  onZoomChange: (size: number) => void
  sortBy: DatabaseSortField
  sortOrder: 'asc' | 'desc'
  onSortChange: (field: DatabaseSortField, order?: 'asc' | 'desc') => void
  cardDisplayOptions: DatabaseCardDisplayOptions
  onToggleCardDisplayOption: (key: keyof DatabaseCardDisplayOptions) => void
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  isBusy: boolean
  onUndo: () => void
  onRedo: () => void
  onCreateDocument: () => void
  missingCount: number
  showMissingOnly: boolean
  onToggleShowMissingOnly: () => void
  onOpenMountDialog: () => void
  onScanAllRoots: () => void
  inspectorOpen: boolean
  onToggleInspector: () => void
  // Filter bar
  allTags: Tag[]
  filterTagIds: string[]
  setFilterTagIds: React.Dispatch<React.SetStateAction<string[]>>
  filterTagMode: 'and' | 'or' | 'exclude'
  setFilterTagMode: React.Dispatch<React.SetStateAction<'and' | 'or' | 'exclude'>>
  filterUntaggedOnly: boolean
  setFilterUntaggedOnly: React.Dispatch<React.SetStateAction<boolean>>
  tagFilterAnchor: { x: number; y: number } | null
  setTagFilterAnchor: React.Dispatch<React.SetStateAction<{ x: number; y: number } | null>>
  filterMinRating: number | 'unrated' | null
  setFilterMinRating: React.Dispatch<React.SetStateAction<number | 'unrated' | null>>
  filterKinds: AssetKind[]
  setFilterKinds: React.Dispatch<React.SetStateAction<AssetKind[]>>
  // Status strip
  errorMessage: string | null
  statusMessage: string | null
  onDismissBanner: () => void
  pickerMode?: boolean
}

export const DatabaseToolbar: React.FC<DatabaseToolbarProps> = ({
  entityScope,
  onChangeEntityScope,
  scopeTitle,
  scopeTitleTooltip,
  scopeDisplayCount,
  showIncludeSubfoldersToggle,
  includeSubfolders,
  onChangeIncludeSubfolders,
  searchText,
  onChangeSearchText,
  showFilterBar,
  onToggleFilterBar,
  activeFilterCount,
  viewMode,
  onChangeViewMode,
  zoomSize,
  onZoomChange,
  sortBy,
  sortOrder,
  onSortChange,
  cardDisplayOptions,
  onToggleCardDisplayOption,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  isBusy,
  onUndo,
  onRedo,
  onCreateDocument,
  missingCount,
  showMissingOnly,
  onToggleShowMissingOnly,
  onOpenMountDialog,
  onScanAllRoots,
  inspectorOpen,
  onToggleInspector,
  allTags,
  filterTagIds,
  setFilterTagIds,
  filterTagMode,
  setFilterTagMode,
  filterUntaggedOnly,
  setFilterUntaggedOnly,
  tagFilterAnchor,
  setTagFilterAnchor,
  filterMinRating,
  setFilterMinRating,
  filterKinds,
  setFilterKinds,
  errorMessage,
  statusMessage,
  onDismissBanner,
  pickerMode = false,
}) => {
  const tagById = new Map(allTags.map((t) => [t.id, t]))

  return (
    <>
      {/* Row 1: Compact Scrollable Eagle-style Main Toolbar */}
      <div
        data-testid="database-toolbar"
        onWheel={(e) => {
          if (e.deltaY !== 0 && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
            e.currentTarget.scrollLeft += e.deltaY
          }
        }}
        className="h-10 px-3 border-b border-border flex items-center gap-3 shrink-0 bg-card/40 overflow-x-auto overflow-y-hidden vscode-h-scroll whitespace-nowrap"
      >
        {/* Left: Scope switcher + Active Scope + Count */}
        <div className="flex items-center gap-2 shrink-0">
          {!pickerMode && (
            <div
              data-testid="database-scope-switcher"
              className="inline-flex items-center rounded-md border border-border bg-background/70 p-0.5 shrink-0"
            >
              {(
                [
                  { id: 'assets', label: '素材' },
                  { id: 'documents', label: '文档' },
                  { id: 'all', label: '全部' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`database-scope-${s.id}`}
                  onClick={() => onChangeEntityScope(s.id)}
                  className={`px-1.5 py-0.5 rounded-[3px] text-[11px] font-medium transition-colors ${
                    entityScope === s.id
                      ? 'bg-accent text-accent-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          <span
            className="text-xs font-semibold text-foreground truncate max-w-[9rem]"
            title={scopeTitleTooltip}
          >
            {scopeTitle}
          </span>
          <Badge variant="muted" size="sm" className="font-mono">
            {scopeDisplayCount}
          </Badge>
          {showIncludeSubfoldersToggle && (
            <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground cursor-pointer select-none shrink-0">
              <input
                type="checkbox"
                checked={includeSubfolders}
                onChange={(e) => onChangeIncludeSubfolders(e.target.checked)}
                className="rounded border-border h-3 w-3"
              />
              含子目录
            </label>
          )}
        </div>

        {/* Center: Search (with embedded filter button) + View Mode + Zoom + Sort + Display */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          <div className="relative w-[13rem] shrink-0">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={searchText}
              onChange={(e) => onChangeSearchText(e.target.value)}
              placeholder="搜名字、备注、标签..."
              data-testid="database-search-input"
              className={`h-7 pl-7 text-xs ${searchText ? 'pr-12' : 'pr-7'}`}
            />
            <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
              {searchText && (
                <button
                  type="button"
                  onClick={() => onChangeSearchText('')}
                  title="清空搜索"
                  className="p-0.5 rounded text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                onClick={onToggleFilterBar}
                title="条件筛选"
                data-testid="database-filter-toggle-btn"
                className={`relative p-1 rounded transition-colors ${
                  showFilterBar || activeFilterCount > 0
                    ? 'bg-accent text-primary'
                    : 'text-muted-foreground hover:text-foreground hover:bg-accent/60'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {activeFilterCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[12px] h-3 px-0.5 rounded-full bg-primary text-primary-foreground text-[9px] leading-3 text-center">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* View Mode Switcher */}
          <div className="flex items-center rounded-md border border-border bg-background/70 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onChangeViewMode('masonry')}
              title="瀑布流"
              data-testid="view-mode-masonry"
              className={`p-1 rounded transition-colors ${
                viewMode === 'masonry'
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode('grid')}
              title="自适应网格"
              data-testid="view-mode-grid"
              className={`p-1 rounded transition-colors ${
                viewMode === 'grid'
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode('list')}
              title="列表"
              data-testid="view-mode-list"
              className={`p-1 rounded transition-colors ${
                viewMode === 'list'
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <ListIcon className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode('table')}
              title="多列清单表格 (Notion 风格)"
              data-testid="view-mode-table"
              className={`p-1 rounded transition-colors ${
                viewMode === 'table'
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Zoom Slider (synced with Ctrl + Wheel) */}
          <div className="flex items-center gap-1.5 px-1.5 shrink-0" title="缩放大小（支持 Ctrl + 滚轮）">
            <input
              type="range"
              min={DATABASE_ZOOM_MIN}
              max={DATABASE_ZOOM_MAX}
              value={zoomSize}
              onChange={(e) => onZoomChange(Number(e.target.value))}
              data-testid="database-zoom-slider"
              className="w-20 h-1 accent-primary cursor-pointer"
            />
          </div>

          {/* Sort */}
          <div className="flex items-center gap-0.5 shrink-0">
            <Select
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as DatabaseSortField)}
              className="h-7 text-[11px] w-24 px-1.5"
              data-testid="database-sort-select"
            >
              {SORT_FIELD_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onSortChange(sortBy, sortOrder === 'asc' ? 'desc' : 'asc')}
              title={sortOrder === 'asc' ? '升序' : '降序'}
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
            >
              {sortOrder === 'asc' ? (
                <ArrowUp className="w-3.5 h-3.5" />
              ) : (
                <ArrowDown className="w-3.5 h-3.5" />
              )}
            </Button>
          </div>

          {/* Card Display Options */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                title="卡片显示字段"
                data-testid="database-display-options-btn"
                className="h-7 w-7 text-muted-foreground hover:text-foreground shrink-0"
              >
                <Eye className="w-3.5 h-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuLabel className="text-[11px]">卡片显示内容</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {CARD_DISPLAY_LABELS.map(({ key, label }) => (
                <DropdownMenuCheckboxItem
                  key={key}
                  checked={cardDisplayOptions[key]}
                  onCheckedChange={() => onToggleCardDisplayOption(key)}
                  className="text-xs"
                >
                  {label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Right: Undo/Redo, Missing, Mount Roots, Scan, Inspector Toggle */}
        {!pickerMode && (
          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant="ghost"
              size="icon"
              disabled={!canUndo || isBusy}
              onClick={onUndo}
              data-testid="database-undo-btn"
              title={
                undoLabel
                  ? `撤销：${undoLabel} (Ctrl+Z)`
                  : `撤销 (Ctrl+Z，最多记录 ${UNDO_HISTORY_LIMIT} 步)`
              }
              className="h-7 w-7 text-muted-foreground hover:text-foreground disabled:opacity-30"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={!canRedo || isBusy}
              onClick={onRedo}
              data-testid="database-redo-btn"
              title={redoLabel ? `重做：${redoLabel} (Ctrl+Y)` : '重做 (Ctrl+Y)'}
              className="h-7 w-7 text-muted-foreground hover:text-foreground disabled:opacity-30"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </Button>

            {entityScope === 'documents' && (
              <Button
                variant="ghost"
                size="sm"
                disabled={isBusy}
                onClick={onCreateDocument}
                data-testid="database-create-doc-btn"
                title="在当前位置新建文档"
                className="h-7 px-2 text-xs gap-1 text-blue-500 hover:text-blue-400"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">新建文档</span>
              </Button>
            )}

            {missingCount > 0 && (
              <Button
                variant={showMissingOnly ? 'destructive' : 'ghost'}
                size="sm"
                onClick={onToggleShowMissingOnly}
                title="查看失联文件"
                className="h-7 px-2 text-xs gap-1"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{missingCount}</span>
              </Button>
            )}

            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenMountDialog}
              title="挂载本地文件夹"
              data-testid="database-mount-btn"
              className="h-7 px-2 text-xs gap-1"
            >
              <HardDrive className="w-3.5 h-3.5 text-cyan-500" />
              <span className="hidden xl:inline">挂载目录</span>
            </Button>

            <Button
              variant="ghost"
              size="icon"
              disabled={isBusy}
              onClick={onScanAllRoots}
              title="全量同步扫描"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            </Button>

            <Button
              variant={inspectorOpen ? 'secondary' : 'ghost'}
              size="icon"
              onClick={onToggleInspector}
              title={inspectorOpen ? '关闭右侧栏' : '打开右侧栏'}
              data-testid="database-inspector-toggle-btn"
              className="h-7 w-7"
            >
              <PanelRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        )}
      </div>

      {/* Row 2: Collapsible Eagle-style Filter Bar */}
      {(showFilterBar || activeFilterCount > 0) && (
        <div
          data-testid="database-filter-bar"
          className="h-9 px-3 border-b border-border bg-muted/20 flex items-center gap-2 overflow-x-auto shrink-0 text-xs"
        >
          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant={!filterUntaggedOnly && filterTagIds.length > 0 ? 'secondary' : 'ghost'}
              size="sm"
              data-testid="filter-tag-trigger-btn"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                setTagFilterAnchor(
                  tagFilterAnchor ? null : { x: rect.left, y: rect.bottom + 6 }
                )
              }}
              className="h-6 px-2 text-[11px] gap-1 shrink-0"
            >
              <TagIcon className="w-3 h-3" />
              标签
              {!filterUntaggedOnly && filterTagIds.length > 0 && (
                <span>({filterTagIds.length})</span>
              )}
            </Button>

            <div
              className="inline-flex items-center rounded border border-border bg-background/70 p-0.5 shrink-0"
              title="多标签匹配模式"
            >
              {(
                [
                  { id: 'and', label: 'AND', title: '同时包含全部已选标签' },
                  { id: 'or', label: 'OR', title: '包含任一已选标签' },
                  { id: 'exclude', label: '排除', title: '排除包含任意已选标签的文件' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  title={m.title}
                  data-testid={`filter-tag-mode-${m.id}`}
                  onClick={() => {
                    setFilterUntaggedOnly(false)
                    setFilterTagMode(m.id)
                  }}
                  className={`px-1.5 py-0.5 rounded-[3px] text-[10px] font-medium transition-colors ${
                    !filterUntaggedOnly && filterTagMode === m.id
                      ? m.id === 'exclude'
                        ? 'bg-destructive/15 text-destructive'
                        : 'bg-accent text-accent-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <Button
              variant={filterUntaggedOnly ? 'secondary' : 'ghost'}
              size="sm"
              data-testid="filter-untagged-btn"
              onClick={() => {
                setFilterUntaggedOnly((prev) => {
                  const next = !prev
                  if (next) {
                    setFilterTagIds([])
                    setTagFilterAnchor(null)
                  }
                  return next
                })
              }}
              className="h-6 px-2 text-[11px] shrink-0"
              title="仅显示没有任何标签（含文件夹继承）的文件"
            >
              无标签
            </Button>
          </div>

          {tagFilterAnchor && (
            <TagAutocompleteModal
              existingTags={allTags}
              presets={[]}
              currentTagIds={filterTagIds}
              anchorPosition={tagFilterAnchor}
              allowCreate={false}
              keepOpenOnSelect
              title="按标签筛选（支持键盘 ↑↓ 选择）"
              placeholder="搜索要筛选的标签..."
              onSelectTag={(tag) => {
                setFilterUntaggedOnly(false)
                setFilterTagIds((prev) =>
                  prev.includes(tag.id)
                    ? prev.filter((id) => id !== tag.id)
                    : [...prev, tag.id]
                )
              }}
              onClose={() => setTagFilterAnchor(null)}
            />
          )}

          {!filterUntaggedOnly &&
            filterTagIds.map((id) => {
              const t = tagById.get(id)
              const isExclude = filterTagMode === 'exclude'
              return (
                <Badge
                  key={id}
                  variant={isExclude ? 'destructive' : 'secondary'}
                  size="sm"
                  className="gap-1 px-1.5 py-0 text-[11px] shrink-0"
                >
                  <span>
                    {isExclude ? '排除 ' : ''}
                    {t?.name || id}
                  </span>
                  <button
                    type="button"
                    onClick={() => setFilterTagIds((prev) => prev.filter((x) => x !== id))}
                    className="hover:text-destructive"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </Badge>
              )
            })}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant={filterMinRating !== null ? 'secondary' : 'ghost'}
                size="sm"
                className="h-6 px-2 text-[11px] gap-1 shrink-0"
              >
                <Star className="w-3 h-3 text-amber-400" />
                {filterMinRating === 'unrated'
                  ? '未评分'
                  : typeof filterMinRating === 'number'
                  ? `≥ ${filterMinRating} 分`
                  : '评分'}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-40">
              {RATING_FILTER_OPTIONS.map((opt) => (
                <DropdownMenuCheckboxItem
                  key={String(opt.value)}
                  checked={filterMinRating === opt.value}
                  onCheckedChange={() => setFilterMinRating(opt.value)}
                  className="text-xs"
                >
                  {opt.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {!pickerMode && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant={filterKinds.length > 0 ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-6 px-2 text-[11px] gap-1 shrink-0"
                >
                  <ArrowUpDown className="w-3 h-3" />
                  格式
                  {filterKinds.length > 0 && <span>({filterKinds.length})</span>}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-36">
                {ASSET_KIND_OPTIONS.map((opt) => {
                  const checked = filterKinds.includes(opt.value)
                  return (
                    <DropdownMenuCheckboxItem
                      key={opt.value}
                      checked={checked}
                      onCheckedChange={() =>
                        setFilterKinds((prev) =>
                          checked ? prev.filter((k) => k !== opt.value) : [...prev, opt.value]
                        )
                      }
                      className="text-xs"
                    >
                      {opt.label}
                    </DropdownMenuCheckboxItem>
                  )
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {activeFilterCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setFilterTagIds([])
                setFilterTagMode('and')
                setFilterUntaggedOnly(false)
                setFilterMinRating(null)
                setFilterKinds([])
              }}
              className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground gap-1 ml-auto shrink-0"
            >
              <X className="w-3 h-3" />
              清除筛选
            </Button>
          )}
        </div>
      )}

      {/* Compact status/error strip */}
      {(errorMessage || statusMessage) && (
        <div
          className={`px-3 py-1 text-[11px] border-b border-border flex items-center justify-between shrink-0 ${
            errorMessage
              ? 'bg-destructive/10 text-destructive'
              : 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400'
          }`}
        >
          <span className="truncate">{errorMessage || statusMessage}</span>
          <button
            type="button"
            onClick={onDismissBanner}
            className="ml-2 opacity-70 hover:opacity-100"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </>
  )
}
