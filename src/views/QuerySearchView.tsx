import React, { useState, useEffect } from 'react'
import { Search, Filter, Layers, FileText, ArrowRight } from 'lucide-react'
import { Button } from '../components/ui/button'
import type { Block, Tag, TagProperty } from '../types/domain'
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
  const [selectedTagId, setSelectedTagId] = useState<string>('')
  const [properties, setProperties] = useState<TagProperty[]>([])
  const [selectedPropId, setSelectedPropId] = useState<string>('')
  const [numMin, setNumMin] = useState<string>('')
  const [numMax, setNumMax] = useState<string>('')
  const [textMatch, setTextMatch] = useState<string>('')

  useEffect(() => {
    const list = tagRepo.listTags()
    setTags(list)
    if (list.length > 0) {
      setSelectedTagId(list[0].id)
    }
  }, [tagRepo])

  useEffect(() => {
    if (selectedTagId) {
      const props = tagRepo.getTagProperties(selectedTagId)
      setProperties(props)
      if (props.length > 0) {
        setSelectedPropId(props[0].id)
      } else {
        setSelectedPropId('')
      }
    }
  }, [selectedTagId, tagRepo])

  // Execute FTS search
  const handleFtsSearch = () => {
    if (!keyword.trim()) {
      setResults([])
      return
    }
    const res = queryRepo.searchFTS(keyword)
    setResults(res)
  }

  // Execute Property query
  const handlePropertyQuery = () => {
    if (!selectedTagId) return

    if (!selectedPropId) {
      // Just filter by tag
      const res = queryRepo.queryBlocksByTag(selectedTagId)
      setResults(res)
      return
    }

    const min = numMin !== '' ? parseFloat(numMin) : undefined
    const max = numMax !== '' ? parseFloat(numMax) : undefined

    const res = queryRepo.queryBlocksByTagAndProperty({
      tag_id: selectedTagId,
      property_id: selectedPropId,
      num_min: min,
      num_max: max,
      text_match: textMatch || undefined,
    })
    setResults(res)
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
              />
            </div>
            <Button size="sm" onClick={handleFtsSearch} className="h-9 px-4 text-xs">
              检索
            </Button>
          </div>
        )}

        {/* Tab 2: Property Range Query */}
        {activeTab === 'property' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">目标标签</label>
                <select
                  value={selectedTagId}
                  onChange={(e) => setSelectedTagId(e.target.value)}
                  className="w-full h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none"
                >
                  {tags.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.icon || '🏷️'} {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">过滤属性</label>
                <select
                  value={selectedPropId}
                  onChange={(e) => setSelectedPropId(e.target.value)}
                  className="w-full h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none"
                >
                  <option value="">全部属性（仅按标签）</option>
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.type})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">数值区间 (Min - Max)</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    value={numMin}
                    onChange={(e) => setNumMin(e.target.value)}
                    placeholder="Min (如 25)"
                    className="w-1/2 h-8 px-2 bg-muted/40 border border-input rounded text-xs focus:outline-none"
                  />
                  <span className="text-muted-foreground text-xs">-</span>
                  <input
                    type="number"
                    value={numMax}
                    onChange={(e) => setNumMax(e.target.value)}
                    placeholder="Max (如 45)"
                    className="w-1/2 h-8 px-2 bg-muted/40 border border-input rounded text-xs focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">文本包含</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={textMatch}
                    onChange={(e) => setTextMatch(e.target.value)}
                    placeholder="属性值关键词..."
                    className="flex-1 h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none"
                  />
                  <Button size="sm" onClick={handlePropertyQuery} className="h-8 px-3 text-xs shrink-0">
                    <Filter className="w-3.5 h-3.5 mr-1" />
                    查询
                  </Button>
                </div>
              </div>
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
            {results.map((b) => (
              <div
                key={b.id}
                onClick={() => onNavigateToDocument(b.document_id, b.id)}
                className="bg-card border border-border rounded-xl p-4 hover:border-primary/50 hover:shadow-md transition-all cursor-pointer group"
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
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
