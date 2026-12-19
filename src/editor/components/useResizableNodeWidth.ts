import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { snapBoxWidth } from '../extensions/BoxBlock'

export function useResizableNodeWidth({
  wrapperRef,
  attrWidth,
  onCommitWidth,
}: {
  wrapperRef: React.RefObject<HTMLDivElement | null>
  attrWidth: number
  onCommitWidth: (width: number) => void
}) {
  const cleanupResizeRef = useRef<(() => void) | null>(null)
  const [previewWidth, setPreviewWidth] = useState<number | null>(null)
  const [isResizing, setIsResizing] = useState(false)
  const activeWidth = previewWidth ?? attrWidth

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return
    const outer = wrapper.parentElement
    if (outer && outer.classList.contains('react-renderer')) {
      outer.style.width = `${activeWidth}%`
      outer.style.flex = `0 0 ${activeWidth}%`
      outer.style.boxSizing = 'border-box'
      outer.style.minWidth = '0'
    }
  }, [wrapperRef, activeWidth])

  useEffect(() => {
    return () => {
      cleanupResizeRef.current?.()
    }
  }, [])

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()

    const wrapper = wrapperRef.current
    if (!wrapper) return
    const outer = wrapper.parentElement
    const rowContainer = outer?.classList.contains('react-renderer')
      ? outer.parentElement
      : outer
    const containerWidth = rowContainer?.getBoundingClientRect().width ?? 0
    if (containerWidth <= 0) return

    cleanupResizeRef.current?.()

    const startX = e.clientX
    const startWidth = attrWidth
    let latestWidth = startWidth

    setIsResizing(true)
    setPreviewWidth(startWidth)

    const onPointerMove = (moveEvent: PointerEvent) => {
      const deltaPercent = ((moveEvent.clientX - startX) / containerWidth) * 100
      const nextWidth = snapBoxWidth(startWidth + deltaPercent, moveEvent.altKey)
      latestWidth = nextWidth
      setPreviewWidth(nextWidth)
    }

    const finish = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      cleanupResizeRef.current = null
      setIsResizing(false)
      setPreviewWidth(null)
      if (latestWidth !== attrWidth) {
        onCommitWidth(latestWidth)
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

  return {
    activeWidth,
    isResizing,
    handleResizePointerDown,
  }
}
