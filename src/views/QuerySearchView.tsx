import React, { useState, useEffect, useRef } from 'react'
import { Search, Layers, FileText, ArrowRight, Tag as TagIcon, Bookmark, X } from 'lucide-react'
import { Button } from '../components/ui/button'
import { DynamicPropertyFilterInput } from '../components/query/DynamicPropertyFilterInput'
import type { Block, Tag, TagProperty, TagPreset } from '../types/domain'
import type { QueryRepository } from '../db/repositories/query-repo'
import type { TagRepository } from '../db/repositories/tag-repo'

interface QuerySearchViewProps {
  queryRepo: QueryRepository
  tagRepo: TagRepository
  onNavigateToDocument: (documentId: string, blockId?: string) => void
}

export const QuerySearchView: React.FC<QuerySearchViewProps> = ({
  queryRepo,
  tagRepo,
  onNavigateToDocument,
}) => {
  const [activeTab, setActiveTab] = useState<'fts' | 'property'>('fts')
  const [keyword, setKeyword] = useState('')
  const [results, setResults] = useState<Block[]>([])

  // Property filter states
  const [tags, setTags] = useState<Tag[]>([])
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [allProperties, setAllProperties] = useState<TagProperty[]>([])
  const [selectedTagId, setSelectedTagId] = useState<string>('')
  const [selectedPreset, setSelectedPreset] = useState<TagPreset | null>(null)
  const [targetSearchQuery, setTargetSearchQuery] = useState<string>('')
  const [isTargetDropdownOpen, setIsTargetDropdownOpen] = useState(false)
  const targetDropdownRef = useRef<HTMLDivElement>(null)

  const [properties, setProperties] = useState<TagProperty[]>([])
  const [selectedPropId, setSelectedPropId] = useState<string>('')
  const [numMin, setNumMin] = useState<string>('')
  const [numMax, setNumMax] = useState<string>('')
  const [numOp, setNumOp] = useState<'between' | 'gte' | 'lte' | 'eq'>('between')
  const [textMatch, setTextMatch] = useState<string>('')
  const [selectedOptionVal, setSelectedOptionVal] = useState<string>('')
  const [selectedRefTagId, setSelectedRefTagId] = useState<string>('')
  const [includeDescendants, setIncludeDescendants] = useState(true)

  const handlePropChange = (propId: string) => {
    setSelectedPropId(propId)
    setNumMin('')
    setNumMax('')
    setNumOp('between')
    setTextMatch('')
    setSelectedOptionVal('')
    setSelectedRefTagId('')
  }

  // Load tags and presets
  const loadTagsAndPresets = () => {
    const list = tagRepo.listTags()
    setTags(list)
    const presetList = tagRepo.listAllPresets()
    setPresets(presetList)
    setAllProperties(tagRepo.listAllProperties() as any)
  }

  useEffect(() => {
    loadTagsAndPresets()
  }, [tagRepo])

  // Handle click outside to close dropdown
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (targetDropdownRef.current && !targetDropdownRef.current.contains(e.target as Node)) {
        setIsTargetDropdownOpen(false)
      }
    }
    if (isTargetDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isTargetDropdownOpen])

  // When tag selection changes, update available properties list
  useEffect(() => {
    if (selectedTagId) {
      const props = tagRepo.getTagProperties(selectedTagId)
      setProperties(props)
      if (props.length > 0) {
        setSelectedPropId(props[0].id)
      } else {
        setSelectedPropId('')
      }
    } else {
      const allProps = tagRepo.listAllProperties()
      setProperties(allProps as any)
      if (allProps.length > 0) {
        setSelectedPropId(allProps[0].id)
      } else {
        setSelectedPropId('')
      }
    }
  }, [selectedTagId, tagRepo])

  const getTagName = (tagId: string) => {
    const tag = tags.find((t) => t.id === tagId)
    return tag ? tag.name : tagId
  }

  const getPropName = (propId: string) => {
    const prop = allProperties.find((p) => p.id === propId) || properties.find((p) => p.id === propId)
    return prop ? prop.name : propId
  }

  const handleSelectTag = (tag: Tag | null) => {
    if (!tag) {
      setSelectedTagId('')
      setSelectedPreset(null)
      setTargetSearchQuery('')
    } else {
      setSelectedTagId(tag.id)
      setSelectedPreset(null)
      setTargetSearchQuery(tag.name)
    }
    setIsTargetDropdownOpen(false)
  }

  const handleSelectPreset = (preset: TagPreset) => {
    setSelectedPreset(preset)
    setSelectedTagId(preset.tag_id)
    setTargetSearchQuery(preset.name)
    setIsTargetDropdownOpen(false)
  }

  const handleClearTarget = () => {
    setSelectedTagId('')
    setSelectedPreset(null)
    setTargetSearchQuery('')
    setIsTargetDropdownOpen(false)
  }

  // Filter candidates for target search box
  const queryLower = targetSearchQuery.trim().toLowerCase()
  const filteredTags = queryLower
    ? tags.filter(
        (t) =>
          t.name.toLowerCase().includes(queryLower) ||
          t.id.toLowerCase().includes(queryLower)
      )
    : tags

  const filteredPresets = queryLower
    ? presets.filter((p) => {
        const hostTagName = getTagName(p.tag_id).toLowerCase()
        const nameMatch = p.name.toLowerCase().includes(queryLower)
        const tagMatch = hostTagName.includes(queryLower)
        const valueMatch = Object.entries(p.preset_values || {}).some(
          ([k, v]) =>
            k.toLowerCase().includes(queryLower) ||
            String(v).toLowerCase().includes(queryLower)
        )
        return nameMatch || tagMatch || valueMatch
      })
    : presets

  // Execute FTS search
  const handleFtsSearch = () => {
    if (!keyword.trim()) {
      setResults([])
      return
    }
    const res = queryRepo.searchFTS(keyword)
    setResults(res)
  }

  const selectedProp = properties.find((p) => p.id === selectedPropId) || null

  // Execute Property query
  const handlePropertyQuery = () => {
    let min: number | undefined
    let max: number | undefined

    if (selectedProp && (selectedProp.type === 'number' || selectedProp.type === 'range')) {
      if (numOp === 'between') {
        min = numMin !== '' ? parseFloat(numMin) : undefined
        max = numMax !== '' ? parseFloat(numMax) : undefined
      } else if (numOp === 'gte') {
        min = numMin !== '' ? parseFloat(numMin) : undefined
      } else if (numOp === 'lte') {
        max = numMax !== '' ? parseFloat(numMax) : undefined
      } else if (numOp === 'eq') {
        min = numMin !== '' ? parseFloat(numMin) : undefined
        max = numMin !== '' ? parseFloat(numMin) : undefined
      }
    } else {
      min = numMin !== '' ? parseFloat(numMin) : undefined
      max = numMax !== '' ? parseFloat(numMax) : undefined
    }

    const exactVal =
      selectedProp?.type === 'select' || selectedProp?.type === 'multi_select'
        ? selectedOptionVal || undefined
        : selectedProp?.type === 'tag_ref'
        ? selectedRefTagId || undefined
        : undefined

    // 1. If a shortcut Preset is selected:
    if (selectedPreset) {
      const res = queryRepo.queryBlocksByPreset(selectedPreset, {
        property_id: selectedPropId || undefined,
        num_min: min,
        num_max: max,
        text_match: textMatch || undefined,
        exact_val: exactVal,
      })
      setResults(res)
      return
    }

    // 2. If tag is selected but no property filter:
    if (selectedTagId && !selectedPropId) {
      const res = queryRepo.queryBlocksByTag(selectedTagId, textMatch || undefined, includeDescendants)
      setResults(res)
      return
    }

    // 3. Filter by tag & property (or cross-tag property):
    if (selectedPropId) {
      const res = queryRepo.queryBlocksByTagAndProperty({
        tag_id: selectedTagId || undefined,
        include_descendants: includeDescendants,
        property_id: selectedPropId,
        num_min: min,
        num_max: max,
        text_match: textMatch || undefined,
        exact_val: exactVal,
      })
      setResults(res)
      return
    }

    // 4. Default: fallback to tag query or clear
    if (selectedTagId) {
      const res = queryRepo.queryBlocksByTag(selectedTagId, textMatch || undefined, includeDescendants)
      setResults(res)
    } else {
      setResults([])
    }
  }

  return (
    <div className="space-y-6">
      {/* Header and Mode Selector */}
      <div className="bg-card border border-border rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2 font-bold text-base text-foreground">
            <Search className="w-5 h-5 text-purple-500" />
            <span>全局检索与属性查询</span>
          </div>

          <div className="flex items-center bg-muted p-1 rounded-lg text-xs">
            <button
              onClick={() => setActiveTab('fts')}
              className={`px-3 py-1 rounded-md font-medium transition-all ${
                activeTab === 'fts'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              data-testid="tab-fts"
            >
              全文检索 (FTS5)
            </button>
            <button
              onClick={() => setActiveTab('property')}
              className={`px-3 py-1 rounded-md font-medium transition-all ${
                activeTab === 'property'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              data-testid="tab-property"
            >
              结构化属性筛选 (Supertag)
            </button>
          </div>
        </div>

        {/* Tab 1: Full-Text Search */}
        {activeTab === 'fts' && (
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-muted-foreground" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleFtsSearch()}
                placeholder="输入关键字进行秒级全文检索（如：维吉尔、阎魔刀、连招）..."
                className="w-full h-9 pl-9 pr-3 bg-muted/40 border border-input rounded-lg text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                data-testid="fts-search-input"
              />
            </div>
            <Button size="sm" onClick={handleFtsSearch} className="h-9 px-4 text-xs" data-testid="fts-search-btn">
              检索
            </Button>
          </div>
        )}

        {/* Tab 2: Property Range Query */}
        {activeTab === 'property' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
              {/* Target Tag / Preset Search Box */}
              <div className="relative" ref={targetDropdownRef}>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                  目标标签 / 快捷标签 (Preset)
                </label>

                <div className="relative flex items-center">
                  <input
                    type="text"
                    value={targetSearchQuery}
                    onChange={(e) => {
                      setTargetSearchQuery(e.target.value)
                      setIsTargetDropdownOpen(true)
                    }}
                    onFocus={() => setIsTargetDropdownOpen(true)}
                    placeholder="搜索标签或快捷标签 (Preset)..."
                    className="w-full h-8 pl-7 pr-7 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground placeholder:text-muted-foreground"
                    data-testid="target-tag-search-input"
                  />
                  <div className="absolute left-2 top-2 text-muted-foreground pointer-events-none">
                    {selectedPreset ? (
                      <Bookmark className="w-3.5 h-3.5 text-purple-500" />
                    ) : selectedTagId ? (
                      <TagIcon className="w-3.5 h-3.5 text-blue-500" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                  </div>

                  {(selectedTagId || selectedPreset || targetSearchQuery) && (
                    <button
                      type="button"
                      onClick={handleClearTarget}
                      className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
                      title="清空选择"
                      data-testid="clear-target-btn"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Selected Indicator Pill */}
                {selectedPreset ? (
                  <div className="mt-1 flex items-center gap-1 text-[11px] text-purple-600 dark:text-purple-400 bg-purple-500/10 px-2 py-0.5 rounded border border-purple-500/20">
                    <Bookmark className="w-3 h-3 shrink-0" />
                    <span className="font-medium truncate">快捷: {selectedPreset.name}</span>
                    <span className="text-[10px] text-muted-foreground truncate">
                      ({getTagName(selectedPreset.tag_id)})
                    </span>
                  </div>
                ) : selectedTagId ? (
                  <div className="mt-1.5 flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20">
                      <TagIcon className="w-3 h-3 shrink-0" />
                      <span className="font-medium truncate">标签: {getTagName(selectedTagId)}</span>
                    </div>

                    <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none hover:text-foreground transition-colors">
                      <input
                        type="checkbox"
                        checked={includeDescendants}
                        onChange={(e) => setIncludeDescendants(e.target.checked)}
                        className="rounded border-border text-primary w-3.5 h-3.5 cursor-pointer"
                        data-testid="cascade-descendants-checkbox"
                      />
                      <span>包含下级分类标签 (级联)</span>
                    </label>
                  </div>
                ) : null}

                {/* Autocomplete Dropdown List */}
                {isTargetDropdownOpen && (
                  <div
                    className="absolute left-0 right-0 top-full mt-1 z-50 bg-popover text-popover-foreground border border-border rounded-lg shadow-xl max-h-64 overflow-y-auto p-1 text-xs space-y-1 animate-in fade-in zoom-in-95 duration-100"
                    data-testid="target-autocomplete-dropdown"
                  >
                    {/* Option: All tags */}
                    <button
                      type="button"
                      onClick={() => handleSelectTag(null)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-left transition-colors ${
                        !selectedTagId && !selectedPreset ? 'bg-primary/10 text-primary font-medium' : 'hover:bg-accent'
                      }`}
                      data-testid="target-option-all"
                    >
                      <span className="flex items-center gap-2">
                        <span>🌐</span>
                        <span>全部标签 (跨标签查询)</span>
                      </span>
                    </button>

                    {/* Tags Section */}
                    {filteredTags.length > 0 && (
                      <div>
                        <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                          <TagIcon className="w-3 h-3 text-blue-500" />
                          <span>标签 ({filteredTags.length})</span>
                        </div>
                        {filteredTags.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => handleSelectTag(t)}
                            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-left transition-colors ${
                              selectedTagId === t.id && !selectedPreset
                                ? 'bg-primary/10 text-primary font-semibold'
                                : 'hover:bg-accent'
                            }`}
                            data-testid={`target-tag-option-${t.id}`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="shrink-0">{t.icon || '🏷️'}</span>
                              <span className="truncate">{t.name}</span>
                            </span>
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-muted text-muted-foreground shrink-0">
                              标签
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Presets Section */}
                    {filteredPresets.length > 0 && (
                      <div>
                        <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                          <Bookmark className="w-3 h-3 text-purple-500" />
                          <span>快捷标签 Presets ({filteredPresets.length})</span>
                        </div>
                        {filteredPresets.map((p) => {
                          const hostName = getTagName(p.tag_id)
                          const valPreview =
                            p.preset_values && Object.keys(p.preset_values).length > 0
                              ? Object.entries(p.preset_values)
                                  .map(([k, v]) => `${getPropName(k)}:${String(v)}`)
                                  .join(', ')
                              : null

                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => handleSelectPreset(p)}
                              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-left transition-colors ${
                                selectedPreset?.id === p.id
                                  ? 'bg-primary/10 text-primary font-semibold'
                                  : 'hover:bg-accent'
                              }`}
                              data-testid={`target-preset-option-${p.id}`}
                            >
                              <div className="min-w-0 flex-1 mr-2">
                                <div className="flex items-center gap-2">
                                  <span className="shrink-0">{p.icon || '🔖'}</span>
                                  <span className="font-medium text-foreground truncate">{p.name}</span>
                                  <span className="text-[10px] text-muted-foreground truncate">
                                    ➔ {hostName}
                                  </span>
                                </div>
                                {valPreview && (
                                  <div className="text-[10px] text-muted-foreground/80 pl-5 truncate font-mono">
                                    [{valPreview}]
                                  </div>
                                )}
                              </div>
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-purple-500/10 text-purple-500 shrink-0">
                                快捷标签
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    )}

                    {filteredTags.length === 0 && filteredPresets.length === 0 && (
                      <div className="py-4 text-center text-xs text-muted-foreground">
                        未找到匹配的标签或快捷标签
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Filter Property Select */}
              <div>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">过滤属性</label>
                <select
                  value={selectedPropId}
                  onChange={(e) => handlePropChange(e.target.value)}
                  className="w-full h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none"
                  data-testid="filter-property-select"
                >
                  <option value="">全部属性（仅按标签/快捷标签）</option>
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.type})
                    </option>
                  ))}
                </select>
              </div>

              {/* Dynamic Property Filter Input */}
              <DynamicPropertyFilterInput
                property={selectedProp}
                tags={tags}
                numMin={numMin}
                numMax={numMax}
                numOp={numOp}
                textMatch={textMatch}
                selectedOptionVal={selectedOptionVal}
                selectedRefTagId={selectedRefTagId}
                onNumMinChange={setNumMin}
                onNumMaxChange={setNumMax}
                onNumOpChange={setNumOp}
                onTextMatchChange={setTextMatch}
                onOptionValChange={setSelectedOptionVal}
                onRefTagIdChange={setSelectedRefTagId}
                onQuery={handlePropertyQuery}
              />
            </div>
          </div>
        )}
      </div>

      {/* Results List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
          <span>匹配结果 ({results.length})</span>
          {results.length > 0 && <span>点击结果直接跳转至对应文档</span>}
        </div>

        {results.length === 0 ? (
          <div className="bg-card border border-border rounded-xl p-12 text-center text-sm text-muted-foreground">
            <Layers className="w-8 h-8 mx-auto mb-2 opacity-40" />
            <p>输入搜索词或设置属性过滤条件后点击查询</p>
          </div>
        ) : (
          <div className="space-y-2">
            {results.map((b) => {
              const blockTags = tagRepo.getBlockTags(b.id)

              return (
                <div
                  key={b.id}
                  onClick={() => onNavigateToDocument(b.document_id, b.id)}
                  className="bg-card border border-border rounded-xl p-4 hover:border-primary/50 hover:shadow-md transition-all cursor-pointer group"
                  data-testid={`search-result-block-${b.id}`}
                >
                  <div className="flex items-center justify-between mb-2 text-xs text-muted-foreground">
                    <div className="flex items-center gap-1.5 font-medium">
                      <FileText className="w-3.5 h-3.5 text-blue-500" />
                      <span>文档 ID: {b.document_id}</span>
                    </div>
                    <span className="text-[11px] font-mono opacity-60">Block ID: {b.id}</span>
                  </div>

                  <p className="text-sm text-foreground leading-relaxed font-normal">
                    {b.content_text}
                  </p>

                  {/* Attached Tags on this block */}
                  {blockTags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2.5">
                      {blockTags.map((tagId) => {
                        const tag = tags.find((t) => t.id === tagId)
                        return (
                          <span
                            key={tagId}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-blue-500/10 text-blue-500 border border-blue-500/20"
                          >
                            <span>{tag?.icon || '🏷️'}</span>
                            <span>{tag?.name || tagId}</span>
                          </span>
                        )
                      })}
                    </div>
                  )}

                  <div className="mt-3 pt-2 border-t border-border/50 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="capitalize px-1.5 py-0.5 rounded bg-muted text-[10px]">
                      类型: {b.type}
                    </span>
                    <div className="flex items-center gap-1 text-primary opacity-0 group-hover:opacity-100 transition-opacity font-medium">
                      <span>打开此段落</span>
                      <ArrowRight className="w-3 h-3" />
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
