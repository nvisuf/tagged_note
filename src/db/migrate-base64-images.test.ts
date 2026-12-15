import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createSqliteAdapter, type DatabaseAdapter } from './sqlite-adapter'
import { DocumentRepository } from './repositories/document-repo'
import { BlockRepository } from './repositories/block-repo'
import { migrateBase64ImagesInDatabase } from './migrate-base64-images'

const IMG_DATA_1 = 'data:image/png;base64,AAAA'
const IMG_DATA_2 = 'data:image/jpeg;base64,BBBB'

describe('migrateBase64ImagesInDatabase', () => {
  let db: DatabaseAdapter
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository

  beforeEach(async () => {
    db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    docRepo.createDocument({ id: 'doc_1', title: 'Test Doc' })
  })

  it('skips when there are no Base64 images in blocks', async () => {
    blockRepo.createBlock({
      id: 'b1',
      document_id: 'doc_1',
      content_json: JSON.stringify({
        type: 'boxBlock',
        content: [{ type: 'image', attrs: { src: '/api/assets/existing.png', mediaId: 'existing.png' } }],
      }),
      content_text: '',
      sort_order: 'a0',
    })

    const uploader = vi.fn()
    const result = await migrateBase64ImagesInDatabase(db, uploader)

    expect(result).toEqual({ migratedImages: 0, updatedBlocks: 0 })
    expect(uploader).not.toHaveBeenCalled()
  })

  it('migrates nested block image and inlineImage nodes with deduplication cache', async () => {
    blockRepo.createBlock({
      id: 'b1',
      document_id: 'doc_1',
      content_json: JSON.stringify({
        type: 'boxBlock',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'hello' },
              { type: 'inlineImage', attrs: { src: IMG_DATA_1, alt: 'icon.png' } },
            ],
          },
          { type: 'image', attrs: { src: IMG_DATA_2, alt: 'photo.jpg' } },
        ],
      }),
      content_text: 'hello',
      sort_order: 'a0',
    })

    blockRepo.createBlock({
      id: 'b2',
      document_id: 'doc_1',
      content_json: JSON.stringify({
        type: 'boxBlock',
        content: [{ type: 'image', attrs: { src: IMG_DATA_1, alt: 'dup.png' } }],
      }),
      content_text: '',
      sort_order: 'a1',
    })

    let counter = 0
    const uploader = vi.fn(async (dataUrl: string) => {
      counter += 1
      const ext = dataUrl.includes('jpeg') ? 'jpg' : 'png'
      const id = `${String(counter).repeat(64).slice(0, 64)}.${ext}`
      return { src: `/api/assets/${id}`, mediaId: id }
    })

    const result = await migrateBase64ImagesInDatabase(db, uploader)

    expect(result).toEqual({ migratedImages: 3, updatedBlocks: 2 })
    // IMG_DATA_1 appeared twice across b1 and b2, should only upload once
    expect(uploader).toHaveBeenCalledTimes(2)

    const b1 = JSON.parse(blockRepo.getBlock('b1')!.content_json)
    expect(b1.content[0].content[1].attrs.src).toBe(`/api/assets/${'1'.repeat(64)}.png`)
    expect(b1.content[0].content[1].attrs.mediaId).toBe(`${'1'.repeat(64)}.png`)
    expect(b1.content[1].attrs.src).toBe(`/api/assets/${'2'.repeat(64)}.jpg`)
    expect(b1.content[1].attrs.mediaId).toBe(`${'2'.repeat(64)}.jpg`)

    const b2 = JSON.parse(blockRepo.getBlock('b2')!.content_json)
    expect(b2.content[0].attrs.src).toBe(`/api/assets/${'1'.repeat(64)}.png`)
    expect(b2.content[0].attrs.mediaId).toBe(`${'1'.repeat(64)}.png`)
  })

  it('aborts cleanly without modifying blocks if uploader is unavailable', async () => {
    const originalJson = JSON.stringify({
      type: 'boxBlock',
      content: [{ type: 'image', attrs: { src: IMG_DATA_1, alt: 'a.png' } }],
    })
    blockRepo.createBlock({
      id: 'b1',
      document_id: 'doc_1',
      content_json: originalJson,
      content_text: '',
      sort_order: 'a0',
    })

    const uploader = vi.fn(async () => null)
    const result = await migrateBase64ImagesInDatabase(db, uploader)

    expect(result).toEqual({ migratedImages: 0, updatedBlocks: 0 })
    expect(blockRepo.getBlock('b1')!.content_json).toBe(originalJson)
  })
})
