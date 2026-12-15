export type TimestampSource = 'auto' | 'manual' | 'imported'
export type DateDividerLevel = 'year' | 'month' | 'day'

export interface BoxTimestampAttrs {
  createdAt?: number | null
  updatedAt?: number | null
  customCreatedAt?: number | null
  customCreatedAtHasTime?: boolean
  timestampSource?: TimestampSource
}

export interface DateParts {
  year: string
  month: string
  day: string
  yearMonth: string
  fullDate: string
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function getEffectiveBoxTimestamp(attrs: BoxTimestampAttrs): number | null {
  if (typeof attrs.customCreatedAt === 'number' && Number.isFinite(attrs.customCreatedAt)) {
    return attrs.customCreatedAt
  }
  if (typeof attrs.createdAt === 'number' && Number.isFinite(attrs.createdAt)) {
    return attrs.createdAt
  }
  return null
}

export function formatDateParts(ts: number): DateParts {
  const d = new Date(ts)
  const year = String(d.getFullYear())
  const month = pad2(d.getMonth() + 1)
  const day = pad2(d.getDate())
  return {
    year,
    month,
    day,
    yearMonth: `${year}-${month}`,
    fullDate: `${year}-${month}-${day}`,
  }
}

export function formatDateOnly(ts: number | undefined | null): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return '----/--/--'
  const { year, month, day } = formatDateParts(ts)
  return `${year}-${month}-${day}`
}

export function formatDateTime(ts: number | undefined | null): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return '----/--/-- --:--:--'
  const d = new Date(ts)
  const yyyy = d.getFullYear()
  const mm = pad2(d.getMonth() + 1)
  const dd = pad2(d.getDate())
  const hh = pad2(d.getHours())
  const mi = pad2(d.getMinutes())
  const ss = pad2(d.getSeconds())
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`
}

/**
 * Apply a new year / year-month / year-month-day string onto an optional base timestamp.
 * Preserves finer-grained date segments (month/day) clamped to the target month's length,
 * and preserves or clears HH:mm:ss depending on `preserveTime`.
 */
export function applyDateToTimestamp(
  baseTs: number | null | undefined,
  level: DateDividerLevel,
  newDateStr: string,
  preserveTime: boolean
): number {
  const hasBase = typeof baseTs === 'number' && Number.isFinite(baseTs)
  const baseDate = hasBase ? new Date(baseTs) : new Date()

  let year = baseDate.getFullYear()
  let monthIndex = hasBase ? baseDate.getMonth() : 0 // 0-indexed
  let day = hasBase ? baseDate.getDate() : 1

  const trimmed = newDateStr.trim()
  if (level === 'year') {
    const parsedYear = Number.parseInt(trimmed.slice(0, 4), 10)
    if (Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 9999) {
      year = parsedYear
    }
  } else if (level === 'month') {
    const match = trimmed.match(/^(\d{4})-(\d{1,2})/)
    if (match) {
      year = Number.parseInt(match[1], 10)
      monthIndex = Math.min(11, Math.max(0, Number.parseInt(match[2], 10) - 1))
    }
  } else {
    const match = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
    if (match) {
      year = Number.parseInt(match[1], 10)
      monthIndex = Math.min(11, Math.max(0, Number.parseInt(match[2], 10) - 1))
      day = Number.parseInt(match[3], 10)
    }
  }

  const maxDayInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const clampedDay = Math.min(maxDayInMonth, Math.max(1, day))

  const hours = preserveTime && hasBase ? baseDate.getHours() : 0
  const minutes = preserveTime && hasBase ? baseDate.getMinutes() : 0
  const seconds = preserveTime && hasBase ? baseDate.getSeconds() : 0
  const ms = preserveTime && hasBase ? baseDate.getMilliseconds() : 0

  return new Date(year, monthIndex, clampedDay, hours, minutes, seconds, ms).getTime()
}

export function createImportedBoxTimestamp(dateStr: string, importedAt = Date.now()) {
  return {
    createdAt: importedAt,
    customCreatedAt: applyDateToTimestamp(null, 'day', dateStr, false),
    customCreatedAtHasTime: false,
    timestampSource: 'imported' as const,
  }
}

export function formatBoxTimestampDisplay(attrs: BoxTimestampAttrs): {
  primary: string
  secondary: string | null
} {
  const source: TimestampSource = attrs.timestampSource ?? 'auto'
  const hasTime = attrs.customCreatedAtHasTime !== false

  if (source === 'imported' && typeof attrs.customCreatedAt === 'number' && Number.isFinite(attrs.customCreatedAt)) {
    const dateLabel = hasTime ? formatDateTime(attrs.customCreatedAt) : formatDateOnly(attrs.customCreatedAt)
    return {
      primary: `日期(导入): ${dateLabel}`,
      secondary:
        typeof attrs.createdAt === 'number' && Number.isFinite(attrs.createdAt)
          ? `导入于: ${formatDateTime(attrs.createdAt)}`
          : null,
    }
  }

  if (source === 'manual' && typeof attrs.customCreatedAt === 'number' && Number.isFinite(attrs.customCreatedAt)) {
    const dateLabel = hasTime ? formatDateTime(attrs.customCreatedAt) : formatDateOnly(attrs.customCreatedAt)
    return {
      primary: `日期(已改): ${dateLabel}`,
      secondary: `原创建: ${formatDateTime(attrs.createdAt)} | 编辑: ${formatDateTime(attrs.updatedAt)}`,
    }
  }

  return {
    primary: `创建: ${formatDateTime(attrs.createdAt)} | 编辑: ${formatDateTime(attrs.updatedAt)}`,
    secondary: null,
  }
}
