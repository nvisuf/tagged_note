export interface RgbaColor {
  r: number
  g: number
  b: number
  a: number
}

export interface HsvaColor {
  h: number
  s: number
  v: number
  a: number
}

export const TEXT_COLOR_PRESETS: readonly string[] = [
  '#64748b',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#3b82f6',
  '#6366f1',
  '#a855f7',
  '#ec4899',
]

export const SURFACE_COLOR_PRESETS: readonly string[] = [
  'rgba(148, 163, 184, 0.22)',
  'rgba(239, 68, 68, 0.22)',
  'rgba(249, 115, 22, 0.22)',
  'rgba(234, 179, 8, 0.24)',
  'rgba(34, 197, 94, 0.22)',
  'rgba(20, 184, 166, 0.22)',
  'rgba(59, 130, 246, 0.22)',
  'rgba(99, 102, 241, 0.22)',
  'rgba(168, 85, 247, 0.22)',
  'rgba(236, 72, 153, 0.22)',
]

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function clampByte(value: number): number {
  return Math.round(clamp(value, 0, 255))
}

function toHexByte(value: number): string {
  return clampByte(value).toString(16).padStart(2, '0')
}

export function roundAlpha(a: number): number {
  if (!Number.isFinite(a)) return 1
  return Math.round(clamp(a, 0, 1) * 100) / 100
}

function parseRgbChannel(token: string): number | null {
  const trimmed = token.trim()
  if (!trimmed) return null
  if (trimmed.endsWith('%')) {
    const pct = Number(trimmed.slice(0, -1))
    if (!Number.isFinite(pct)) return null
    return clampByte((pct / 100) * 255)
  }
  const num = Number(trimmed)
  if (!Number.isFinite(num)) return null
  return clampByte(num)
}

function parseAlphaChannel(token: string): number | null {
  const trimmed = token.trim()
  if (!trimmed) return null
  if (trimmed.endsWith('%')) {
    const pct = Number(trimmed.slice(0, -1))
    if (!Number.isFinite(pct)) return null
    return roundAlpha(pct / 100)
  }
  const num = Number(trimmed)
  if (!Number.isFinite(num)) return null
  return roundAlpha(num)
}

export function parseColor(input: string | null | undefined): RgbaColor | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  if (!trimmed) return null

  // Hex (#RGB, #RGBA, #RRGGBB, #RRGGBBAA with or without leading #)
  const hexMatch = trimmed.match(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/)
  if (hexMatch) {
    const hex = hexMatch[1]
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16)
      const g = parseInt(hex[1] + hex[1], 16)
      const b = parseInt(hex[2] + hex[2], 16)
      const a = hex.length === 4 ? roundAlpha(parseInt(hex[3] + hex[3], 16) / 255) : 1
      return { r, g, b, a }
    }
    const r = parseInt(hex.slice(0, 2), 16)
    const g = parseInt(hex.slice(2, 4), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    const a = hex.length === 8 ? roundAlpha(parseInt(hex.slice(6, 8), 16) / 255) : 1
    return { r, g, b, a }
  }

  // Functional rgb(...) / rgba(...) — supports comma syntax and CSS4 space/slash syntax
  const funcMatch = trimmed.match(/^rgba?\(([^)]+)\)$/i)
  if (!funcMatch) return null
  const inner = funcMatch[1].trim()
  if (!inner) return null

  if (inner.includes(',')) {
    const parts = inner.split(',').map((p) => p.trim())
    if (parts.length !== 3 && parts.length !== 4) return null
    const r = parseRgbChannel(parts[0])
    const g = parseRgbChannel(parts[1])
    const b = parseRgbChannel(parts[2])
    const a = parts.length === 4 ? parseAlphaChannel(parts[3]) : 1
    if (r === null || g === null || b === null || a === null) return null
    return { r, g, b, a }
  }

  const slashParts = inner.split('/')
  if (slashParts.length > 2) return null
  const rgbTokens = slashParts[0].trim().split(/\s+/).filter(Boolean)
  if (rgbTokens.length !== 3) return null
  const r = parseRgbChannel(rgbTokens[0])
  const g = parseRgbChannel(rgbTokens[1])
  const b = parseRgbChannel(rgbTokens[2])
  const a = slashParts.length === 2 ? parseAlphaChannel(slashParts[1]) : 1
  if (r === null || g === null || b === null || a === null) return null
  return { r, g, b, a }
}

export function formatCssColor(rgba: RgbaColor): string {
  const r = clampByte(rgba.r)
  const g = clampByte(rgba.g)
  const b = clampByte(rgba.b)
  const a = roundAlpha(rgba.a)
  if (a >= 1) {
    return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
  }
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

export function formatHex(rgba: RgbaColor): string {
  const r = clampByte(rgba.r)
  const g = clampByte(rgba.g)
  const b = clampByte(rgba.b)
  const a = roundAlpha(rgba.a)
  const base = `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`.toUpperCase()
  if (a >= 1) return base
  return `${base}${toHexByte(a * 255).toUpperCase()}`
}

export function normalizeColorKey(input: string | null | undefined): string | null {
  const parsed = parseColor(input)
  if (!parsed) return null
  return `rgba(${parsed.r},${parsed.g},${parsed.b},${roundAlpha(parsed.a)})`
}

export function rgbaToHsva(rgba: RgbaColor): HsvaColor {
  const r = clampByte(rgba.r) / 255
  const g = clampByte(rgba.g) / 255
  const b = clampByte(rgba.b) / 255
  const a = roundAlpha(rgba.a)

  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min

  let h = 0
  if (delta > 0) {
    if (max === r) {
      h = 60 * (((g - b) / delta) % 6)
    } else if (max === g) {
      h = 60 * ((b - r) / delta + 2)
    } else {
      h = 60 * ((r - g) / delta + 4)
    }
    if (h < 0) h += 360
  }

  const s = max === 0 ? 0 : (delta / max) * 100
  const v = max * 100

  return {
    h: Math.round(h * 10) / 10,
    s: Math.round(s * 10) / 10,
    v: Math.round(v * 10) / 10,
    a,
  }
}

export function hsvaToRgba(hsva: HsvaColor): RgbaColor {
  const h = ((hsva.h % 360) + 360) % 360
  const s = clamp(hsva.s, 0, 100) / 100
  const v = clamp(hsva.v, 0, 100) / 100
  const a = roundAlpha(hsva.a)

  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c

  let r1 = 0
  let g1 = 0
  let b1 = 0

  if (h < 60) {
    r1 = c; g1 = x; b1 = 0
  } else if (h < 120) {
    r1 = x; g1 = c; b1 = 0
  } else if (h < 180) {
    r1 = 0; g1 = c; b1 = x
  } else if (h < 240) {
    r1 = 0; g1 = x; b1 = c
  } else if (h < 300) {
    r1 = x; g1 = 0; b1 = c
  } else {
    r1 = c; g1 = 0; b1 = x
  }

  return {
    r: clampByte((r1 + m) * 255),
    g: clampByte((g1 + m) * 255),
    b: clampByte((b1 + m) * 255),
    a,
  }
}
