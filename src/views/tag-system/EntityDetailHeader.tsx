import React, { useEffect, useState } from 'react'
import { ArrowLeft, ChevronDown, ChevronUp, Crop, Image as ImageIcon, Plus, Star, X } from 'lucide-react'
import { Input } from '@/components/ui'
import { TagAutocompleteModal } from '../../components/tags/TagAutocompleteModal'
import type { EntityTagInstance, Tag, TagPreset } from '../../types/domain'
import type { AppRepositories } from '../../db/database-service'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import {
  DEFAULT_IMAGE_CROP,
  getAssetImageUrl,
  getCroppedImageStyle,
  resolveEffectiveAppearance,
  sanitizeCustomUidSlug,
  type AvatarFrameShape,
  type AvatarFrameSize,
  type ImageCropConfig,
} from '../../utils/tag-appearance'
import {
  AppearancePopover,
  AssetImagePickerDialog,
  EntityAvatar,
  EntityColorBadge,
  ImageCropDialog,
} from './TagSystemPrimitives'

export interface EntityAppearancePatch {
  icon?: string | null
  avatar_asset_id?: string | null
  avatar_crop?: ImageCropConfig | null
  banner_asset_id?: string | null
  banner_crop?: ImageCropConfig | null
  badge_color?: string | null
  shape?: AvatarFrameShape | null
  size?: AvatarFrameSize | null
}

export interface EntityDetailHeaderProps {
  entityType: 'tag' | 'preset'
  entity: Tag | TagPreset
  parentTag?: Tag | null
  parentPrimaryTypeTag?: Tag | null
  allTags: Tag[]
  typeTagInstances: EntityTagInstance[]
  parentCategoryTags?: Tag[]
  repos?: AppRepositories | null
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  autoFocusName?: boolean
  headerExtraActions?: React.ReactNode
  onBackToLibrary: () => void
  onOpenTag: (tagId: string) => void
  onUpdateName: (name: string) => Promise<void> | void
  onRenameUid: (newUid: string) => Promise<void> | void
  onUpdateDescription: (description: string) => Promise<void> | void
  onUpdateAliases: (aliases: string[]) => Promise<void> | void
  onUpdateAppearance: (patch: EntityAppearancePatch) => Promise<void> | void
  onAddTypeTag: (typeTagId: string) => Promise<void> | void
  onRemoveTypeTag: (typeTagId: string) => Promise<void> | void
  onSetPrimaryTypeTag: (typeTagId: string) => Promise<void> | void
  onAddParentTag?: (parentTagId: string) => Promise<void> | void
  onRemoveParentTag?: (parentTagId: string) => Promise<void> | void
}

export const EntityDetailHeader: React.FC<EntityDetailHeaderProps> = ({
  entityType,
  entity,
  parentTag,
  parentPrimaryTypeTag,
  allTags,
  typeTagInstances,
  parentCategoryTags = [],
  repos,
  assetRepo,
  folderRepo,
  autoFocusName = false,
  headerExtraActions,
  onBackToLibrary,
  onOpenTag,
  onUpdateName,
  onRenameUid,
  onUpdateDescription,
  onUpdateAliases,
  onUpdateAppearance,
  onAddTypeTag,
  onRemoveTypeTag,
  onSetPrimaryTypeTag,
  onAddParentTag,
  onRemoveParentTag,
}) => {
  const isPreset = entityType === 'preset'
  const prefix: 'tag_' | 'preset_' = isPreset ? 'preset_' : 'tag_'

  const primaryInstance = typeTagInstances.find((i) => i.is_primary === 1) ?? null
  const primaryTypeTag = primaryInstance
    ? allTags.find((t) => t.id === primaryInstance.tag_id) ?? null
    : null
  const appearance = resolveEffectiveAppearance(entity, primaryTypeTag, {
    isPreset,
    parentTag,
    parentPrimaryTypeTag,
  })

  const [bannerCollapsed, setBannerCollapsed] = useState(false)
  const [bannerPickerOpen, setBannerPickerOpen] = useState(false)
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false)
  const [bannerImgFailed, setBannerImgFailed] = useState(false)
  const [cropDialogState, setCropDialogState] = useState<{
    mode: 'avatar' | 'banner'
    assetId: string
    initialCrop: ImageCropConfig | null
  } | null>(null)

  const [editingName, setEditingName] = useState(autoFocusName)
  const [nameDraft, setNameDraft] = useState(entity.name)
  const [editingUid, setEditingUid] = useState(false)
  const [uidDraft, setUidDraft] = useState(entity.id)
  const [uidError, setUidError] = useState<string | null>(null)
  const [editingDesc, setEditingDesc] = useState(false)
  const [descDraft, setDescDraft] = useState(entity.description ?? '')
  const [addingAlias, setAddingAlias] = useState(false)
  const [aliasDraft, setAliasDraft] = useState('')
  const [tagPickerState, setTagPickerState] = useState<{
    mode: 'type' | 'parent'
    anchor: { x: number; y: number }
  } | null>(null)

  useEffect(() => {
    setNameDraft(entity.name)
    setUidDraft(entity.id)
    setDescDraft(entity.description ?? '')
    setBannerImgFailed(false)
    if (autoFocusName) setEditingName(true)
  }, [entity.id, entity.name, entity.description, appearance.bannerAssetId, autoFocusName])

  const bannerUrl = getAssetImageUrl(appearance.bannerAssetId)
  const bannerCropStyle = getCroppedImageStyle(appearance.bannerCrop)

  const commitName = async () => {
    const trimmed = nameDraft.trim()
    setEditingName(false)
    if (trimmed && trimmed !== entity.name) {
      await onUpdateName(trimmed)
    } else {
      setNameDraft(entity.name)
    }
  }

  const commitUid = async () => {
    setUidError(null)
    const slug = sanitizeCustomUidSlug(uidDraft, prefix)
    if (!slug) {
      setEditingUid(false)
      setUidDraft(entity.id)
      return
    }
    const nextUid = `${prefix}${slug}`
    if (nextUid === entity.id) {
      setEditingUid(false)
      return
    }
    try {
      await onRenameUid(nextUid)
      setEditingUid(false)
    } catch (err: any) {
      setUidError(err?.message || '修改 UID 失败')
    }
  }

  const commitDesc = async () => {
    setEditingDesc(false)
    if (descDraft !== (entity.description ?? '')) {
      await onUpdateDescription(descDraft)
    }
  }

  const commitAlias = async () => {
    const val = aliasDraft.trim()
    setAddingAlias(false)
    setAliasDraft('')
    if (!val) return
    const current = entity.aliases ?? []
    if (!current.includes(val)) {
      await onUpdateAliases([...current, val])
    }
  }

  const attachedTypeIds = typeTagInstances.map((i) => i.tag_id)
  const attachedParentIds = parentCategoryTags.map((t) => t.id)

  const shapeLabel: Record<string, string> = {
    circle: '圆',
    rounded: '方',
    poster: '2:3',
    wide: '16:9',
  }

  const inheritedNote =
    (appearance.inheritedShape || appearance.inheritedSize) && appearance.inheritedFromLabel
      ? ` (自 ${appearance.inheritedFromLabel})`
      : ''

  return (
    <div className="space-y-4">
      {/* Flush Banner — NO separate header bar above it */}
      {!bannerCollapsed ? (
        <div
          data-testid="entity-banner"
          onClick={() => setBannerPickerOpen(true)}
          title="点击更换封面图片"
          className="relative h-28 sm:h-36 w-full rounded-lg border border-border overflow-hidden bg-gradient-to-br from-primary/15 via-secondary to-accent/30 cursor-pointer group"
        >
          {bannerUrl && !bannerImgFailed && (
            <img
              src={bannerUrl}
              alt="封面"
              style={bannerCropStyle}
              className="w-full h-full object-cover"
              onError={() => setBannerImgFailed(true)}
            />
          )}

          {/* Tiny floating controls inside Banner */}
          <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-2 pointer-events-none">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onBackToLibrary()
              }}
              data-testid="back-to-library-btn"
              className="pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-card/85 backdrop-blur-sm text-[11px] text-foreground hover:border-primary cursor-pointer"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>标签库</span>
            </button>

            <div
              className="pointer-events-auto flex items-center gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              {headerExtraActions}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setBannerCollapsed(true)
                }}
                data-testid="toggle-banner-btn"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-card/85 backdrop-blur-sm text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <ChevronUp className="w-3 h-3" />
                <span>收起封面</span>
              </button>
            </div>
          </div>

          <div
            className="absolute bottom-2 right-2 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity"
            onClick={(e) => e.stopPropagation()}
          >
            {appearance.bannerAssetId && (
              <button
                type="button"
                data-testid="banner-adjust-crop-btn"
                onClick={(e) => {
                  e.stopPropagation()
                  setCropDialogState({
                    mode: 'banner',
                    assetId: appearance.bannerAssetId!,
                    initialCrop: appearance.bannerCrop,
                  })
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-border bg-card/85 backdrop-blur-sm text-[11px] text-foreground hover:border-primary cursor-pointer"
              >
                <Crop className="w-3 h-3" />
                <span>调整构图</span>
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setBannerPickerOpen(true)
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-border bg-card/85 backdrop-blur-sm text-[11px] text-muted-foreground hover:text-foreground hover:border-primary cursor-pointer"
            >
              <ImageIcon className="w-3 h-3" />
              <span>更换封面</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-border/60">
          <button
            type="button"
            onClick={onBackToLibrary}
            data-testid="back-to-library-btn"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-secondary text-[11px] text-foreground hover:border-primary cursor-pointer"
          >
            <ArrowLeft className="w-3 h-3" />
            <span>标签库</span>
          </button>
          <div className="flex items-center gap-1.5">
            {headerExtraActions}
            <button
              type="button"
              onClick={() => setBannerCollapsed(false)}
              data-testid="toggle-banner-btn"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-secondary text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <ChevronDown className="w-3 h-3" />
              <span>显示封面</span>
            </button>
          </div>
        </div>
      )}

      {/* Identity Row (Avatar overlaps bottom edge of Banner) */}
      <div className={`${!bannerCollapsed ? '-mt-12 px-2 relative z-10' : ''} flex flex-wrap items-end gap-4`}>
        <AppearancePopover
          icon={appearance.icon}
          avatarAssetId={entity.avatar_asset_id}
          canAdjustAvatarCrop={Boolean(appearance.avatarAssetId)}
          badgeColor={appearance.badgeColor}
          shape={appearance.shape}
          size={appearance.size}
          hasInheritedColor={appearance.inheritedBadgeColor}
          hasInheritedIcon={appearance.inheritedIcon}
          hasInheritedShape={appearance.inheritedShape || !appearance.ownShape}
          hasInheritedSize={appearance.inheritedSize || !appearance.ownSize}
          inheritedFromLabel={appearance.inheritedFromLabel}
          onChangeIcon={(icon) => void onUpdateAppearance({ icon })}
          onChangeColor={(badge_color) => void onUpdateAppearance({ badge_color })}
          onChangeShape={(shape) => void onUpdateAppearance({ shape })}
          onChangeSize={(size) => void onUpdateAppearance({ size })}
          onPickAvatar={() => setAvatarPickerOpen(true)}
          onAdjustAvatarCrop={() => {
            if (!appearance.avatarAssetId) return
            setCropDialogState({
              mode: 'avatar',
              assetId: appearance.avatarAssetId,
              initialCrop: appearance.avatarCrop,
            })
          }}
          onClearAvatar={() => void onUpdateAppearance({ avatar_asset_id: null, avatar_crop: null })}
          trigger={
            <button
              type="button"
              title="点击设置头像、形状、图标与 TagBadge 颜色"
              data-testid="entity-avatar-trigger"
              className="rounded-lg focus:outline-none focus:ring-2 focus:ring-ring cursor-pointer"
            >
              <EntityAvatar
                variant="detail"
                avatarAssetId={appearance.avatarAssetId}
                crop={appearance.avatarCrop}
                icon={appearance.icon}
                shape={appearance.shape}
                size={appearance.size}
                alt={entity.name}
                className="border-2 border-card shadow-md hover:border-primary transition-colors"
              />
            </button>
          }
        />

        <div className="min-w-0 flex-1 space-y-1.5 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            {isPreset && (
              <span className="px-1.5 py-0.5 rounded border border-warning/60 bg-warning/15 text-[11px] font-medium text-foreground">
                预设独立页
              </span>
            )}
            {editingName ? (
              <Input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={() => void commitName()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void commitName()
                  if (e.key === 'Escape') {
                    setNameDraft(entity.name)
                    setEditingName(false)
                  }
                }}
                autoFocus
                data-testid="entity-name-input"
                className="h-8 text-base font-bold max-w-xs"
              />
            ) : (
              <h1
                onClick={() => setEditingName(true)}
                data-testid="entity-name-display"
                title="点击直接修改名称"
                className="text-xl font-bold text-foreground cursor-pointer hover:text-primary transition-colors"
              >
                {entity.name}
              </h1>
            )}
            <EntityColorBadge
              entity={entity}
              primaryTypeTag={primaryTypeTag}
              parentTag={parentTag}
              parentPrimaryTypeTag={parentPrimaryTypeTag}
              isPreset={isPreset}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {editingUid ? (
              <div className="flex flex-col gap-1">
                <div className="inline-flex items-center rounded-md border border-primary overflow-hidden bg-background">
                  <span className="px-1.5 py-0.5 bg-muted text-muted-foreground font-mono text-[11px]">
                    {prefix}
                  </span>
                  <input
                    value={uidDraft.replace(new RegExp(`^${prefix}`), '')}
                    onChange={(e) => {
                      setUidError(null)
                      setUidDraft(e.target.value)
                    }}
                    onBlur={() => void commitUid()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void commitUid()
                      if (e.key === 'Escape') {
                        setUidDraft(entity.id)
                        setUidError(null)
                        setEditingUid(false)
                      }
                    }}
                    autoFocus
                    data-testid="entity-uid-input"
                    className="px-1.5 py-0.5 text-[11px] font-mono bg-transparent text-foreground w-36 focus:outline-none"
                  />
                </div>
                {uidError && <span className="text-[11px] text-destructive">{uidError}</span>}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setUidDraft(entity.id)
                  setUidError(null)
                  setEditingUid(true)
                }}
                data-testid="entity-uid-btn"
                title="点击直接修改 UID"
                className="px-1.5 py-0.5 rounded bg-secondary text-muted-foreground font-mono text-[11px] hover:text-foreground cursor-pointer"
              >
                {entity.id}
              </button>
            )}

            {isPreset && parentTag && (
              <button
                type="button"
                onClick={() => onOpenTag(parentTag.id)}
                data-testid="preset-parent-tag-link"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-secondary/60 text-foreground hover:border-primary text-[11px] cursor-pointer"
              >
                <span>母标签:</span>
                <span>{parentTag.icon || '🏷️'}</span>
                <span>{parentTag.name}</span>
              </button>
            )}

            <span className="text-[11px] text-muted-foreground">
              框: {shapeLabel[appearance.shape]}/{appearance.size}
              {inheritedNote}
            </span>
          </div>
        </div>
      </div>

      {/* Explicit Separation: ✦ 类型 / ↑ 上级 / 别名 */}
      <div className="space-y-1.5 text-xs px-1">
        {/* TypeTag row */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="w-12 text-muted-foreground shrink-0">✦ 类型</span>
          {typeTagInstances.map((inst) => {
            const t = allTags.find((x) => x.id === inst.tag_id)
            if (!t) return null
            const isPrimary = inst.is_primary === 1
            return (
              <span
                key={inst.tag_id}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] ${
                  isPrimary
                    ? 'border-primary bg-primary/15 text-foreground font-medium'
                    : 'border-border bg-secondary/60 text-foreground'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void onSetPrimaryTypeTag(t.id)}
                  title={isPrimary ? '当前为主类型' : '设为主类型（驱动默认外观/头像/徽章）'}
                  data-testid={`set-primary-type-${t.id}`}
                  className="cursor-pointer"
                >
                  <Star className={`w-3 h-3 ${isPrimary ? 'text-primary fill-primary' : 'text-muted-foreground'}`} />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenTag(t.id)}
                  className="hover:text-primary cursor-pointer"
                >
                  {t.icon || '🏷️'} {t.name}
                </button>
                <button
                  type="button"
                  onClick={() => void onRemoveTypeTag(t.id)}
                  className="text-muted-foreground hover:text-destructive cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )
          })}

          <button
            type="button"
            data-testid="add-type-tag-btn"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              setTagPickerState({
                mode: 'type',
                anchor: { x: rect.left, y: rect.bottom + 6 },
              })
            }}
            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full border border-dashed border-border text-[11px] text-muted-foreground hover:border-primary hover:text-foreground cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>类型</span>
          </button>
        </div>

        {/* Parent Category row (Tags only) */}
        {!isPreset && onAddParentTag && onRemoveParentTag && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-12 text-muted-foreground shrink-0">↑ 上级</span>
            {parentCategoryTags.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-secondary/40 text-[11px] text-foreground"
              >
                <button
                  type="button"
                  onClick={() => onOpenTag(p.id)}
                  className="hover:text-primary cursor-pointer"
                >
                  {p.icon || '🏷️'} {p.name}
                </button>
                <button
                  type="button"
                  onClick={() => void onRemoveParentTag(p.id)}
                  className="text-muted-foreground hover:text-destructive cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}

            <button
              type="button"
              data-testid="add-parent-tag-btn"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                setTagPickerState({
                  mode: 'parent',
                  anchor: { x: rect.left, y: rect.bottom + 6 },
                })
              }}
              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full border border-dashed border-border text-[11px] text-muted-foreground hover:border-primary hover:text-foreground cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>上级</span>
            </button>
          </div>
        )}

        {/* Aliases row */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="w-12 text-muted-foreground shrink-0">别名</span>
          {(entity.aliases ?? []).map((alias) => (
            <span
              key={alias}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary text-foreground text-[11px]"
            >
              <span>{alias}</span>
              <button
                type="button"
                onClick={() =>
                  void onUpdateAliases((entity.aliases ?? []).filter((a) => a !== alias))
                }
                className="text-muted-foreground hover:text-destructive cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {addingAlias ? (
            <Input
              inputSize="xs"
              value={aliasDraft}
              onChange={(e) => setAliasDraft(e.target.value)}
              onBlur={() => void commitAlias()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitAlias()
                if (e.key === 'Escape') {
                  setAliasDraft('')
                  setAddingAlias(false)
                }
              }}
              autoFocus
              placeholder="回车添加"
              data-testid="entity-alias-input"
              className="w-28 h-6 text-[11px]"
            />
          ) : (
            <button
              type="button"
              onClick={() => setAddingAlias(true)}
              data-testid="add-alias-btn"
              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full border border-dashed border-border text-[11px] text-muted-foreground hover:border-primary hover:text-foreground cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>别名</span>
            </button>
          )}
        </div>
      </div>

      {/* Click-to-edit Description */}
      <div className="px-1">
        {editingDesc ? (
          <textarea
            value={descDraft}
            onChange={(e) => setDescDraft(e.target.value)}
            onBlur={() => void commitDesc()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setDescDraft(entity.description ?? '')
                setEditingDesc(false)
              }
            }}
            autoFocus
            rows={2}
            placeholder="输入简介..."
            data-testid="entity-desc-input"
            className="w-full rounded-md border border-primary bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        ) : (
          <p
            onClick={() => setEditingDesc(true)}
            data-testid="entity-desc-display"
            title="点击直接编辑简介"
            className={`text-xs leading-relaxed cursor-pointer rounded-md px-1.5 py-1 -mx-1.5 hover:bg-muted/40 transition-colors ${
              entity.description ? 'text-muted-foreground' : 'text-muted-foreground/60 italic'
            }`}
          >
            {entity.description || '点击添加简介...'}
          </p>
        )}
      </div>

      {tagPickerState && (
        <TagAutocompleteModal
          existingTags={allTags}
          currentTagIds={[]}
          excludeTagIds={
            tagPickerState.mode === 'type'
              ? [entity.id, ...attachedTypeIds]
              : [entity.id, ...attachedParentIds]
          }
          anchorPosition={tagPickerState.anchor}
          allowCreate={false}
          title={tagPickerState.mode === 'type' ? '添加类型标签' : '添加上级标签'}
          placeholder={tagPickerState.mode === 'type' ? '搜索类型标签...' : '搜索上级标签...'}
          onSelectTag={(t) => {
            if (tagPickerState.mode === 'type') {
              void onAddTypeTag(t.id)
            } else {
              void onAddParentTag?.(t.id)
            }
          }}
          onClose={() => setTagPickerState(null)}
        />
      )}

      <AssetImagePickerDialog
        open={bannerPickerOpen}
        onOpenChange={setBannerPickerOpen}
        title="选择封面图片 (Banner)"
        repos={repos}
        assetRepo={assetRepo}
        folderRepo={folderRepo}
        currentAssetId={entity.banner_asset_id}
        onSelect={(assetId) => {
          if (!assetId) {
            void onUpdateAppearance({ banner_asset_id: null, banner_crop: null })
            return
          }
          setCropDialogState({
            mode: 'banner',
            assetId,
            initialCrop:
              assetId === entity.banner_asset_id ? appearance.bannerCrop : DEFAULT_IMAGE_CROP,
          })
        }}
      />
      <AssetImagePickerDialog
        open={avatarPickerOpen}
        onOpenChange={setAvatarPickerOpen}
        title="选择头像图片"
        repos={repos}
        assetRepo={assetRepo}
        folderRepo={folderRepo}
        currentAssetId={entity.avatar_asset_id}
        onSelect={(assetId) => {
          if (!assetId) {
            void onUpdateAppearance({ avatar_asset_id: null, avatar_crop: null })
            return
          }
          setCropDialogState({
            mode: 'avatar',
            assetId,
            initialCrop:
              assetId === entity.avatar_asset_id ? appearance.avatarCrop : DEFAULT_IMAGE_CROP,
          })
        }}
      />
      <ImageCropDialog
        open={Boolean(cropDialogState)}
        onOpenChange={(open) => {
          if (!open) setCropDialogState(null)
        }}
        title={cropDialogState?.mode === 'banner' ? '调整封面构图' : '调整头像构图'}
        assetId={cropDialogState?.assetId ?? null}
        mode={cropDialogState?.mode ?? 'avatar'}
        avatarShape={appearance.shape}
        initialCrop={cropDialogState?.initialCrop ?? null}
        onConfirm={(crop) => {
          if (!cropDialogState) return
          if (cropDialogState.mode === 'banner') {
            void onUpdateAppearance({
              banner_asset_id: cropDialogState.assetId,
              banner_crop: crop,
            })
          } else {
            void onUpdateAppearance({
              avatar_asset_id: cropDialogState.assetId,
              avatar_crop: crop,
            })
          }
        }}
      />
    </div>
  )
}
