import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  flexRender,
  tableFeatures,
  useTable,
  type ColumnDef,
} from '@tanstack/react-table'
import {
  ArrowDown,
  ArrowUp,
  Columns3,
  FileText,
  Star,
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
} from '@/components/ui'
import type { DatabaseSortField } from '../../store/useAppStore'
import type {
  Asset,
  Document,
  EntityTagValue,
  Property,
  Tag,
} from '../../types/domain'
import { BROWSER_IMAGE_EXTS, getAssetPreviewUrl } from '../../services/asset-media-url'
import { formatBytes, getAssetKindIcon } from './database-utils'

export const TABLE_ROW_HEIGHT = 38
export const TABLE_OVERSCAN_ROWS = 12

export type DatabaseTableRowItem =
  | {
      rowKey: string
      entityType: 'asset'
      entityId: string
      asset: Asset
      name: string
      folderName: string
      extLabel: string
      sizeBytes: number
      dimensionsText: string
      rating: number
      annotation: string
      updatedAt: number
      createdAt: number
    }
  | {
      rowKey: string
      entityType: 'document'
      entityId: string
      document: Document
      name: string
      folderName: string
      extLabel: string
      sizeBytes: number
      dimensionsText: string
      rating: number
      annotation: string
      updatedAt: number
      createdAt: number
    }

interface DatabaseTableViewProps {
  rows: DatabaseTableRowItem[]
  entityTagsMap: Record<string, Tag[]>
  entityValuesMap: Record<string, EntityTagValue[]>
  allTags: Tag[]
  allProperties: Property[]
  visibleColumns: Record<string, boolean>
  onToggleColumn: (columnId: string, defaultVisible?: boolean) => void
  sortBy: DatabaseSortField
  sortOrder: 'asc' | 'desc'
  onSortChange: (field: DatabaseSortField) => void
  selectedRowKeys: Set<string>
  onRowClick: (e: React.MouseEvent, row: DatabaseTableRowItem) => void
  onRowDoubleClick: (row: DatabaseTableRowItem) => void
  onRowContextMenu: (e: React.MouseEvent, row: DatabaseTableRowItem) => void
  onUpdateAssetMeta?: (
    assetId: string,
    updates: { rating?: number; annotation?: string }
  ) => Promise<void>
  onVisibleRowsChange?: (visibleRows: DatabaseTableRowItem[]) => void
  showEntityTypeColumnByDefault?: boolean
}

/**
 * Formats an entity's tag property values into a human-readable string for table cells.
 */
export function formatEntityPropertyValue(
  values: EntityTagValue[],
  property: Property,
  tagById: Map<string, Tag>
): string {
  const matches = values.filter((v) => v.property_id === property.id)
  if (matches.length === 0) return ''

  const resolveTagName = (idOrName: string): string => tagById.get(idOrName)?.name || idOrName

  const formatted: string[] = []
  for (const val of matches) {
    let raw: unknown
    try {
      raw = JSON.parse(val.val_json)
    } catch {
      raw = val.val_json
    }
    const unwrapped =
      raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in raw
        ? (raw as { value: unknown }).value
        : raw

    if (unwrapped === null || unwrapped === undefined || unwrapped === '') {
      if (val.val_num_min !== undefined || val.val_num_max !== undefined) {
        formatted.push(`${val.val_num_min ?? ''} ~ ${val.val_num_max ?? ''}`.trim())
      }
      continue
    }

    if (property.type === 'range') {
      if (unwrapped && typeof unwrapped === 'object' && !Array.isArray(unwrapped)) {
        const obj = unwrapped as { min?: unknown; max?: unknown }
        if (obj.min !== undefined || obj.max !== undefined) {
          formatted.push(`${obj.min ?? ''} ~ ${obj.max ?? ''}`.trim())
          continue
        }
      }
      if (Array.isArray(unwrapped) && unwrapped.length >= 2) {
        formatted.push(`${unwrapped[0] ?? ''} ~ ${unwrapped[1] ?? ''}`.trim())
        continue
      }
      if (val.val_num_min !== undefined || val.val_num_max !== undefined) {
        formatted.push(`${val.val_num_min ?? ''} ~ ${val.val_num_max ?? ''}`.trim())
        continue
      }
    }

    if (property.type === 'tag_ref') {
      if (Array.isArray(unwrapped)) {
        const names = unwrapped.map((x) => resolveTagName(String(x))).filter(Boolean)
        if (names.length > 0) formatted.push(names.join(', '))
      } else {
        formatted.push(resolveTagName(String(unwrapped)))
      }
      continue
    }

    if (Array.isArray(unwrapped)) {
      const joined = unwrapped.map((x) => String(x)).filter(Boolean).join(', ')
      if (joined) formatted.push(joined)
      continue
    }

    if (typeof unwrapped === 'object') {
      const obj = unwrapped as Record<string, unknown>
      if (typeof obj.label === 'string') {
        formatted.push(obj.label)
      } else if (typeof obj.name === 'string') {
        formatted.push(obj.name)
      } else {
        formatted.push(JSON.stringify(unwrapped))
      }
      continue
    }

    formatted.push(String(unwrapped))
  }

  return formatted.filter(Boolean).join(', ')
}

const InlineAnnotationCell: React.FC<{
  asset: Asset
  onCommit?: (assetId: string, updates: { annotation?: string }) => Promise<void>
}> = ({ asset, onCommit }) => {
  const [draft, setDraft] = useState(asset.annotation || '')

  useEffect(() => {
    setDraft(asset.annotation || '')
  }, [asset.id, asset.annotation])

  const commit = () => {
    if (!onCommit) return
    if (draft !== (asset.annotation || '')) {
      void onCommit(asset.id, { annotation: draft })
    }
  }

  return (
    <input
      type="text"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          setDraft(asset.annotation || '')
          e.currentTarget.blur()
        }
      }}
      placeholder="添加备注..."
      aria-label={`${asset.original_name} 备注`}
      className="w-full h-6 px-1.5 rounded bg-transparent hover:bg-muted/50 focus:bg-background border border-transparent focus:border-border text-[11px] text-foreground placeholder:text-muted-foreground/40 focus:outline-none truncate"
    />
  )
}

const TABLE_FEATURES = tableFeatures({})

export const DatabaseTableView: React.FC<DatabaseTableViewProps> = ({
  rows,
  entityTagsMap,
  entityValuesMap,
  allTags,
  allProperties,
  visibleColumns,
  onToggleColumn,
  sortBy,
  sortOrder,
  onSortChange,
  selectedRowKeys,
  onRowClick,
  onRowDoubleClick,
  onRowContextMenu,
  onUpdateAssetMeta,
  onVisibleRowsChange,
  showEntityTypeColumnByDefault = false,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollRafRef = useRef<number | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(760)
  const lastReportedKeyRef = useRef('')

  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight)
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(scrollRafRef.current)
      }
    }
  }, [])

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop
    if (typeof requestAnimationFrame !== 'function') {
      setScrollTop(nextTop)
      return
    }
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current)
    }
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null
      setScrollTop(nextTop)
    })
  }, [])

  const tagById = useMemo(() => new Map(allTags.map((t) => [t.id, t])), [allTags])

  const builtinToggleDefs = useMemo(
    () => [
      { id: 'entityType', label: '类型', defaultVisible: showEntityTypeColumnByDefault },
      { id: 'folder', label: '位置', defaultVisible: true },
      { id: 'tags', label: '标签', defaultVisible: true },
      { id: 'rating', label: '评分', defaultVisible: true },
      { id: 'dimensions', label: '尺寸 / 大小', defaultVisible: true },
      { id: 'annotation', label: '备注', defaultVisible: true },
      { id: 'updated_at', label: '修改时间', defaultVisible: true },
    ],
    [showEntityTypeColumnByDefault]
  )

  const isColVisible = useCallback(
    (colId: string, defaultVisible: boolean) => {
      const explicit = visibleColumns[colId]
      return explicit === undefined ? defaultVisible : explicit
    },
    [visibleColumns]
  )

  const renderSortHeader = (label: string, field: DatabaseSortField) => {
    const active = sortBy === field
    return (
      <button
        type="button"
        onClick={() => onSortChange(field)}
        data-testid={`table-sort-${field}`}
        className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors"
      >
        <span>{label}</span>
        {active &&
          (sortOrder === 'asc' ? (
            <ArrowUp className="w-3 h-3 text-primary" />
          ) : (
            <ArrowDown className="w-3 h-3 text-primary" />
          ))}
      </button>
    )
  }

  const columns = useMemo<ColumnDef<typeof TABLE_FEATURES, DatabaseTableRowItem>[]>(() => {
    const cols: ColumnDef<typeof TABLE_FEATURES, DatabaseTableRowItem>[] = [
      {
        id: 'name',
        header: () => renderSortHeader('名称', 'original_name'),
        cell: ({ row }) => {
          const item = row.original
          if (item.entityType === 'document') {
            return (
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded bg-blue-500/10 flex items-center justify-center shrink-0">
                  <FileText className="w-3.5 h-3.5 text-blue-500" />
                </div>
                <span className="truncate font-medium text-foreground" title={item.name}>
                  {item.name}
                </span>
              </div>
            )
          }
          const isImg =
            !item.asset.missing_at && BROWSER_IMAGE_EXTS.has(item.asset.ext.toLowerCase())
          const preview = isImg ? getAssetPreviewUrl(item.asset, 48) : null
          return (
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded bg-muted/50 flex items-center justify-center overflow-hidden shrink-0">
                {preview ? (
                  <img
                    src={preview.url}
                    alt={item.name}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  getAssetKindIcon(item.asset.asset_kind, 'w-3.5 h-3.5')
                )}
              </div>
              <span className="truncate font-medium text-foreground" title={item.name}>
                {item.name}
              </span>
            </div>
          )
        },
      },
    ]

    if (isColVisible('entityType', showEntityTypeColumnByDefault)) {
      cols.push({
        id: 'entityType',
        header: () => <span className="text-[11px] font-medium text-muted-foreground">类型</span>,
        cell: ({ row }) => {
          const item = row.original
          return (
            <Badge
              variant={item.entityType === 'document' ? 'secondary' : 'muted'}
              size="sm"
              className="text-[10px] px-1.5 py-0"
            >
              {item.entityType === 'document' ? '文档' : '素材'}
            </Badge>
          )
        },
      })
    }

    if (isColVisible('folder', true)) {
      cols.push({
        id: 'folder',
        header: () => <span className="text-[11px] font-medium text-muted-foreground">位置</span>,
        cell: ({ row }) => (
          <span
            className="text-[11px] text-muted-foreground truncate block max-w-[10rem]"
            title={row.original.folderName}
          >
            {row.original.folderName}
          </span>
        ),
      })
    }

    if (isColVisible('tags', true)) {
      cols.push({
        id: 'tags',
        header: () => <span className="text-[11px] font-medium text-muted-foreground">标签</span>,
        cell: ({ row }) => {
          const tags = entityTagsMap[row.original.rowKey] || []
          if (tags.length === 0) {
            return <span className="text-[11px] text-muted-foreground/40">—</span>
          }
          return (
            <div className="flex items-center gap-1 overflow-hidden">
              {tags.slice(0, 3).map((t) => (
                <Badge key={t.id} variant="muted" size="sm" className="text-[10px] px-1.5 py-0 shrink-0">
                  {t.name}
                </Badge>
              ))}
              {tags.length > 3 && (
                <span className="text-[10px] text-muted-foreground">+{tags.length - 3}</span>
              )}
            </div>
          )
        },
      })
    }

    if (isColVisible('rating', true)) {
      cols.push({
        id: 'rating',
        header: () => renderSortHeader('评分', 'rating'),
        cell: ({ row }) => {
          const item = row.original
          if (item.entityType === 'document') {
            return <span className="text-[11px] text-muted-foreground/40">—</span>
          }
          return item.rating > 0 ? (
            <span className="inline-flex items-center gap-0.5 text-[11px] text-amber-400 font-mono">
              <Star className="w-3 h-3 fill-amber-400" />
              {item.rating}/10
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground/40">—</span>
          )
        },
      })
    }

    if (isColVisible('dimensions', true)) {
      cols.push({
        id: 'dimensions',
        header: () => renderSortHeader('尺寸 / 大小', 'size_bytes'),
        cell: ({ row }) => {
          const item = row.original
          if (item.entityType === 'document') {
            return <span className="text-[11px] text-muted-foreground/40">笔记文档</span>
          }
          const sizeStr = formatBytes(item.sizeBytes)
          return (
            <span className="text-[11px] text-muted-foreground font-mono whitespace-nowrap">
              {item.dimensionsText
                ? `${item.dimensionsText} · ${sizeStr}`
                : `${item.extLabel} · ${sizeStr}`}
            </span>
          )
        },
      })
    }

    if (isColVisible('annotation', true)) {
      cols.push({
        id: 'annotation',
        header: () => <span className="text-[11px] font-medium text-muted-foreground">备注</span>,
        cell: ({ row }) => {
          const item = row.original
          if (item.entityType === 'document') {
            return <span className="text-[11px] text-muted-foreground/40">—</span>
          }
          return <InlineAnnotationCell asset={item.asset} onCommit={onUpdateAssetMeta} />
        },
      })
    }

    for (const prop of allProperties) {
      const colId = `prop:${prop.id}`
      if (!isColVisible(colId, false)) continue
      cols.push({
        id: colId,
        header: () => (
          <span
            className="text-[11px] font-medium text-violet-500 dark:text-violet-400 whitespace-nowrap"
            data-testid={`table-col-header-prop-${prop.id}`}
          >
            {prop.name}
          </span>
        ),
        cell: ({ row }) => {
          const text = formatEntityPropertyValue(
            entityValuesMap[row.original.rowKey] || [],
            prop,
            tagById
          )
          return text ? (
            <span
              className="text-[11px] text-foreground truncate block max-w-[12rem]"
              title={text}
            >
              {text}
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground/40">—</span>
          )
        },
      })
    }

    if (isColVisible('updated_at', true)) {
      cols.push({
        id: 'updated_at',
        header: () => renderSortHeader('修改时间', 'updated_at'),
        cell: ({ row }) => (
          <span className="text-[11px] text-muted-foreground font-mono whitespace-nowrap">
            {new Date(row.original.updatedAt).toLocaleString()}
          </span>
        ),
      })
    }

    return cols
  }, [
    allProperties,
    entityTagsMap,
    entityValuesMap,
    isColVisible,
    onSortChange,
    onUpdateAssetMeta,
    showEntityTypeColumnByDefault,
    sortBy,
    sortOrder,
    tagById,
  ])

  const table = useTable<typeof TABLE_FEATURES, DatabaseTableRowItem>({
    features: TABLE_FEATURES,
    data: rows,
    columns,
  })

  const tableRows = table.getRowModel().rows
  const startIdx = Math.max(0, Math.floor(scrollTop / TABLE_ROW_HEIGHT) - TABLE_OVERSCAN_ROWS)
  const endIdx = Math.min(
    tableRows.length,
    Math.ceil((scrollTop + Math.max(1, viewportHeight)) / TABLE_ROW_HEIGHT) + TABLE_OVERSCAN_ROWS
  )
  const visibleSlice = useMemo(
    () => tableRows.slice(startIdx, endIdx),
    [tableRows, startIdx, endIdx]
  )

  useEffect(() => {
    if (!onVisibleRowsChange) return
    const items = visibleSlice.map((r) => r.original)
    const key = items.map((it) => it.rowKey).join('|')
    if (key !== lastReportedKeyRef.current) {
      lastReportedKeyRef.current = key
      onVisibleRowsChange(items)
    }
  }, [visibleSlice, onVisibleRowsChange])

  const colCount = table.getAllLeafColumns().length
  const topSpacerHeight = startIdx * TABLE_ROW_HEIGHT
  const bottomSpacerHeight = Math.max(0, (tableRows.length - endIdx) * TABLE_ROW_HEIGHT)

  return (
    <div
      data-testid="database-table-view"
      className="flex flex-col h-full w-full overflow-hidden"
    >
      {/* Table Column Configuration Strip */}
      <div
        data-testid="database-table-toolbar"
        className="h-8 px-3 border-b border-border bg-muted/20 flex items-center justify-between text-[11px] shrink-0"
      >
        <span className="text-muted-foreground font-mono">共 {rows.length} 条记录</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              data-testid="table-columns-btn"
              className="h-6 px-2 text-[11px] gap-1"
            >
              <Columns3 className="w-3 h-3" />
              列显示
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52 max-h-80 overflow-y-auto">
            <DropdownMenuLabel className="text-[11px]">基础字段列</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {builtinToggleDefs.map((col) => (
              <DropdownMenuCheckboxItem
                key={col.id}
                checked={isColVisible(col.id, col.defaultVisible)}
                onCheckedChange={() => onToggleColumn(col.id, col.defaultVisible)}
                data-testid={`table-col-toggle-${col.id}`}
                className="text-xs"
              >
                {col.label}
              </DropdownMenuCheckboxItem>
            ))}
            {allProperties.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[11px] text-violet-500">
                  标签属性列
                </DropdownMenuLabel>
                {allProperties.map((prop) => {
                  const colId = `prop:${prop.id}`
                  return (
                    <DropdownMenuCheckboxItem
                      key={colId}
                      checked={isColVisible(colId, false)}
                      onCheckedChange={() => onToggleColumn(colId, false)}
                      data-testid={`table-col-toggle-prop-${prop.id}`}
                      className="text-xs"
                    >
                      {prop.name}
                    </DropdownMenuCheckboxItem>
                  )
                })}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Scrollable Virtualized Table */}
      <div
        ref={scrollRef}
        data-testid="database-table-scroll"
        onScroll={handleScroll}
        className="flex-1 overflow-auto"
      >
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-card border-b border-border">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <th
                    key={header.id}
                    className="h-8 px-2.5 text-left font-medium border-r border-border/40 last:border-r-0 whitespace-nowrap"
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {topSpacerHeight > 0 && (
              <tr aria-hidden="true">
                <td colSpan={colCount} style={{ height: `${topSpacerHeight}px`, padding: 0 }} />
              </tr>
            )}
            {visibleSlice.map((row) => {
              const item = row.original
              const isSelected = selectedRowKeys.has(item.rowKey)
              return (
                <tr
                  key={item.rowKey}
                  data-testid={`table-row-${item.entityId}`}
                  data-selected={isSelected ? 'true' : 'false'}
                  onClick={(e) => onRowClick(e, item)}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    onRowDoubleClick(item)
                  }}
                  onContextMenu={(e) => onRowContextMenu(e, item)}
                  style={{ height: `${TABLE_ROW_HEIGHT}px` }}
                  className={`border-b border-border/40 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-blue-500/15 text-foreground'
                      : 'hover:bg-accent/40 text-foreground/90'
                  }`}
                >
                  {row.getAllCells().map((cell) => (
                    <td
                      key={cell.id}
                      className="px-2.5 py-1 border-r border-border/20 last:border-r-0 align-middle max-w-[16rem]"
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              )
            })}
            {bottomSpacerHeight > 0 && (
              <tr aria-hidden="true">
                <td colSpan={colCount} style={{ height: `${bottomSpacerHeight}px`, padding: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
