import { extractAssetIdFromSrc } from '../db/backfill-assets'
import type { AssetRepository } from '../db/repositories/asset-repo'
import type { FolderRepository } from '../db/repositories/folder-repo'
import type { TagRepository } from '../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../db/rpc-client'
import { DEFAULT_STORAGE_ROOT_ID, type Asset, type TagProperty } from '../types/domain'
import {
  resolveAncestorChainEffectiveTags,
  type EffectiveTagInstance,
} from './tag-inheritance'

/**
 * Resolve a block or inline image's backing database Asset record by mediaId,
 * `/api/fs-file?assetId=...` / `/api/fs-thumb?assetId=...`, or `/api/assets/...` path.
 */
export async function resolveImageAsset(params: {
  src?: string | null
  mediaId?: string | null
  assetRepo?: MaybeAsyncRepo<AssetRepository>
}): Promise<Asset | null> {
  const { src, mediaId, assetRepo } = params
  if (!assetRepo) return null

  const cleanSrc = typeof src === 'string' ? src.trim() : ''
  const candidateId =
    (typeof mediaId === 'string' && mediaId.trim() ? mediaId.trim() : null) ||
    extractAssetIdFromSrc(cleanSrc) ||
    null

  if (candidateId) {
    const byId = await assetRepo.getAsset(candidateId)
    if (byId) return byId
  }

  if (cleanSrc.startsWith('/api/assets/')) {
    const cleanRel = cleanSrc.split(/[?#]/)[0].slice('/api/'.length)
    if (cleanRel) {
      return await assetRepo.getAssetByRootPath(DEFAULT_STORAGE_ROOT_ID, cleanRel)
    }
  }

  return null
}

/**
 * Load effective tags inherited from an asset's ancestor folder chain.
 */
export async function loadAssetFolderInheritedTags(params: {
  asset: Asset | null
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  tagRepo?: MaybeAsyncRepo<TagRepository>
  tagPropertiesMap?: Record<string, TagProperty[]>
}): Promise<EffectiveTagInstance[]> {
  const { asset, folderRepo, tagRepo, tagPropertiesMap } = params
  if (!asset?.folder_id || !folderRepo || !tagRepo) return []

  const ancestorIds = await folderRepo.getAncestorFolderIds(asset.folder_id, {
    includeSelf: true,
  })
  if (ancestorIds.length === 0) return []

  const [batch, ancestorFolders] = await Promise.all([
    tagRepo.getBatchEntityTagsAndValues(
      ancestorIds.map((fid) => ({ entityType: 'folder' as const, entityId: fid }))
    ),
    Promise.all(ancestorIds.map((fid) => folderRepo.getFolder(fid))),
  ])

  const chain = ancestorIds.map((fid, idx) => {
    const folder = ancestorFolders[idx]
    return {
      source: {
        entityType: 'folder' as const,
        entityId: fid,
        label: folder?.name || fid,
      },
      bindings: batch.tagsByKey[`folder:${fid}`] || [],
      values: batch.valuesByKey[`folder:${fid}`] || [],
    }
  })

  return resolveAncestorChainEffectiveTags(chain, tagPropertiesMap)
}
