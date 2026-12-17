import React, { useEffect, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { formatDateParts, type DateDividerLevel } from '../../utils/box-timestamp'

export interface DateDividerEditConfirmPayload {
  level: DateDividerLevel
  date: string
  syncBoxes: boolean
  clearTime: boolean
}

export interface DateDividerEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialLevel: DateDividerLevel
  initialDate: string
  affectedBoxCount: number
  onConfirm: (payload: DateDividerEditConfirmPayload) => void
  onDelete: () => void
}

function adaptDateToLevel(currentDate: string, nextLevel: DateDividerLevel): string {
  const parts = formatDateParts(Date.now())
  const trimmed = currentDate.trim()
  const fullMatch = trimmed.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/)
  const year = fullMatch?.[1] || parts.year
  const month = (fullMatch?.[2] || parts.month).padStart(2, '0')
  const day = (fullMatch?.[3] || parts.day).padStart(2, '0')

  if (nextLevel === 'year') return year
  if (nextLevel === 'month') return `${year}-${month}`
  return `${year}-${month}-${day}`
}

export const DateDividerEditDialog: React.FC<DateDividerEditDialogProps> = ({
  open,
  onOpenChange,
  initialLevel,
  initialDate,
  affectedBoxCount,
  onConfirm,
  onDelete,
}) => {
  const [level, setLevel] = useState<DateDividerLevel>(initialLevel)
  const [date, setDate] = useState<string>(initialDate)
  const [syncBoxes, setSyncBoxes] = useState<boolean>(true)
  const [clearTime, setClearTime] = useState<boolean>(true)

  useEffect(() => {
    if (open) {
      setLevel(initialLevel)
      setDate(adaptDateToLevel(initialDate, initialLevel))
      setSyncBoxes(true)
      setClearTime(true)
    }
  }, [open, initialLevel, initialDate])

  const handleLevelChange = (nextLevel: DateDividerLevel) => {
    setLevel(nextLevel)
    setDate((prev) => adaptDateToLevel(prev, nextLevel))
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const normalizedDate = adaptDateToLevel(date, level)
    onConfirm({
      level,
      date: normalizedDate,
      syncBoxes: affectedBoxCount > 0 ? syncBoxes : false,
      clearTime,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>编辑日期分割线</DialogTitle>
          <DialogDescription>
            修改分割线层级或日期；可选择是否同步更新下方盒子的时间戳。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label>层级</Label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: 'year', label: '年 (-YYYY-)' },
                  { value: 'month', label: '月 (-MM-)' },
                  { value: 'day', label: '日 (-DD-)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleLevelChange(opt.value)}
                  className={`px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                    level === opt.value
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-border hover:bg-accent text-foreground'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="date-divider-input">日期</Label>
            {level === 'year' && (
              <Input
                id="date-divider-input"
                type="number"
                min={1900}
                max={9999}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                placeholder="YYYY，例如 2026"
                required
              />
            )}
            {level === 'month' && (
              <Input
                id="date-divider-input"
                type="month"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            )}
            {level === 'day' && (
              <Input
                id="date-divider-input"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            )}
          </div>

          {affectedBoxCount > 0 && (
            <div className="rounded-lg border border-border/70 bg-muted/30 p-3 space-y-2.5">
              <label className="flex items-start gap-2 cursor-pointer text-xs leading-snug">
                <input
                  type="checkbox"
                  checked={syncBoxes}
                  onChange={(e) => setSyncBoxes(e.target.checked)}
                  className="mt-0.5 rounded border-border"
                />
                <span>
                  同步更新下方 <strong>{affectedBoxCount}</strong> 个盒子的日期（保留原创建时间戳，标记为已修改）
                </span>
              </label>

              <label
                className={`flex items-start gap-2 pl-5 text-xs leading-snug ${
                  syncBoxes ? 'cursor-pointer text-muted-foreground' : 'opacity-50 cursor-not-allowed text-muted-foreground'
                }`}
              >
                <input
                  type="checkbox"
                  checked={clearTime}
                  disabled={!syncBoxes}
                  onChange={(e) => setClearTime(e.target.checked)}
                  className="mt-0.5 rounded border-border"
                />
                <span>不保留时分 (hh:mm 留空，适配补录/导入日记)</span>
              </label>
            </div>
          )}

          <DialogFooter className="flex items-center justify-between sm:justify-between gap-2 pt-2">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={onDelete}
            >
              删除分割线
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button type="submit" size="sm">
                保存
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
