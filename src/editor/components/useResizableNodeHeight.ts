import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import {
  MIN_BOX_HEIGHT,
  clampBoxHeightDrag,
  resolveBoxHeightDoubleClick,
} from '../extensions/BoxBlock'

export function useResizableNodeHeight({
  cardRef,
  scrollRef,
  attrHeight,
  attrLastHeight,
  collapsed,
  onCommitHeight,
}: {
  cardRef: React.RefObject<HTMLDivElement | null>
  scrollRef: React.RefObject<HTMLDivElement | null>
  attrHeight: number | null
  attrLastHeight: number | null
  collapsed: boolean
  onCommitHeight: (patch: { height: number | null; lastHeight?: number | null }) => void
}) {
  const cleanupResizeRef = useRef<(() => void) | null>(null)
  const [previewHeight, setPreviewHeight] = useState<number | null | undefined>(undefined)
  const [isResizing, setIsResizing] = useState(false)
  const [isAtNaturalMax, setIsAtNaturalMax] = useState(false)

  const activeHeight = isResizing ? (previewHeight ?? null) : attrHeight

  useEffect(() => {
    return () => {
      cleanupResizeRef.current?.()
    }
  }, [])

  const handleHeightResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || collapsed) return
    e.preventDefault()
    e.stopPropagation()

    const cardEl = cardRef.current
    const scrollEl = scrollRef.current
    if (!cardEl || !scrollEl) return

    const currentCardHeight = Math.round(cardEl.getBoundingClientRect().height)
    const nonScrollHeight = Math.max(0, cardEl.offsetHeight - scrollEl.offsetHeight)
    const naturalMaxHeight = Math.max(
      currentCardHeight,
      Math.ceil(nonScrollHeight + scrollEl.scrollHeight)
    )
    const effectiveMinHeight = Math.min(
      naturalMaxHeight,
      Math.max(MIN_BOX_HEIGHT, nonScrollHeight + 44)
    )

    if (naturalMaxHeight <= effectiveMinHeight) return

    cleanupResizeRef.current?.()

    const startY = e.clientY
    const startHeight = Math.min(currentCardHeight, naturalMaxHeight)
    let hasMoved = false
    let latestHeight = startHeight
    let latestIsAtMax = attrHeight == null

    const onPointerMove = (moveEvent: PointerEvent) => {
      const deltaY = moveEvent.clientY - startY
      if (!hasMoved && Math.abs(deltaY) < 2) return
      hasMoved = true

      const clamped = clampBoxHeightDrag(
        startHeight + deltaY,
        naturalMaxHeight,
        effectiveMinHeight
      )
      latestHeight = clamped.height
      latestIsAtMax = clamped.isAtMax
      setIsResizing(true)
      setIsAtNaturalMax(clamped.isAtMax)
      setPreviewHeight(clamped.isAtMax ? null : clamped.height)
    }

    const finish = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      cleanupResizeRef.current = null
      setIsResizing(false)
      setIsAtNaturalMax(false)
      setPreviewHeight(undefined)

      if (!hasMoved) return
      if (latestIsAtMax) {
        if (attrHeight !== null) {
          onCommitHeight({
            height: null,
            lastHeight: attrLastHeight ?? attrHeight,
          })
        }
      } else if (latestHeight !== attrHeight) {
        onCommitHeight({
          height: latestHeight,
          lastHeight: latestHeight,
        })
      }
    }

    cleanupResizeRef.current = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  const handleHeightResizeDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    if (collapsed) return
    onCommitHeight(resolveBoxHeightDoubleClick(attrHeight, attrLastHeight))
  }

  return {
    activeHeight,
    isResizingHeight: isResizing,
    isAtNaturalMax,
    handleHeightResizePointerDown,
    handleHeightResizeDoubleClick,
  }
}
