import React, { useState } from 'react'
import { Filter, Hash, Search, X } from 'lucide-react'
import { Button, Input, Label, Select } from '@/components/ui'
import { TagAutocompleteModal } from '../tags/TagAutocompleteModal'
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
  const [tagRefAnchor, setTagRefAnchor] = useState<{ x: number; y: number } | null>(null)
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      onQuery()
    }
  }

  // 1. If no specific property is chosen (all properties):
  if (!property) {
    return (
      <div className="col-span-1 md:col-span-2">
        <Label variant="muted" className="mb-1">
          文本包含关键词 (选填)
        </Label>
        <div className="flex gap-2">
          <Input
            type="text"
            variant="muted"
            inputSize="sm"
            value={textMatch}
            onChange={(e) => onTextMatchChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="属性值关键词..."
            className="flex-1"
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
          <Label variant="muted">
            枚举选项胶囊 ({property.name})
          </Label>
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
              <Input
                type="text"
                variant="muted"
                inputSize="sm"
                value={textMatch}
                onChange={(e) => onTextMatchChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="暂无预置选项，输入匹配值..."
                className="flex-1 min-w-[140px]"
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
        <Label variant="muted" className="mb-1">
          数值条件 ({property.name})
        </Label>
        <div className="flex items-center gap-2">
          {/* Operator Selector */}
          <Select
            variant="muted"
            selectSize="sm"
            value={numOp}
            onChange={(e) => onNumOpChange(e.target.value as any)}
            className="w-auto px-2 shrink-0"
            data-testid="num-op-select"
          >
            <option value="between">介于 (Min - Max)</option>
            <option value="gte">&gt;= (大于等于)</option>
            <option value="lte">&lt;= (小于等于)</option>
            <option value="eq">= (精确等于)</option>
          </Select>

          {/* Dynamic input based on operator */}
          {numOp === 'between' ? (
            <div className="flex items-center gap-1.5 flex-1 min-w-0">
              <Input
                type="number"
                variant="muted"
                inputSize="sm"
                value={numMin}
                onChange={(e) => onNumMinChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Min"
                className="w-1/2 px-2"
                data-testid="num-min-input"
              />
              <span className="text-muted-foreground text-xs">-</span>
              <Input
                type="number"
                variant="muted"
                inputSize="sm"
                value={numMax}
                onChange={(e) => onNumMaxChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Max"
                className="w-1/2 px-2"
                data-testid="num-max-input"
              />
            </div>
          ) : numOp === 'gte' ? (
            <Input
              type="number"
              variant="muted"
              inputSize="sm"
              value={numMin}
              onChange={(e) => onNumMinChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="&gt;= 最小值 (如 25)"
              className="flex-1"
              data-testid="num-min-input"
            />
          ) : numOp === 'lte' ? (
            <Input
              type="number"
              variant="muted"
              inputSize="sm"
              value={numMax}
              onChange={(e) => onNumMaxChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="&lt;= 最大值 (如 100)"
              className="flex-1"
              data-testid="num-max-input"
            />
          ) : (
            <Input
              type="number"
              variant="muted"
              inputSize="sm"
              value={numMin}
              onChange={(e) => onNumMinChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="= 精确数值 (如 100)"
              className="flex-1"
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
    const selectedTag = tags.find((t) => t.id === selectedRefTagId)
    return (
      <div className="col-span-1 md:col-span-2 space-y-1" data-testid="dynamic-filter-tag-ref">
        <Label variant="muted" className="mb-1">
          关联目标标签 ({property.name})
        </Label>
        <div className="flex gap-2">
          <div className="relative flex-1 min-w-0">
            <button
              type="button"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                setTagRefAnchor({ x: rect.left, y: rect.bottom + 4 })
              }}
              data-testid="tag-ref-select"
              className="w-full h-8 pl-7 pr-7 rounded-md border border-input bg-muted/40 hover:border-primary text-left text-xs flex items-center cursor-pointer transition-colors"
            >
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2 top-2 pointer-events-none" />
              <span className={`truncate ${selectedTag ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>
                {selectedTag
                  ? `${selectedTag.icon || '🏷️'} ${selectedTag.name}`
                  : '全部关联标签 (点击搜索)...'}
              </span>
            </button>
            {selectedRefTagId && (
              <button
                type="button"
                onClick={() => onRefTagIdChange('')}
                className="absolute right-2 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                title="清除关联标签"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            {tagRefAnchor && (
              <TagAutocompleteModal
                existingTags={tags}
                currentTagIds={selectedRefTagId ? [selectedRefTagId] : []}
                anchorPosition={tagRefAnchor}
                allowCreate={false}
                showAllOption
                allOptionLabel="全部关联标签 (未指定)"
                isAllSelected={!selectedRefTagId}
                title={`选择关联目标标签 (${property.name})`}
                onSelectAll={() => onRefTagIdChange('')}
                onSelectTag={(t) => onRefTagIdChange(t.id)}
                onClose={() => setTagRefAnchor(null)}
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

  // 5. Default Text Property
  return (
    <div className="col-span-1 md:col-span-2 space-y-1" data-testid="dynamic-filter-text">
      <Label variant="muted" className="mb-1">
        包含文本关键词 ({property.name})
      </Label>
      <div className="flex gap-2">
        <Input
          type="text"
          variant="muted"
          inputSize="sm"
          value={textMatch}
          onChange={(e) => onTextMatchChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="包含文本关键词..."
          className="flex-1"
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
