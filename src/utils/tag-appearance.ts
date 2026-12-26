import type React from 'react'
import type { Tag, TagPreset } from '../types/domain'

export type AvatarFrameShape = 'circle' | 'rounded' | 'poster' | 'wide'
export type AvatarFrameSize = 'sm' | 'md' | 'lg'

export interface ImageCropConfig {
  x: number // 0..100 (50 = center)
  y: number // 0..100 (50 = center)
  zoom: number // 1..4 (1 = cover)
}

export const DEFAULT_IMAGE_CROP: ImageCropConfig = { x: 50, y: 50, zoom: 1 }

export function normalizeImageCrop(raw: unknown): ImageCropConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const x = typeof r.x === 'number' && Number.isFinite(r.x) ? r.x : NaN
  const y = typeof r.y === 'number' && Number.isFinite(r.y) ? r.y : NaN
  const zoom = typeof r.zoom === 'number' && Number.isFinite(r.zoom) ? r.zoom : NaN
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom)) return null
  return {
    x: Math.round(Math.min(100, Math.max(0, x)) * 100) / 100,
    y: Math.round(Math.min(100, Math.max(0, y)) * 100) / 100,
    zoom: Math.round(Math.min(4, Math.max(1, zoom)) * 100) / 100,
  }
}

export function getCroppedImageStyle(
  crop?: ImageCropConfig | null
): React.CSSProperties | undefined {
  const norm = normalizeImageCrop(crop)
  if (!norm) return undefined
  if (norm.x === 50 && norm.y === 50 && norm.zoom === 1) return undefined
  return {
    objectPosition: `${norm.x}% ${norm.y}%`,
    transform: norm.zoom > 1 ? `scale(${norm.zoom})` : undefined,
    transformOrigin: `${norm.x}% ${norm.y}%`,
  }
}

export interface TagInstanceUiConfig {
  shape?: AvatarFrameShape
  size?: AvatarFrameSize
  defaultIcon?: string | null
  defaultAvatarAssetId?: string | null
  defaultBadgeColor?: string | null
  avatarCrop?: ImageCropConfig | null
  bannerCrop?: ImageCropConfig | null
}

export interface TagBadgeStyleConfig {
  color?: string | null
  shape?: AvatarFrameShape | null
  size?: AvatarFrameSize | null
  avatarCrop?: ImageCropConfig | null
  bannerCrop?: ImageCropConfig | null
}

export interface EffectiveEntityAppearance {
  shape: AvatarFrameShape
  size: AvatarFrameSize
  avatarAssetId: string | null
  avatarCrop: ImageCropConfig | null
  bannerAssetId: string | null
  bannerCrop: ImageCropConfig | null
  icon: string
  badgeColor: string | null
  inheritedAvatar: boolean
  inheritedBanner: boolean
  inheritedIcon: boolean
  inheritedBadgeColor: boolean
  inheritedShape: boolean
  inheritedSize: boolean
  inheritedFromTypeTag: Tag | null
  inheritedFromLabel: string | null
  ownIcon: string | null
  ownShape: AvatarFrameShape | null
  ownSize: AvatarFrameSize | null
  ownBadgeColor: string | null
}

const VALID_SHAPES = new Set<AvatarFrameShape>(['circle', 'rounded', 'poster', 'wide'])
const VALID_SIZES = new Set<AvatarFrameSize>(['sm', 'md', 'lg'])

export function parseInstanceUiConfig(json?: string | null): TagInstanceUiConfig {
  if (!json) return {}
  try {
    const parsed = JSON.parse(json)
    if (!parsed || typeof parsed !== 'object') return {}
    const out: TagInstanceUiConfig = {}
    if (typeof parsed.shape === 'string' && VALID_SHAPES.has(parsed.shape as AvatarFrameShape)) {
      out.shape = parsed.shape as AvatarFrameShape
    }
    if (typeof parsed.size === 'string' && VALID_SIZES.has(parsed.size as AvatarFrameSize)) {
      out.size = parsed.size as AvatarFrameSize
    }
    if (typeof parsed.defaultIcon === 'string' || parsed.defaultIcon === null) {
      out.defaultIcon = parsed.defaultIcon
    }
    if (typeof parsed.defaultAvatarAssetId === 'string' || parsed.defaultAvatarAssetId === null) {
      out.defaultAvatarAssetId = parsed.defaultAvatarAssetId
    }
    if (typeof parsed.defaultBadgeColor === 'string' || parsed.defaultBadgeColor === null) {
      out.defaultBadgeColor = parsed.defaultBadgeColor
    }
    if (parsed.avatarCrop === null) {
      out.avatarCrop = null
    } else {
      const c = normalizeImageCrop(parsed.avatarCrop)
      if (c) out.avatarCrop = c
    }
    if (parsed.bannerCrop === null) {
      out.bannerCrop = null
    } else {
      const c = normalizeImageCrop(parsed.bannerCrop)
      if (c) out.bannerCrop = c
    }
    return out
  } catch {
    return {}
  }
}

export function parseBadgeStyleConfig(json?: string | null): TagBadgeStyleConfig {
  if (!json) return {}
  try {
    const parsed = JSON.parse(json)
    if (!parsed || typeof parsed !== 'object') return {}
    const out: TagBadgeStyleConfig = {
      color: typeof parsed.color === 'string' && parsed.color.trim() ? parsed.color.trim() : null,
    }
    if (typeof parsed.shape === 'string' && VALID_SHAPES.has(parsed.shape as AvatarFrameShape)) {
      out.shape = parsed.shape as AvatarFrameShape
    } else if (parsed.shape === null) {
      out.shape = null
    }
    if (typeof parsed.size === 'string' && VALID_SIZES.has(parsed.size as AvatarFrameSize)) {
      out.size = parsed.size as AvatarFrameSize
    } else if (parsed.size === null) {
      out.size = null
    }
    if (parsed.avatarCrop === null) {
      out.avatarCrop = null
    } else {
      const c = normalizeImageCrop(parsed.avatarCrop)
      if (c) out.avatarCrop = c
    }
    if (parsed.bannerCrop === null) {
      out.bannerCrop = null
    } else {
      const c = normalizeImageCrop(parsed.bannerCrop)
      if (c) out.bannerCrop = c
    }
    return out
  } catch {
    return {}
  }
}

export function getAssetImageUrl(assetId?: string | null): string | null {
  if (!assetId || !assetId.trim()) return null
  return `/api/fs-file?assetId=${encodeURIComponent(assetId.trim())}`
}

interface ExtractedOwnAppearance {
  shape: AvatarFrameShape | null
  size: AvatarFrameSize | null
  avatarAssetId: string | null
  avatarCrop: ImageCropConfig | null
  bannerAssetId: string | null
  bannerCrop: ImageCropConfig | null
  icon: string | null
  badgeColor: string | null
}

function extractOwnTagAppearance(t: Tag): ExtractedOwnAppearance {
  const ui = parseInstanceUiConfig(t.instance_ui_json)
  const badge = parseBadgeStyleConfig(t.badge_style_json)
  const icon =
    t.icon && t.icon.trim()
      ? t.icon.trim()
      : ui.defaultIcon && ui.defaultIcon.trim()
        ? ui.defaultIcon.trim()
        : null
  const badgeColor =
    badge.color || (t.color && t.color.trim() ? t.color.trim() : null) || ui.defaultBadgeColor || null
  return {
    shape: ui.shape ?? badge.shape ?? null,
    size: ui.size ?? badge.size ?? null,
    avatarAssetId: t.avatar_asset_id || ui.defaultAvatarAssetId || null,
    avatarCrop: ui.avatarCrop ?? badge.avatarCrop ?? null,
    bannerAssetId: t.banner_asset_id || null,
    bannerCrop: ui.bannerCrop ?? badge.bannerCrop ?? null,
    icon,
    badgeColor,
  }
}

export interface ResolveAppearanceOptions {
  isPreset?: boolean
  parentTag?: Tag | null
  parentPrimaryTypeTag?: Tag | null
}

export function resolveEffectiveAppearance(
  entity: Tag | TagPreset,
  primaryTypeTag?: Tag | null,
  options?: ResolveAppearanceOptions
): EffectiveEntityAppearance {
  const isPreset = Boolean(options?.isPreset || 'tag_id' in entity)
  const ownBadgeStyle = parseBadgeStyleConfig(entity.badge_style_json)
  const ownUi = !isPreset && 'instance_ui_json' in entity ? parseInstanceUiConfig(entity.instance_ui_json) : {}

  const ownIcon = entity.icon && entity.icon.trim() ? entity.icon.trim() : null
  const ownAvatar = entity.avatar_asset_id || null
  const ownAvatarCrop = (isPreset ? ownBadgeStyle.avatarCrop : ownUi.avatarCrop ?? ownBadgeStyle.avatarCrop) ?? null
  const ownBanner = entity.banner_asset_id || null
  const ownBannerCrop = (isPreset ? ownBadgeStyle.bannerCrop : ownUi.bannerCrop ?? ownBadgeStyle.bannerCrop) ?? null
  const ownBadgeColor = ownBadgeStyle.color || (entity.color && entity.color.trim() ? entity.color.trim() : null)
  const ownShape: AvatarFrameShape | null = isPreset
    ? (ownBadgeStyle.shape ?? null)
    : (ownUi.shape ?? ownBadgeStyle.shape ?? null)
  const ownSize: AvatarFrameSize | null = isPreset
    ? (ownBadgeStyle.size ?? null)
    : (ownUi.size ?? ownBadgeStyle.size ?? null)

  const typeAttrs = primaryTypeTag ? extractOwnTagAppearance(primaryTypeTag) : null
  const parentTag = isPreset ? (options?.parentTag ?? null) : null
  const parentResolved = parentTag
    ? resolveEffectiveAppearance(parentTag, options?.parentPrimaryTypeTag ?? null, { isPreset: false })
    : null
  const parentHasExplicitIcon = Boolean(
    parentTag?.icon?.trim() ||
    (parentResolved && (parentResolved.ownIcon || parentResolved.inheritedIcon))
  )

  const shape: AvatarFrameShape =
    ownShape ?? typeAttrs?.shape ?? parentResolved?.shape ?? 'rounded'
  const size: AvatarFrameSize =
    ownSize ?? typeAttrs?.size ?? parentResolved?.size ?? 'md'

  const avatarAssetId =
    ownAvatar ?? typeAttrs?.avatarAssetId ?? parentResolved?.avatarAssetId ?? null
  // Only inherit avatarCrop when the image itself is inherited from that source
  const avatarCrop: ImageCropConfig | null = ownAvatar
    ? ownAvatarCrop
    : typeAttrs?.avatarAssetId
      ? (ownAvatarCrop ?? typeAttrs.avatarCrop ?? null)
      : parentResolved?.avatarAssetId
        ? (ownAvatarCrop ?? parentResolved.avatarCrop ?? null)
        : null

  const bannerAssetId =
    ownBanner ?? typeAttrs?.bannerAssetId ?? parentResolved?.bannerAssetId ?? null
  // Only inherit bannerCrop when the image itself is inherited from that source
  const bannerCrop: ImageCropConfig | null = ownBanner
    ? ownBannerCrop
    : typeAttrs?.bannerAssetId
      ? (ownBannerCrop ?? typeAttrs.bannerCrop ?? null)
      : parentResolved?.bannerAssetId
        ? (ownBannerCrop ?? parentResolved.bannerCrop ?? null)
        : null

  const badgeColor =
    ownBadgeColor ?? typeAttrs?.badgeColor ?? parentResolved?.badgeColor ?? null
  const icon =
    ownIcon ??
    typeAttrs?.icon ??
    (parentHasExplicitIcon ? parentResolved?.icon : null) ??
    (isPreset ? '⚡' : '🏷️')

  const inheritedShape = !ownShape && Boolean(typeAttrs?.shape || (parentResolved && (parentResolved.ownShape || parentResolved.inheritedShape)))
  const inheritedSize = !ownSize && Boolean(typeAttrs?.size || (parentResolved && (parentResolved.ownSize || parentResolved.inheritedSize)))
  const inheritedAvatar = !ownAvatar && Boolean(typeAttrs?.avatarAssetId || parentResolved?.avatarAssetId)
  const inheritedBanner = !ownBanner && Boolean(typeAttrs?.bannerAssetId || parentResolved?.bannerAssetId)
  const inheritedBadgeColor = !ownBadgeColor && Boolean(typeAttrs?.badgeColor || parentResolved?.badgeColor)
  const inheritedIcon = !ownIcon && Boolean(typeAttrs?.icon || (parentHasExplicitIcon && parentResolved?.icon))

  const inheritedFromLabel = primaryTypeTag?.name ?? parentTag?.name ?? null

  return {
    shape,
    size,
    avatarAssetId,
    avatarCrop,
    bannerAssetId,
    bannerCrop,
    icon,
    badgeColor,
    inheritedAvatar,
    inheritedBanner,
    inheritedIcon,
    inheritedBadgeColor,
    inheritedShape,
    inheritedSize,
    inheritedFromTypeTag: primaryTypeTag ?? null,
    inheritedFromLabel,
    ownIcon,
    ownShape,
    ownSize,
    ownBadgeColor,
  }
}

export function getDetailAvatarFrameClass(shape: AvatarFrameShape, size: AvatarFrameSize): string {
  const table: Record<AvatarFrameShape, Record<AvatarFrameSize, string>> = {
    circle: {
      sm: 'w-16 h-16 rounded-full',
      md: 'w-24 h-24 rounded-full',
      lg: 'w-32 h-32 rounded-full',
    },
    rounded: {
      sm: 'w-16 h-16 rounded-lg',
      md: 'w-24 h-24 rounded-lg',
      lg: 'w-32 h-32 rounded-lg',
    },
    poster: {
      sm: 'w-16 h-24 rounded-lg',
      md: 'w-20 h-[120px] rounded-lg',
      lg: 'w-28 h-[168px] rounded-lg',
    },
    wide: {
      sm: 'w-24 h-14 rounded-lg',
      md: 'w-36 h-20 rounded-lg',
      lg: 'w-48 h-28 rounded-lg',
    },
  }
  return table[shape]?.[size] ?? table.rounded.md
}

export function getCardAvatarFrameClass(shape: AvatarFrameShape): string {
  switch (shape) {
    case 'circle':
      return 'w-14 h-14 rounded-full'
    case 'poster':
      return 'w-12 h-[72px] rounded-lg'
    case 'wide':
      return 'w-20 h-12 rounded-lg'
    case 'rounded':
    default:
      return 'w-14 h-14 rounded-lg'
  }
}

export function sanitizeCustomUidSlug(raw: string, prefix: 'tag_' | 'preset_'): string {
  const stripped = raw
    .trim()
    .toLowerCase()
    .replace(new RegExp(`^${prefix}`), '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
  return stripped
}

export const TAG_BADGE_COLOR_SWATCHES = [
  '#3b82f6',
  '#06b6d4',
  '#10b981',
  '#84cc16',
  '#f59e0b',
  '#f97316',
  '#ef4444',
  '#ec4899',
  '#8b5cf6',
  '#6366f1',
  '#64748b',
]
