import { useAppStore } from '../../store/useAppStore'

let closeTimer: ReturnType<typeof setTimeout> | null = null

function clearTimer() {
  if (closeTimer !== null) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
}

export function openSidebarPeek(): void {
  clearTimer()
  const state = useAppStore.getState()
  if (state.isSidebarCollapsed) {
    state.setSidebarHoverOpen(true)
  }
}

export function cancelCloseSidebarPeek(): void {
  clearTimer()
}

export function scheduleCloseSidebarPeek(delayMs = 220): void {
  clearTimer()
  closeTimer = setTimeout(() => {
    closeTimer = null
    const state = useAppStore.getState()
    if (state.isSidebarCollapsed && state.isSidebarHoverOpen) {
      state.setSidebarHoverOpen(false)
    }
  }, delayMs)
}

export function closeSidebarPeekImmediately(): void {
  clearTimer()
  const state = useAppStore.getState()
  if (state.isSidebarHoverOpen) {
    state.setSidebarHoverOpen(false)
  }
}
