import { describe, expect, it } from 'vitest'
import {
  formatCssColor,
  formatHex,
  hsvaToRgba,
  normalizeColorKey,
  parseColor,
  rgbaToHsva,
  roundAlpha,
} from './color'

describe('color utilities', () => {
  it('parses 3/4/6/8-digit hex strings with or without leading #', () => {
    expect(parseColor('#f0a')).toEqual({ r: 255, g: 0, b: 170, a: 1 })
    expect(parseColor('0f08')).toEqual({ r: 0, g: 255, b: 0, a: 0.53 })
    expect(parseColor('#3b82f6')).toEqual({ r: 59, g: 130, b: 246, a: 1 })
    expect(parseColor('#3b82f680')).toEqual({ r: 59, g: 130, b: 246, a: 0.5 })
  })

  it('parses rgb/rgba comma and CSS4 space/slash syntax', () => {
    expect(parseColor('rgb(255, 128, 0)')).toEqual({ r: 255, g: 128, b: 0, a: 1 })
    expect(parseColor('rgba(255, 0, 128, 0.25)')).toEqual({ r: 255, g: 0, b: 128, a: 0.25 })
    expect(parseColor('rgb(255 0 128 / 50%)')).toEqual({ r: 255, g: 0, b: 128, a: 0.5 })
    expect(parseColor('rgba(300 -10 128 / 1.5)')).toEqual({ r: 255, g: 0, b: 128, a: 1 })
  })

  it('returns null on invalid strings', () => {
    expect(parseColor('')).toBeNull()
    expect(parseColor(null)).toBeNull()
    expect(parseColor('not-a-color')).toBeNull()
    expect(parseColor('#12')).toBeNull()
    expect(parseColor('rgba(1, 2)')).toBeNull()
  })

  it('formats css color and hex according to alpha', () => {
    expect(formatCssColor({ r: 59, g: 130, b: 246, a: 1 })).toBe('#3b82f6')
    expect(formatCssColor({ r: 59, g: 130, b: 246, a: 0.224 })).toBe('rgba(59, 130, 246, 0.22)')
    expect(formatHex({ r: 59, g: 130, b: 246, a: 1 })).toBe('#3B82F6')
    expect(formatHex({ r: 59, g: 130, b: 246, a: 0.5 })).toBe('#3B82F680')
    expect(roundAlpha(1.2)).toBe(1)
    expect(roundAlpha(-0.4)).toBe(0)
  })

  it('normalizes equivalent opaque formats to the same deduplication key', () => {
    const k1 = normalizeColorKey('#ff0000')
    const k2 = normalizeColorKey('rgb(255, 0, 0)')
    const k3 = normalizeColorKey('rgba(255, 0, 0, 1)')
    expect(k1).toBe('rgba(255,0,0,1)')
    expect(k2).toBe(k1)
    expect(k3).toBe(k1)
    expect(normalizeColorKey('rgba(255, 0, 0, 0.5)')).toBe('rgba(255,0,0,0.5)')
  })

  it('round-trips rgba <-> hsva within 1 channel unit', () => {
    const samples = [
      { r: 239, g: 68, b: 68, a: 1 },
      { r: 59, g: 130, b: 246, a: 0.22 },
      { r: 34, g: 197, b: 94, a: 0.75 },
      { r: 0, g: 0, b: 0, a: 0.5 },
      { r: 255, g: 255, b: 255, a: 1 },
    ]
    for (const s of samples) {
      const roundTripped = hsvaToRgba(rgbaToHsva(s))
      expect(Math.abs(roundTripped.r - s.r)).toBeLessThanOrEqual(1)
      expect(Math.abs(roundTripped.g - s.g)).toBeLessThanOrEqual(1)
      expect(Math.abs(roundTripped.b - s.b)).toBeLessThanOrEqual(1)
      expect(roundTripped.a).toBe(s.a)
    }
  })
})
