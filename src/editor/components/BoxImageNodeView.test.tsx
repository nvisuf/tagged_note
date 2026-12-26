import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TiptapEditorView } from '../../views/tiptap-editor/TiptapEditorView'
import { ImageLightbox } from './ImageLightbox'
import { createSqliteAdapter, type DatabaseAdapter } from '../../db/sqlite-adapter'
import { AssetRepository } from '../../db/repositories/asset-repo'
import { BlockRepository } from '../../db/repositories/block-repo'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { FolderRepository } from '../../db/repositories/folder-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { useAppStore } from '../../store/useAppStore'

describe('BoxImageNodeView & ImageLightbox asset tagging', () => {
  let db: DatabaseAdapter
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let folderRepo: FolderRepository
  let assetRepo: AssetRepository
  let tagRepo: TagRepository

  beforeEach(async () => {
    localStorage.clear()
    useAppStore.setState({ documentDisplayOptions: {} })
    db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    folderRepo = new FolderRepository(db)
    assetRepo = new AssetRepository(db)
    tagRepo = new TagRepository(db)

    docRepo.createDocument({ id: 'doc_img', title: '图片打标测试' })
    tagRepo.createTag({ id: 'tag_ref', name: '参考图', color: '#0ea5e9' })
    tagRepo.createTag({ id: 'tag_box', name: '盒子标', color: '#8b5cf6' })
    tagRepo.createTag({ id: 'tag_new', name: '精选', color: '#10b981' })

    assetRepo.createAsset({
      id: 'asset_1',
      relative_path: 'assets/demo.png',
      original_name: 'demo.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    tagRepo.setEntityTagInstances('asset', 'asset_1', [
      { entity_type: 'asset', entity_id: 'asset_1', tag_id: 'tag_ref', instance_id: '' },
    ])

    blockRepo.createBlock({
      id: 'blk_img_1',
      document_id: 'doc_img',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [
          {
            type: 'image',
            attrs: {
              src: '/api/fs-file?assetId=asset_1&v=1',
              alt: 'demo.png',
              mediaId: 'asset_1',
            },
          },
          {
            type: 'image',
            attrs: {
              src: 'https://example.com/ext.png',
              alt: 'ext.png',
              mediaId: null,
            },
          },
        ],
      }),
      content_text: '',
      sort_order: 'a0',
    })
    tagRepo.setBlockTags('blk_img_1', ['tag_box'])
  })

  it('hides image tag bar by default, shows asset tags when showTags is on, persists edits to asset, and shows read-only inherited box tags without writing to asset', async () => {
    const onEntityTagsChanged = vi.fn()
    render(
      <TiptapEditorView
        documentId="doc_img"
        documentTitle="图片打标测试"
        docRepo={docRepo}
        folderRepo={folderRepo}
        assetRepo={assetRepo}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
        onEntityTagsChanged={onEntityTagsChanged}
      />
    )

    await waitFor(() => {
      expect(screen.getByAltText('demo.png')).toBeInTheDocument()
    })

    // Default: tag bars are hidden
    expect(document.querySelector('[data-image-tag-bar="true"]')).toBeNull()

    // Turn on showTags
    const openDisplayMenu = () => {
      const btn = screen.getByTestId('toggle-display-options-btn')
      if (btn.getAttribute('aria-expanded') !== 'true') {
        fireEvent.click(btn)
      }
    }
    openDisplayMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示标签'))

    await waitFor(() => {
      expect(screen.getByTestId('entity-tag-bar-asset-asset_1')).toBeInTheDocument()
    })

    const assetBar = screen.getByTestId('entity-tag-bar-asset-asset_1')
    await waitFor(() => {
      expect(within(assetBar).getByText('参考图')).toBeInTheDocument()
    })
    // Tag bar must be rendered ABOVE the image wrapper in DOM order
    const imgContainer = assetBar.closest('[data-resize-container=""]')!
    const tagBarEl = imgContainer.querySelector('[data-image-tag-bar="true"]')!
    const wrapperEl = imgContainer.querySelector('[data-resize-wrapper=""]')!
    expect(
      Boolean(tagBarEl.compareDocumentPosition(wrapperEl) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    // showInheritedTags is off by default
    expect(within(assetBar).queryByText('盒子标')).not.toBeInTheDocument()

    // External image shows hint + save-to-library button
    expect(screen.getByText('外链图')).toBeInTheDocument()
    expect(screen.getByText('转存可打标')).toBeInTheDocument()

    // Turn on showInheritedTags
    openDisplayMenu()
    fireEvent.click(screen.getByTitle('切换显示从父盒继承的标签'))

    await waitFor(() => {
      expect(within(assetBar).getByText('盒子标')).toBeInTheDocument()
    })

    // Inherited box tag must NOT be persisted into asset's entity_tags
    const assetTagsBefore = tagRepo.getEntityTagInstances('asset', 'asset_1')
    expect(assetTagsBefore.map((t) => t.tag_id)).toEqual(['tag_ref'])

    // Add a new tag directly on the image's EntityTagBar
    fireEvent.click(screen.getByTestId('add-entity-tag-btn-asset-asset_1'))
    const option = await waitFor(() => screen.getByRole('button', { name: /精选/ }))
    fireEvent.click(option)

    await waitFor(() => {
      expect(
        tagRepo
          .getEntityTagInstances('asset', 'asset_1')
          .map((t) => t.tag_id)
          .sort()
      ).toEqual(['tag_new', 'tag_ref'])
    })
    expect(onEntityTagsChanged).toHaveBeenCalled()
  })

  it('displays and edits asset tags inside ImageLightbox', async () => {
    const onAssetTagsChanged = vi.fn()
    render(
      <ImageLightbox
        images={[
          {
            src: '/api/fs-file?assetId=asset_1&v=1',
            alt: 'demo.png',
            isInline: false,
            mediaId: 'asset_1',
          },
        ]}
        initialIndex={0}
        onClose={() => {}}
        assetRepo={assetRepo}
        folderRepo={folderRepo}
        tagRepo={tagRepo}
        allTags={tagRepo.listTags()}
        presets={[]}
        tagPropertiesMap={{}}
        onAssetTagsChanged={onAssetTagsChanged}
      />
    )

    const lightboxBar = await waitFor(() => screen.getByTestId('lightbox-bottom-bar'))
    await waitFor(() => {
      expect(within(lightboxBar).getByTestId('entity-tag-bar-asset-asset_1')).toBeInTheDocument()
      expect(within(lightboxBar).getByText('参考图')).toBeInTheDocument()
    })

    fireEvent.click(within(lightboxBar).getByTestId('add-entity-tag-btn-asset-asset_1'))
    const option = await waitFor(() => screen.getByRole('button', { name: /精选/ }))
    fireEvent.click(option)

    await waitFor(() => {
      expect(
        tagRepo
          .getEntityTagInstances('asset', 'asset_1')
          .map((t) => t.tag_id)
          .sort()
      ).toEqual(['tag_new', 'tag_ref'])
    })
    expect(onAssetTagsChanged).toHaveBeenCalled()
  })

  it('shows block/inline menu when dropping image asset onto editor and replace option when dropped on an existing image', async () => {
    assetRepo.createAsset({
      id: 'asset_2',
      relative_path: 'assets/second.png',
      original_name: 'second.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })

    const { container } = render(
      <TiptapEditorView
        documentId="doc_img"
        documentTitle="图片打标测试"
        docRepo={docRepo}
        folderRepo={folderRepo}
        assetRepo={assetRepo}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByAltText('demo.png')).toBeInTheDocument()
    })

    const createDropEvent = (target: Element) => {
      const ev = new Event('drop', { bubbles: true, cancelable: true }) as Event & {
        clientX: number
        clientY: number
        dataTransfer: DataTransfer
      }
      Object.defineProperty(ev, 'clientX', { value: 20 })
      Object.defineProperty(ev, 'clientY', { value: 20 })
      Object.defineProperty(ev, 'dataTransfer', {
        value: {
          types: ['application/x-tagged-note-tree'],
          files: [],
          getData: (type: string) =>
            type === 'application/x-tagged-note-tree'
              ? JSON.stringify({ type: 'asset', assetIds: ['asset_2'] })
              : '',
        },
      })
      target.dispatchEvent(ev)
    }

    const pmEl = container.querySelector('.tiptap')!
    const prevElementFromPoint = (document as any).elementFromPoint
    ;(document as any).elementFromPoint = () => pmEl
    try {
      // 1. Drop onto editor blank/root surface -> block & inline only (no replace)
      createDropEvent(pmEl)

      const insertMenu = await waitFor(() => screen.getByTestId('image-drop-choice-menu'))
      expect(within(insertMenu).queryByTestId('image-drop-action-replace')).not.toBeInTheDocument()
      expect(within(insertMenu).getByTestId('image-drop-action-block')).toBeInTheDocument()
      expect(within(insertMenu).getByTestId('image-drop-action-inline')).toBeInTheDocument()

      // Choose inline image
      fireEvent.click(within(insertMenu).getByTestId('image-drop-action-inline'))
      await waitFor(() => {
        expect(
          container.querySelector('[data-node="inlineImage"] img[alt="second.png"]')
        ).toBeInTheDocument()
      })

      // 2. Drop onto existing block image -> shows replace option and replaces src/mediaId
      const demoImg = screen.getByAltText('demo.png')
      ;(document as any).elementFromPoint = () => demoImg
      createDropEvent(demoImg)

      const replaceMenu = await waitFor(() => screen.getByTestId('image-drop-choice-menu'))
      const replaceBtn = within(replaceMenu).getByTestId('image-drop-action-replace')
      expect(replaceBtn).toBeInTheDocument()
      fireEvent.click(replaceBtn)

      await waitFor(() => {
        expect(screen.getByAltText('second.png')).toHaveAttribute('data-media-id', 'asset_2')
      })
    } finally {
      if (prevElementFromPoint === undefined) {
        delete (document as any).elementFromPoint
      } else {
        ;(document as any).elementFromPoint = prevElementFromPoint
      }
    }
  })

  it('shows top-right download badge on external images even when showTags is off, downloads into library, and hides badge afterward', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          url: '/api/fs-file?assetId=asset_dl&v=1',
          assetId: 'asset_dl',
          originalName: 'ext.png',
          matched: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )

    try {
      render(
        <TiptapEditorView
          documentId="doc_img"
          documentTitle="图片打标测试"
          docRepo={docRepo}
          folderRepo={folderRepo}
          assetRepo={assetRepo}
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />
      )

      await waitFor(() => {
        expect(screen.getByAltText('ext.png')).toBeInTheDocument()
      })

      // showTags is OFF by default
      expect(document.querySelector('[data-image-tag-bar="true"]')).toBeNull()

      // Only the external image renders the top-right download badge
      const badges = screen.getAllByTestId('external-image-download-badge')
      expect(badges).toHaveLength(1)

      const localImgWrapper = screen.getByAltText('demo.png').closest('[data-resize-wrapper=""]')!
      expect(within(localImgWrapper as HTMLElement).queryByTestId('external-image-download-badge')).toBeNull()

      const extImgWrapper = screen.getByAltText('ext.png').closest('[data-resize-wrapper=""]')!
      expect(within(extImgWrapper as HTMLElement).getByTestId('external-image-download-badge')).toBeInTheDocument()

      fireEvent.click(badges[0])

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/assets/import-url',
          expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining('https://example.com/ext.png'),
          })
        )
      })

      await waitFor(() => {
        expect(screen.queryByTestId('external-image-download-badge')).not.toBeInTheDocument()
        expect(screen.getByAltText('ext.png')).toHaveAttribute('data-media-id', 'asset_dl')
      })
    } finally {
      fetchMock.mockRestore()
    }
  })
})
