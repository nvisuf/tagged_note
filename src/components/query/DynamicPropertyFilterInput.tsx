import React from 'react'
import { Filter, Hash } from 'lucide-react'
import { Button } from '../ui/button'
import type { Tag, TagProperty } from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'

export interface DynamicPropertyFilterInputProps {
  property: TagProperty | null
  tags: Tag[]
  numMin: string
  numMax: string
  numOp: 'between' | 'gte' | 'lte' | 'eq'
  textMatch: string
  selectedOptionVal: string
  selectedRefTagId: string
  onNumMinChange: (val: string) => void
  onNumMaxChange: (val: string) => void
  onNumOpChange: (op: 'between' | 'gte' | 'lte' | 'eq') => void
  onTextMatchChange: (val: string) => void
  onOptionValChange: (val: string) => void
  onRefTagIdChange: (tagId: string) => void
  onQuery: () => void
}

export const DynamicPropertyFilterInput: React.FC<DynamicPropertyFilterInputProps> = ({
  property,
  tags,
  numMin,
  numMax,
  numOp,
  textMatch,
  selectedOptionVal,
  selectedRefTagId,
  onNumMinChange,
  onNumMaxChange,
  onNumOpChange,
  onTextMatchChange,
  onOptionValChange,
  onRefTagIdChange,
  onQuery,
}) => {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      onQuery()
    }
  }

  // 1. If no specific property is chosen (all properties):
  if (!property) {
    return (
      <div className="col-span-1 md:col-span-2">
        <label className="block text-[11px] font-medium text-muted-foreground mb-1">
          文本包含关键词 (选填)
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            value={textMatch}
            onChange={(e) => onTextMatchChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="属性值关键词..."
            className="flex-1 h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground placeholder:text-muted-foreground"
            data-testid="text-match-input"
          />
          <Button
            size="sm"
            onClick={onQuery}
            className="h-8 px-3 text-xs shrink-0"
            data-testid="property-query-btn"
          >
            <Filter className="w-3.5 h-3.5 mr-1" />
            查询
          </Button>
        </div>
      </div>
    )
  }

  // 2. Select or Multi-Select enum property
  if (property.type === 'select' || property.type === 'multi_select') {
    const optConfig = parseOptionsConfig(property.options_json)
    const options = optConfig.options

    return (
      <div className="col-span-1 md:col-span-2 space-y-1.5" data-testid="dynamic-filter-select">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-muted-foreground">
            枚举选项胶囊 ({property.name})
          </label>
          <span className="text-[10px] text-muted-foreground/70">
            {selectedOptionVal ? `已选: ${selectedOptionVal}` : '未指定 (查询全部)'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap flex-1 min-w-0">
            <button
              type="button"
              onClick={() => onOptionValChange('')}
              className={`px-2.5 py-1 rounded-full text-xs font-medium transition-all ${
                selectedOptionVal === ''
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground border border-border/50'
              }`}
              data-testid="option-pill-all"
            >
              全部
            </button>

            {options.map((opt) => {
              const isSelected = selectedOptionVal === opt.value
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onOptionValChange(isSelected ? '' : opt.value)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-all border ${
                    isSelected
                      ? 'bg-primary text-primary-foreground border-primary shadow-sm font-semibold'
                      : 'bg-muted/40 text-foreground hover:bg-muted border-border'
                  }`}
                  style={
                    opt.color && !isSelected
                      ? {
                          borderColor: `${opt.color}40`,
                          backgroundColor: `${opt.color}15`,
                          color: opt.color,
                        }
                      : undefined
                  }
                  data-testid={`option-pill-${opt.id}`}
                >
                  {opt.type === 'tag' ? <Hash className="w-3 h-3 opacity-70" /> : null}
                  <span>{opt.value}</span>
                </button>
              )
            })}

            {options.length === 0 && (
              <input
                type="text"
                value={textMatch}
                onChange={(e) => onTextMatchChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="暂无预置选项，输入匹配值..."
                className="h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary flex-1 min-w-[140px]"
                data-testid="text-match-input"
              />
            )}
          </div>

          <Button
            size="sm"
            onClick={onQuery}
            className="h-8 px-3 text-xs shrink-0"
            data-testid="property-query-btn"
          >
            <Filter className="w-3.5 h-3.5 mr-1" />
            查询
          </Button>
        </div>
      </div>
    )
  }

  // 3. Number or Range property
  if (property.type === 'number' || property.type === 'range') {
    return (
      <div className="col-span-1 md:col-span-2 space-y-1" data-testid="dynamic-filter-number">
        <label className="block text-[11px] font-medium text-muted-foreground mb-1">
          数值条件 ({property.name})
        </label>
        <div className="flex items-center gap-2">
          {/* Operator Selector */}
          <select
            value={numOp}
            onChange={(e) => onNumOpChange(e.target.value as any)}
            className="h-8 px-2 bg-muted/40 border border-input rounded text-xs focus:outline-none text-foreground shrink-0"
            data-testid="num-op-select"
          >
            <option value="between">介于 (Min - Max)</option>
            <option value="gte">&gt;= (大于等于)</option>
            <option value="lte">&lt;= (小于等于)</option>
            <option value="eq">= (精确等于)</option>
          </select>

          {/* Dynamic input based on operator */}
          {numOp === 'between' ? (
            <div className="flex items-center gap-1.5 flex-1 min-w-0">
              <input
                type="number"
                value={numMin}
                onChange={(e) => onNumMinChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Min"
                className="w-1/2 h-8 px-2 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                data-testid="num-min-input"
              />
              <span className="text-muted-foreground text-xs">-</span>
              <input
                type="number"
                value={numMax}
                onChange={(e) => onNumMaxChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Max"
                className="w-1/2 h-8 px-2 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                data-testid="num-max-input"
              />
            </div>
          ) : numOp === 'gte' ? (
            <input
              type="number"
              value={numMin}
              onChange={(e) => onNumMinChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="&gt;= 最小值 (如 25)"
              className="flex-1 h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
              data-testid="num-min-input"
            />
          ) : numOp === 'lte' ? (
            <input
              type="number"
              value={numMax}
              onChange={(e) => onNumMaxChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="&lt;= 最大值 (如 100)"
              className="flex-1 h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
              data-testid="num-max-input"
            />
          ) : (
            <input
              type="number"
              value={numMin}
              onChange={(e) => onNumMinChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="= 精确数值 (如 100)"
              className="flex-1 h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
              data-testid="num-min-input"
            />
          )}

          <Button
            size="sm"
            onClick={onQuery}
            className="h-8 px-3 text-xs shrink-0"
            data-testid="property-query-btn"
          >
            <Filter className="w-3.5 h-3.5 mr-1" />
            查询
          </Button>
        </div>
      </div>
    )
  }

  // 4. Tag Reference (tag_ref)
  if (property.type === 'tag_ref') {
    return (
      <div className="col-span-1 md:col-span-2 space-y-1" data-testid="dynamic-filter-tag-ref">
        <label className="block text-[11px] font-medium text-muted-foreground mb-1">
          关联目标标签 ({property.name})
        </label>
        <div className="flex gap-2">
          <select
            value={selectedRefTagId}
            onChange={(e) => onRefTagIdChange(e.target.value)}
            className="flex-1 h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none text-foreground"
            data-testid="tag-ref-select"
          >
            <option value="">-- 全部关联标签 (未指定) --</option>
            {tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.icon || '🏷️'} {t.name}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            onClick={onQuery}
            className="h-8 px-3 text-xs shrink-0"
            data-testid="property-query-btn"
          >
            <Filter className="w-3.5 h-3.5 mr-1" />
            查询
          </Button>
        </div>
      </div>
    )
  }

  // 5. Default Text Property
  return (
    <div className="col-span-1 md:col-span-2 space-y-1" data-testid="dynamic-filter-text">
      <label className="block text-[11px] font-medium text-muted-foreground mb-1">
        包含文本关键词 ({property.name})
      </label>
      <div className="flex gap-2">
        <input
          type="text"
          value={textMatch}
          onChange={(e) => onTextMatchChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="包含文本关键词..."
          className="flex-1 h-8 px-2.5 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground"
          data-testid="text-match-input"
        />
        <Button
          size="sm"
          onClick={onQuery}
          className="h-8 px-3 text-xs shrink-0"
          data-testid="property-query-btn"
        >
          <Filter className="w-3.5 h-3.5 mr-1" />
          查询
        </Button>
      </div>
    </div>
  )
}
