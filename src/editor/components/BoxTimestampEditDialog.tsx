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
import {
  formatDateParts,
  formatDateTime,
  getEffectiveBoxTimestamp,
  type TimestampSource,
} from '../../utils/box-timestamp'

export interface BoxTimestampEditConfirmPayload {
  date: string
  clearTime: boolean
  time?: string
  moveToDate: boolean
}

export interface BoxTimestampEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  createdAt?: number | null
  customCreatedAt?: number | null
  customCreatedAtHasTime?: boolean
  timestampSource?: TimestampSource
  isTopLevel: boolean
  onConfirm: (payload: BoxTimestampEditConfirmPayload) => void
  onResetToSystem: () => void
}

function formatTimeHHMM(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export const BoxTimestampEditDialog: React.FC<BoxTimestampEditDialogProps> = ({
  open,
  onOpenChange,
  createdAt,
  customCreatedAt,
  customCreatedAtHasTime,
  timestampSource,
  isTopLevel,
  onConfirm,
  onResetToSystem,
}) => {
  const [date, setDate] = useState<string>('')
  const [clearTime, setClearTime] = useState<boolean>(false)
  const [time, setTime] = useState<string>('00:00')
  const [moveToDate, setMoveToDate] = useState<boolean>(false)

  useEffect(() => {
    if (open) {
      const effectiveTs =
        getEffectiveBoxTimestamp({ createdAt, customCreatedAt }) ?? Date.now()
      setDate(formatDateParts(effectiveTs).fullDate)
      setClearTime(customCreatedAtHasTime === false)
      setTime(formatTimeHHMM(effectiveTs))
      setMoveToDate(false)
    }
  }, [open, createdAt, customCreatedAt, customCreatedAtHasTime])

  const canReset =
    (typeof customCreatedAt === 'number' && Number.isFinite(customCreatedAt)) ||
    timestampSource === 'manual' ||
    timestampSource === 'imported'

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!date) return
    onConfirm({
      date,
      clearTime,
      time: clearTime ? undefined : time,
      moveToDate: isTopLevel ? moveToDate : false,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>修改盒子时间</DialogTitle>
          <DialogDescription>
            修改盒子的展示/归档日期；系统原始创建时间会继续保留以便随时恢复。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground font-mono">
            系统创建时间: {formatDateTime(createdAt)}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="box-ts-date-input">日期</Label>
            <Input
              id="box-ts-date-input"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2 cursor-pointer text-xs">
              <input
                type="checkbox"
                checked={clearTime}
                onChange={(e) => setClearTime(e.target.checked)}
                className="rounded border-border"
              />
              <span>不保留时分 (hh:mm 留空)</span>
            </label>

            {!clearTime && (
              <div className="space-y-1.5 pl-5">
                <Label htmlFor="box-ts-time-input" className="text-xs">
                  时分
                </Label>
                <Input
                  id="box-ts-time-input"
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className="w-36"
                  required
                />
              </div>
            )}
          </div>

          {isTopLevel ? (
            <div className="rounded-lg border border-border/70 bg-muted/30 p-3">
              <label className="flex items-start gap-2 cursor-pointer text-xs leading-snug">
                <input
                  type="checkbox"
                  checked={moveToDate}
                  onChange={(e) => setMoveToDate(e.target.checked)}
                  className="mt-0.5 rounded border-border"
                />
                <span>
                  同时将此盒子移动到修改后的日期位置（无对应日期线则自动新建，不生成空占位盒）
                </span>
              </label>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              嵌套盒子跟随父盒子位置，仅修改时间戳。
            </p>
          )}

          <DialogFooter className="flex items-center justify-between sm:justify-between gap-2 pt-2">
            <div>
              {canReset && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onResetToSystem}
                >
                  恢复系统生成时间
                </Button>
              )}
            </div>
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
