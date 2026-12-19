import React, { useState } from 'react'
import { Star } from 'lucide-react'

interface HalfStarRatingProps {
  value: number // 0..10 in 0.5 steps (e.g. 7.5, 8.5)
  onChange?: (next: number) => void
  size?: 'xs' | 'sm' | 'md'
  showScore?: boolean
  readOnly?: boolean
  testIdPrefix?: string
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'w-2.5 h-2.5',
  sm: 'w-3.5 h-3.5',
  md: 'w-4 h-4',
}

const TEN_STARS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const

export const HalfStarRating: React.FC<HalfStarRatingProps> = ({
  value,
  onChange,
  size = 'sm',
  showScore = false,
  readOnly = false,
  testIdPrefix = 'rating',
}) => {
  const [hoverScore, setHoverScore] = useState<number | null>(null)
  const normalizedValue = Math.max(0, Math.min(10, Math.round(value * 2) / 2))
  const displayValue = hoverScore ?? normalizedValue
  const iconCls = SIZE_CLASSES[size]

  const handleSelect = (score: number) => {
    if (readOnly || !onChange) return
    onChange(normalizedValue === score ? 0 : score)
  }

  return (
    <div
      className="inline-flex items-center gap-1 select-none flex-wrap"
      onMouseLeave={() => setHoverScore(null)}
    >
      <div className="inline-flex items-center gap-[1px]">
        {TEN_STARS.map((starIndex) => {
          const leftScore = starIndex - 0.5
          const rightScore = starIndex
          const isFull = displayValue >= rightScore
          const isHalf = !isFull && displayValue >= leftScore

          return (
            <div key={starIndex} className={`relative inline-flex shrink-0 ${iconCls}`}>
              {/* Empty outline base */}
              <Star className={`${iconCls} text-muted-foreground/40`} />

              {/* Full or left-half filled overlay */}
              {isFull && (
                <Star className={`${iconCls} absolute inset-0 fill-amber-400 text-amber-400`} />
              )}
              {isHalf && (
                <span className="absolute inset-0 w-1/2 overflow-hidden pointer-events-none">
                  <Star className={`${iconCls} fill-amber-400 text-amber-400`} />
                </span>
              )}

              {/* Interactive left & right hit zones (0.5 step) */}
              {!readOnly && (
                <>
                  <button
                    type="button"
                    data-testid={`${testIdPrefix}-score-${leftScore}`}
                    onMouseEnter={() => setHoverScore(leftScore)}
                    onClick={(e) => {
                      e.stopPropagation()
                      handleSelect(leftScore)
                    }}
                    title={`${leftScore} 分`}
                    className="absolute inset-y-0 left-0 w-1/2 cursor-pointer focus:outline-none"
                    aria-label={`${leftScore} 分`}
                  />
                  <button
                    type="button"
                    data-testid={`${testIdPrefix}-score-${rightScore}`}
                    onMouseEnter={() => setHoverScore(rightScore)}
                    onClick={(e) => {
                      e.stopPropagation()
                      handleSelect(rightScore)
                    }}
                    title={`${rightScore} 分`}
                    className="absolute inset-y-0 right-0 w-1/2 cursor-pointer focus:outline-none"
                    aria-label={`${rightScore} 分`}
                  />
                </>
              )}
            </div>
          )
        })}
      </div>

      {showScore && (
        <span className="text-[11px] font-mono text-muted-foreground ml-1">
          {displayValue > 0 ? `${displayValue}/10` : '未评分'}
        </span>
      )}
    </div>
  )
}
