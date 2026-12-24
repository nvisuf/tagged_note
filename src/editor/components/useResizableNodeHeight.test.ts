import React from 'react'
import { act, fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_BOX_HEIGHT } from '../extensions/BoxBlock'
import { useResizableNodeHeight } from './useResizableNodeHeight'

interface HarnessProps {
  attrHeight: number | null
  attrLastHeight: number | null
  collapsed?: boolean
  cardHeight: number
  cardOffsetHeight?: number
  scrollOffsetHeight: number
  scrollHeight: number
  onCommitHeight: (patch: { height: number | null; lastHeight?: number | null }) => void
}

const Harness: React.FC<HarnessProps> = ({
  attrHeight,
  attrLastHeight,
  collapsed = false,
  cardHeight,
  cardOffsetHeight,
  scrollOffsetHeight,
  scrollHeight,
  onCommitHeight,
}) => {
  const cardRef = React.useRef<HTMLDivElement>(null)
  const scrollRef = React.useRef<HTMLDivElement>(null)

  React.useLayoutEffect(() => {
    if (cardRef.current) {
      cardRef.current.getBoundingClientRect = () =>
        ({
          height: cardHeight,
          width: 400,
          top: 0,
          left: 0,
          right: 400,
          bottom: cardHeight,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect
      Object.defineProperty(cardRef.current, 'offsetHeight', {
        configurable: true,
        value: cardOffsetHeight ?? cardHeight,
      })
    }
    if (scrollRef.current) {
      Object.defineProperty(scrollRef.current, 'offsetHeight', {
        configurable: true,
        value: scrollOffsetHeight,
      })
      Object.defineProperty(scrollRef.current, 'scrollHeight', {
        configurable: true,
        value: scrollHeight,
      })
    }
  }, [cardHeight, cardOffsetHeight, scrollOffsetHeight, scrollHeight])

  const {
    activeHeight,
    isResizingHeight,
    isAtNaturalMax,
    handleHeightResizePointerDown,
    handleHeightResizeDoubleClick,
  } = useResizableNodeHeight({
    cardRef,
    scrollRef,
    attrHeight,
    attrLastHeight,
    collapsed,
    onCommitHeight,
  })

  return React.createElement(
    'div',
    {
      ref: cardRef,
      'data-testid': 'card',
      'data-active-height': activeHeight === null ? 'auto' : String(activeHeight),
      'data-resizing': String(isResizingHeight),
      'data-at-max': String(isAtNaturalMax),
    },
    React.createElement('div', { ref: scrollRef, 'data-testid': 'scroll' }),
    React.createElement('div', {
      'data-testid': 'handle',
      onPointerDown: handleHeightResizePointerDown,
      onDoubleClick: handleHeightResizeDoubleClick,
    })
  )
}

function dispatchPointer(target: EventTarget, type: string, init: { button?: number; clientY: number }) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    clientY: init.clientY,
  })
  target.dispatchEvent(event)
}

describe('useResizableNodeHeight', () => {
  it('shrinks height on upward drag and commits { height, lastHeight } on release', () => {
    const onCommitHeight = vi.fn()
    const { getByTestId } = render(
      React.createElement(Harness, {
        attrHeight: null,
        attrLastHeight: null,
        cardHeight: 400,
        scrollOffsetHeight: 370,
        scrollHeight: 370,
        onCommitHeight,
      })
    )

    const handle = getByTestId('handle')
    const card = getByTestId('card')

    act(() => {
      dispatchPointer(handle, 'pointerdown', { button: 0, clientY: 500 })
      dispatchPointer(window, 'pointermove', { clientY: 350 })
    })

    expect(card.getAttribute('data-resizing')).toBe('true')
    expect(card.getAttribute('data-active-height')).toBe('250')
    expect(card.getAttribute('data-at-max')).toBe('false')
    expect(onCommitHeight).not.toHaveBeenCalled()

    act(() => {
      dispatchPointer(window, 'pointerup', { clientY: 350 })
    })

    expect(onCommitHeight).toHaveBeenCalledTimes(1)
    expect(onCommitHeight).toHaveBeenCalledWith({ height: 250, lastHeight: 250 })
    expect(card.getAttribute('data-resizing')).toBe('false')
  })

  it('clamps drag to naturalMaxHeight and commits height: null while preserving lastHeight', () => {
    const onCommitHeight = vi.fn()
    const { getByTestId } = render(
      React.createElement(Harness, {
        attrHeight: 200,
        attrLastHeight: 200,
        cardHeight: 200,
        scrollOffsetHeight: 170, // nonScrollHeight = 30
        scrollHeight: 370, // naturalMaxHeight = 400
        onCommitHeight,
      })
    )

    const handle = getByTestId('handle')
    const card = getByTestId('card')

    act(() => {
      dispatchPointer(handle, 'pointerdown', { button: 0, clientY: 200 })
      dispatchPointer(window, 'pointermove', { clientY: 700 })
    })

    expect(card.getAttribute('data-at-max')).toBe('true')
    expect(card.getAttribute('data-active-height')).toBe('auto')

    act(() => {
      dispatchPointer(window, 'pointerup', { clientY: 700 })
    })

    expect(onCommitHeight).toHaveBeenCalledTimes(1)
    expect(onCommitHeight).toHaveBeenCalledWith({ height: null, lastHeight: 200 })
  })

  it('does not commit on click without drag movement and toggles via double-click', () => {
    const onCommitHeight = vi.fn()
    const { getByTestId, rerender } = render(
      React.createElement(Harness, {
        attrHeight: null,
        attrLastHeight: null,
        cardHeight: 400,
        scrollOffsetHeight: 370,
        scrollHeight: 370,
        onCommitHeight,
      })
    )

    const handle = getByTestId('handle')
    act(() => {
      dispatchPointer(handle, 'pointerdown', { button: 0, clientY: 200 })
      dispatchPointer(window, 'pointermove', { clientY: 201 })
      dispatchPointer(window, 'pointerup', { clientY: 201 })
    })
    expect(onCommitHeight).not.toHaveBeenCalled()

    act(() => {
      fireEvent.doubleClick(handle)
    })
    expect(onCommitHeight).toHaveBeenLastCalledWith({
      height: DEFAULT_BOX_HEIGHT,
      lastHeight: DEFAULT_BOX_HEIGHT,
    })

    rerender(
      React.createElement(Harness, {
        attrHeight: 240,
        attrLastHeight: 240,
        cardHeight: 240,
        scrollOffsetHeight: 210,
        scrollHeight: 450,
        onCommitHeight,
      })
    )
    act(() => {
      fireEvent.doubleClick(handle)
    })
    expect(onCommitHeight).toHaveBeenLastCalledWith({ height: null, lastHeight: 240 })

    rerender(
      React.createElement(Harness, {
        attrHeight: null,
        attrLastHeight: 240,
        cardHeight: 480,
        scrollOffsetHeight: 450,
        scrollHeight: 450,
        onCommitHeight,
      })
    )
    act(() => {
      fireEvent.doubleClick(handle)
    })
    expect(onCommitHeight).toHaveBeenLastCalledWith({ height: 240, lastHeight: 240 })
  })
})
