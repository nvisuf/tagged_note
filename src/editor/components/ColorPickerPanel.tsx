import React, { useEffect, useRef, useState } from 'react'
import { Pipette, RotateCcw } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import {
  formatCssColor,
  formatHex,
  hsvaToRgba,
  normalizeColorKey,
  parseColor,
  rgbaToHsva,
  roundAlpha,
  SURFACE_COLOR_PRESETS,
  TEXT_COLOR_PRESETS,
  type HsvaColor,
  type RgbaColor,
} from '../../utils/color'

export type ColorPickerCommitSource = 'swatch' | 'clear' | 'picker' | 'input' | 'eyedropper'

export interface ColorPickerPanelProps {
  value: string | null
  onChange: (color: string | null) => void
  onCommit?: (color: string | null, meta?: { source: ColorPickerCommitSource }) => void
  presetVariant?: 'text' | 'surface'
  clearLabel?: string
  title?: string
}

function defaultHsva(variant: 'text' | 'surface'): HsvaColor {
  return {
    h: 217,
    s: 75,
    v: 90,
    a: variant === 'text' ? 1 : 0.25,
  }
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function supportsEyeDropper(): boolean {
  return typeof window !== 'undefined' && 'EyeDropper' in window
}

export const ColorPickerPanel: React.FC<ColorPickerPanelProps> = ({
  value,
  onChange,
  onCommit,
  presetVariant = 'text',
  clearLabel = '恢复默认',
  title,
}) => {
  const recentColors = useAppStore((s) => s.recentColors)
  const addRecentColor = useAppStore((s) => s.addRecentColor)

  const initialRgba = parseColor(value)
  const [hsva, setHsva] = useState<HsvaColor>(() =>
    initialRgba ? rgbaToHsva(initialRgba) : defaultHsva(presetVariant)
  )
  const [hexInput, setHexInput] = useState<string>(() =>
    formatHex(initialRgba ?? hsvaToRgba(defaultHsva(presetVariant)))
  )
  const [isEditingHex, setIsEditingHex] = useState(false)

  const lastEmittedKeyRef = useRef<string | null>(normalizeColorKey(value))
  const latestCssRef = useRef<string | null>(value)
  const hsvaRef = useRef<HsvaColor>(hsva)
  hsvaRef.current = hsva

  const svPadRef = useRef<HTMLDivElement | null>(null)
  const hueBarRef = useRef<HTMLDivElement | null>(null)
  const alphaBarRef = useRef<HTMLDivElement | null>(null)
  const activeDragRef = useRef<'sv' | 'hue' | 'alpha' | null>(null)

  useEffect(() => {
    const incomingKey = normalizeColorKey(value)
    if (incomingKey === lastEmittedKeyRef.current) return
    lastEmittedKeyRef.current = incomingKey
    latestCssRef.current = value
    if (value) {
      const parsed = parseColor(value)
      if (parsed) {
        const nextHsva = rgbaToHsva(parsed)
        setHsva(nextHsva)
        if (!isEditingHex) {
          setHexInput(formatHex(parsed))
        }
      }
    } else if (!isEditingHex) {
      const fallback = defaultHsva(presetVariant)
      setHsva(fallback)
      setHexInput(formatHex(hsvaToRgba(fallback)))
    }
  }, [value, presetVariant, isEditingHex])

  const currentRgba: RgbaColor = hsvaToRgba(hsva)
  const currentKey = normalizeColorKey(value)
  const presets = presetVariant === 'text' ? TEXT_COLOR_PRESETS : SURFACE_COLOR_PRESETS

  const emitHsva = (next: HsvaColor, options?: { syncHex?: boolean }) => {
    setHsva(next)
    hsvaRef.current = next
    const rgba = hsvaToRgba(next)
    const css = formatCssColor(rgba)
    lastEmittedKeyRef.current = normalizeColorKey(css)
    latestCssRef.current = css
    if (options?.syncHex !== false) {
      setHexInput(formatHex(rgba))
    }
    onChange(css)
    return css
  }

  const commitColor = (color: string, source: ColorPickerCommitSource) => {
    const parsed = parseColor(color)
    if (!parsed) return
    const css = formatCssColor(parsed)
    const nextHsva = rgbaToHsva(parsed)
    setHsva(nextHsva)
    hsvaRef.current = nextHsva
    setHexInput(formatHex(parsed))
    lastEmittedKeyRef.current = normalizeColorKey(css)
    latestCssRef.current = css
    addRecentColor(css)
    onChange(css)
    onCommit?.(css, { source })
  }

  const handleClear = () => {
    lastEmittedKeyRef.current = null
    latestCssRef.current = null
    onChange(null)
    onCommit?.(null, { source: 'clear' })
  }

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const el = svPadRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const s = clamp((clientX - rect.left) / rect.width, 0, 1) * 100
    const v = (1 - clamp((clientY - rect.top) / rect.height, 0, 1)) * 100
    return emitHsva({ ...hsvaRef.current, s, v })
  }

  const updateHueFromPointer = (clientX: number) => {
    const el = hueBarRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return null
    const h = clamp((clientX - rect.left) / rect.width, 0, 1) * 360
    return emitHsva({ ...hsvaRef.current, h })
  }

  const updateAlphaFromPointer = (clientX: number) => {
    const el = alphaBarRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return null
    const a = roundAlpha(clamp((clientX - rect.left) / rect.width, 0, 1))
    return emitHsva({ ...hsvaRef.current, a })
  }

  const handlePointerDown = (
    kind: 'sv' | 'hue' | 'alpha',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    activeDragRef.current = kind
    e.currentTarget.setPointerCapture?.(e.pointerId)
    if (kind === 'sv') updateSvFromPointer(e.clientX, e.clientY)
    else if (kind === 'hue') updateHueFromPointer(e.clientX)
    else updateAlphaFromPointer(e.clientX)
  }

  const handlePointerMove = (
    kind: 'sv' | 'hue' | 'alpha',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (activeDragRef.current !== kind) return
    e.preventDefault()
    if (kind === 'sv') updateSvFromPointer(e.clientX, e.clientY)
    else if (kind === 'hue') updateHueFromPointer(e.clientX)
    else updateAlphaFromPointer(e.clientX)
  }

  const handlePointerUp = (
    kind: 'sv' | 'hue' | 'alpha',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (activeDragRef.current !== kind) return
    e.stopPropagation()
    activeDragRef.current = null
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId)
    } catch {
      // Ignore if pointer capture was not active
    }
    const css = latestCssRef.current ?? formatCssColor(hsvaToRgba(hsvaRef.current))
    addRecentColor(css)
    onCommit?.(css, { source: 'picker' })
  }

  const handleHexChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value
    setHexInput(raw)
    const parsed = parseColor(raw)
    if (parsed) {
      const nextHsva = rgbaToHsva(parsed)
      setHsva(nextHsva)
      hsvaRef.current = nextHsva
      const css = formatCssColor(parsed)
      lastEmittedKeyRef.current = normalizeColorKey(css)
      latestCssRef.current = css
      onChange(css)
    }
  }

  const commitHexInput = () => {
    setIsEditingHex(false)
    const parsed = parseColor(hexInput)
    if (parsed) {
      const css = formatCssColor(parsed)
      commitColor(css, 'input')
    } else {
      setHexInput(formatHex(hsvaToRgba(hsvaRef.current)))
    }
  }

  const handleChannelChange = (channel: 'r' | 'g' | 'b' | 'a', raw: string) => {
    if (raw.trim() === '') return
    const num = Number(raw)
    if (!Number.isFinite(num)) return
    const base = hsvaToRgba(hsvaRef.current)
    const nextRgba: RgbaColor =
      channel === 'a'
        ? { ...base, a: roundAlpha(clamp(num, 0, 100) / 100) }
        : { ...base, [channel]: Math.round(clamp(num, 0, 255)) }
    const nextHsva = rgbaToHsva(nextRgba)
    // Preserve hue when dragging/typing into greyscale
    if (nextHsva.s === 0) {
      nextHsva.h = hsvaRef.current.h
    }
    emitHsva(nextHsva)
  }

  const commitChannelInput = () => {
    const css = formatCssColor(hsvaToRgba(hsvaRef.current))
    addRecentColor(css)
    onCommit?.(css, { source: 'input' })
  }

  const handleEyeDropper = async () => {
    if (!supportsEyeDropper()) return
    try {
      const EyeDropperCtor = (window as unknown as { EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper
      const result = await new EyeDropperCtor().open()
      const parsed = parseColor(result?.sRGBHex)
      if (!parsed) return
      const nextAlpha = presetVariant === 'text' ? 1 : hsvaRef.current.a
      const css = formatCssColor({ ...parsed, a: nextAlpha })
      commitColor(css, 'eyedropper')
    } catch {
      // User cancelled eyedropper
    }
  }

  const alphaPercent = Math.round(currentRgba.a * 100)
  const opaqueRgb = `rgb(${currentRgba.r}, ${currentRgba.g}, ${currentRgba.b})`

  return (
    <div
      className="w-56 space-y-2.5 text-xs select-none"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') e.stopPropagation()
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header: Preview + Title + Clear */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className="color-checkerboard relative w-5 h-5 rounded border border-border overflow-hidden shrink-0"
            title={value ?? '默认颜色'}
          >
            {value ? (
              <span className="absolute inset-0" style={{ backgroundColor: value }} />
            ) : (
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="block w-full h-px bg-destructive/80 -rotate-45" />
              </span>
            )}
          </div>
          <span className="text-[11px] font-medium text-muted-foreground truncate">
            {title ?? (value ? value : '默认')}
          </span>
        </div>

        <button
          type="button"
          data-testid="color-picker-clear-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleClear}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground transition-colors shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
          <span>{clearLabel}</span>
        </button>
      </div>

      {/* Recent Colors */}
      {recentColors.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-medium text-muted-foreground">最近使用</div>
          <div className="flex flex-wrap gap-1.5">
            {recentColors.map((color) => {
              const active = normalizeColorKey(color) === currentKey
              return (
                <button
                  key={normalizeColorKey(color) ?? color}
                  type="button"
                  data-testid="color-picker-recent-swatch"
                  title={color}
                  aria-label={color}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => commitColor(color, 'swatch')}
                  className={`color-checkerboard relative w-5 h-5 rounded overflow-hidden border transition-transform hover:scale-110 ${
                    active ? 'ring-2 ring-primary ring-offset-1 ring-offset-popover border-primary' : 'border-border/80'
                  }`}
                >
                  <span className="absolute inset-0" style={{ backgroundColor: color }} />
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Quick Presets */}
      <div className="space-y-1">
        <div className="text-[10px] font-medium text-muted-foreground">常用</div>
        <div className="grid grid-cols-5 gap-1.5">
          {presets.map((preset) => {
            const active = normalizeColorKey(preset) === currentKey
            return (
              <button
                key={preset}
                type="button"
                data-testid="color-picker-preset-swatch"
                title={preset}
                aria-label={preset}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commitColor(preset, 'swatch')}
                className={`color-checkerboard relative h-5 w-full rounded overflow-hidden border transition-transform hover:scale-105 ${
                  active ? 'ring-2 ring-primary ring-offset-1 ring-offset-popover border-primary' : 'border-border/80'
                }`}
              >
                <span className="absolute inset-0" style={{ backgroundColor: preset }} />
              </button>
            )
          })}
        </div>
      </div>

      {/* 2D SV Pad */}
      <div
        ref={svPadRef}
        data-testid="color-picker-sv-pad"
        onPointerDown={(e) => handlePointerDown('sv', e)}
        onPointerMove={(e) => handlePointerMove('sv', e)}
        onPointerUp={(e) => handlePointerUp('sv', e)}
        onPointerCancel={(e) => handlePointerUp('sv', e)}
        className="relative h-32 w-full rounded cursor-crosshair select-none touch-none border border-border/60 overflow-hidden"
        style={{ backgroundColor: `hsl(${hsva.h}, 100%, 50%)` }}
      >
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: 'linear-gradient(to right, #ffffff, rgba(255,255,255,0))' }}
        />
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: 'linear-gradient(to top, #000000, rgba(0,0,0,0))' }}
        />
        <span
          className="pointer-events-none absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
          style={{
            left: `${hsva.s}%`,
            top: `${100 - hsva.v}%`,
            backgroundColor: opaqueRgb,
          }}
        />
      </div>

      {/* Hue Slider */}
      <div
        ref={hueBarRef}
        data-testid="color-picker-hue-bar"
        onPointerDown={(e) => handlePointerDown('hue', e)}
        onPointerMove={(e) => handlePointerMove('hue', e)}
        onPointerUp={(e) => handlePointerUp('hue', e)}
        onPointerCancel={(e) => handlePointerUp('hue', e)}
        className="relative h-3 w-full rounded-full cursor-pointer select-none touch-none border border-border/60"
        style={{
          background:
            'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
        }}
      >
        <span
          className="pointer-events-none absolute top-1/2 w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
          style={{
            left: `${(hsva.h / 360) * 100}%`,
            backgroundColor: `hsl(${hsva.h}, 100%, 50%)`,
          }}
        />
      </div>

      {/* Alpha Slider */}
      <div
        ref={alphaBarRef}
        data-testid="color-picker-alpha-bar"
        onPointerDown={(e) => handlePointerDown('alpha', e)}
        onPointerMove={(e) => handlePointerMove('alpha', e)}
        onPointerUp={(e) => handlePointerUp('alpha', e)}
        onPointerCancel={(e) => handlePointerUp('alpha', e)}
        className="color-checkerboard relative h-3 w-full rounded-full cursor-pointer select-none touch-none border border-border/60 overflow-visible"
      >
        <div
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{
            background: `linear-gradient(to right, rgba(${currentRgba.r}, ${currentRgba.g}, ${currentRgba.b}, 0), rgba(${currentRgba.r}, ${currentRgba.g}, ${currentRgba.b}, 1))`,
          }}
        />
        <span
          className="pointer-events-none absolute top-1/2 w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
          style={{
            left: `${currentRgba.a * 100}%`,
            backgroundColor: formatCssColor(currentRgba),
          }}
        />
      </div>

      {/* HEX + EyeDropper */}
      <div className="flex items-center gap-1.5">
        <label className="text-[10px] font-medium text-muted-foreground shrink-0">HEX</label>
        <input
          type="text"
          data-testid="color-picker-hex-input"
          aria-label="HEX"
          value={hexInput}
          onFocus={() => setIsEditingHex(true)}
          onChange={handleHexChange}
          onBlur={commitHexInput}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commitHexInput()
            }
          }}
          className="flex-1 min-w-0 h-6 px-1.5 rounded border border-border bg-background font-mono text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />
        {supportsEyeDropper() && (
          <button
            type="button"
            title="吸管取色"
            aria-label="吸管取色"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleEyeDropper()}
            className="h-6 w-6 shrink-0 inline-flex items-center justify-center rounded border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          >
            <Pipette className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* R / G / B / A% Inputs */}
      <div className="grid grid-cols-4 gap-1">
        {(
          [
            { key: 'r', label: 'R', value: currentRgba.r, max: 255 },
            { key: 'g', label: 'G', value: currentRgba.g, max: 255 },
            { key: 'b', label: 'B', value: currentRgba.b, max: 255 },
            { key: 'a', label: 'A%', value: alphaPercent, max: 100 },
          ] as const
        ).map(({ key, label, value: channelVal, max }) => (
          <label key={key} className="flex flex-col gap-0.5">
            <input
              type="number"
              data-testid={`color-picker-${key}-input`}
              aria-label={label}
              min={0}
              max={max}
              value={channelVal}
              onChange={(e) => handleChannelChange(key, e.target.value)}
              onBlur={commitChannelInput}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commitChannelInput()
                }
              }}
              className="w-full h-6 px-1 rounded border border-border bg-background font-mono text-[11px] text-center text-foreground focus:outline-none focus:ring-1 focus:ring-ring [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
            <span className="text-[9px] text-center text-muted-foreground font-medium">
              {label}
            </span>
          </label>
        ))}
      </div>
    </div>
  )
}
