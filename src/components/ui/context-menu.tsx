import * as React from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'

export type ContextMenuItem =
  | {
      type?: 'item'
      id?: string
      label: string
      icon?: React.ReactNode
      shortcut?: string
      variant?: 'default' | 'destructive'
      disabled?: boolean
      onSelect: () => void
    }
  | {
      type: 'separator'
      id?: string
    }

interface ContextMenuState {
  x: number
  y: number
  items: ContextMenuItem[]
}

export interface ContextMenuContextValue {
  openContextMenu: (
    event: React.MouseEvent | { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void },
    items: ContextMenuItem[]
  ) => void
  closeContextMenu: () => void
}

const NOOP_CONTEXT_MENU: ContextMenuContextValue = {
  openContextMenu: () => {},
  closeContextMenu: () => {},
}

const ContextMenuContext = React.createContext<ContextMenuContextValue>(NOOP_CONTEXT_MENU)

function normalizeItems(items: ContextMenuItem[]): ContextMenuItem[] {
  const result: ContextMenuItem[] = []
  for (const item of items) {
    if (item.type === 'separator') {
      if (result.length === 0 || result[result.length - 1].type === 'separator') {
        continue
      }
      result.push(item)
    } else {
      result.push(item)
    }
  }
  while (result.length > 0 && result[result.length - 1].type === 'separator') {
    result.pop()
  }
  return result
}

export const ContextMenuProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [menuState, setMenuState] = React.useState<ContextMenuState | null>(null)
  const [coords, setCoords] = React.useState<{ left: number; top: number } | null>(null)
  const menuRef = React.useRef<HTMLDivElement>(null)

  const closeContextMenu = React.useCallback(() => {
    setMenuState(null)
    setCoords(null)
  }, [])

  const openContextMenu = React.useCallback<ContextMenuContextValue['openContextMenu']>(
    (event, rawItems) => {
      event.preventDefault?.()
      event.stopPropagation?.()
      const items = normalizeItems(rawItems)
      if (items.length === 0) {
        closeContextMenu()
        return
      }
      setCoords({ left: event.clientX, top: event.clientY })
      setMenuState({ x: event.clientX, y: event.clientY, items })
    },
    [closeContextMenu]
  )

  React.useLayoutEffect(() => {
    if (!menuState || !menuRef.current || typeof window === 'undefined') return
    const rect = menuRef.current.getBoundingClientRect()
    const pad = 8
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad)
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad)
    const left = Math.min(Math.max(pad, menuState.x), maxLeft)
    const top = Math.min(Math.max(pad, menuState.y), maxTop)
    setCoords({ left, top })
  }, [menuState])

  React.useEffect(() => {
    if (!menuState) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeContextMenu()
      }
    }

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      closeContextMenu()
    }

    const handleScrollOrResize = () => {
      closeContextMenu()
    }

    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('resize', handleScrollOrResize)
    window.addEventListener('scroll', handleScrollOrResize, true)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('resize', handleScrollOrResize)
      window.removeEventListener('scroll', handleScrollOrResize, true)
    }
  }, [menuState, closeContextMenu])

  const value = React.useMemo<ContextMenuContextValue>(
    () => ({ openContextMenu, closeContextMenu }),
    [openContextMenu, closeContextMenu]
  )

  return (
    <ContextMenuContext.Provider value={value}>
      {children}
      {typeof document !== 'undefined' &&
        menuState &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-slot="context-menu-content"
            data-testid="global-context-menu"
            style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[90] min-w-[10rem] overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95 duration-100"
          >
            {menuState.items.map((item, idx) => {
              if (item.type === 'separator') {
                return (
                  <div
                    key={item.id ?? `sep-${idx}`}
                    role="separator"
                    data-slot="context-menu-separator"
                    className="-mx-1 my-1 h-px bg-border"
                  />
                )
              }

              const isDestructive = item.variant === 'destructive'
              return (
                <button
                  key={item.id ?? `item-${idx}`}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  data-slot="context-menu-item"
                  data-variant={item.variant ?? 'default'}
                  data-testid={item.id ? `context-menu-item-${item.id}` : undefined}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (item.disabled) return
                    closeContextMenu()
                    item.onSelect()
                  }}
                  className={cn(
                    'relative flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-xs outline-none select-none transition-colors',
                    isDestructive
                      ? 'text-destructive hover:bg-destructive/10 hover:text-destructive focus:bg-destructive/10 focus:text-destructive'
                      : 'text-popover-foreground hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground',
                    item.disabled && 'pointer-events-none opacity-50'
                  )}
                >
                  {item.icon && (
                    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5">
                      {item.icon}
                    </span>
                  )}
                  <span className="flex-1 truncate text-left">{item.label}</span>
                  {item.shortcut && (
                    <span className="ml-auto text-[10px] tracking-widest text-muted-foreground">
                      {item.shortcut}
                    </span>
                  )}
                </button>
              )
            })}
          </div>,
          document.body
        )}
    </ContextMenuContext.Provider>
  )
}

export function useContextMenu(): ContextMenuContextValue {
  return React.useContext(ContextMenuContext)
}
