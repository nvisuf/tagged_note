import { describe, it, expect, vi } from 'vitest'
import { BlockValuesStore } from './BoxEditorContext'
import type { BlockTagValue } from '../../types/domain'

function makeVal(blockId: string, propertyId: string, raw: string): BlockTagValue {
  return {
    block_id: blockId,
    tag_id: 'tag_1',
    instance_id: '',
    property_id: propertyId,
    val_json: JSON.stringify(raw),
  }
}

describe('BlockValuesStore', () => {
  it('only notifies listeners subscribed to blocks whose value reference changed', () => {
    const store = new BlockValuesStore()
    const listenerA = vi.fn()
    const listenerB = vi.fn()
    const listenerAB = vi.fn()

    const unsubA = store.subscribeBlocks(['b_a'], listenerA)
    store.subscribeBlocks(['b_b'], listenerB)
    store.subscribeBlocks(['b_a', 'b_b'], listenerAB)

    const initialB = [makeVal('b_b', 'p1', 'keep')]
    store.setMap({
      b_a: [makeVal('b_a', 'p1', 'v1')],
      b_b: initialB,
    })
    expect(listenerA).toHaveBeenCalledTimes(1)
    expect(listenerB).toHaveBeenCalledTimes(1)
    expect(listenerAB).toHaveBeenCalledTimes(1)

    const revABefore = store.getRevisionForBlocks(['b_a'])
    const revBBefore = store.getRevisionForBlocks(['b_b'])

    // Update ONLY b_a while preserving b_b reference
    store.setMap({
      b_a: [makeVal('b_a', 'p1', 'v2')],
      b_b: initialB,
    })

    expect(listenerA).toHaveBeenCalledTimes(2)
    expect(listenerB).toHaveBeenCalledTimes(1) // NOT notified
    expect(listenerAB).toHaveBeenCalledTimes(2)
    expect(store.getRevisionForBlocks(['b_a'])).toBe(revABefore + 1)
    expect(store.getRevisionForBlocks(['b_b'])).toBe(revBBefore)

    // Unsubscribing stops further notifications
    unsubA()
    store.setMap({
      b_a: [makeVal('b_a', 'p1', 'v3')],
      b_b: initialB,
    })
    expect(listenerA).toHaveBeenCalledTimes(2)
    expect(listenerAB).toHaveBeenCalledTimes(3)
    expect(listenerB).toHaveBeenCalledTimes(1)
  })
})
