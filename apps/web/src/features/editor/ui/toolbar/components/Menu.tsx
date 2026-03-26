import { useState, useRef, useCallback, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { Popover } from '@repo/ui-kit/containers/Popover'
import { useClickOutside } from '@/shared/hooks/useClickOutside'
import { useToolbarContext } from '../context/ToolbarContext'

const LONG_PRESS_MS = 300

export interface ToolbarMenuItem {
  id: string
  label: string
  icon: React.ComponentType<{ size?: number }>
  shortcut?: string[]
  active?: boolean
}

interface ToolbarMenuProps {
  active?: boolean
  onPrimaryClick?: () => void
  items: ToolbarMenuItem[]
  onItemSelect?: (id: string) => void
  children: ReactNode
  title?: string
}

export function ToolbarMenu({
  active = false,
  onPrimaryClick,
  items,
  onItemSelect,
  children,
  title,
}: ToolbarMenuProps) {
  const { state } = useToolbarContext()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(null)
  const didLongPress = useRef(false)

  const closeMenu = useCallback(() => setOpen(false), [])
  useClickOutside(containerRef, closeMenu, open)

  const handleMouseDown = useCallback(() => {
    didLongPress.current = false
    longPressTimer.current = setTimeout(() => {
      didLongPress.current = true
      setOpen((prev) => !prev)
    }, LONG_PRESS_MS)
  }, [])

  const handleMouseUp = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }, [])

  const handleClick = useCallback(() => {
    if (didLongPress.current) return
    onPrimaryClick?.()
  }, [onPrimaryClick])

  const handleChevronClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    setOpen((prev) => !prev)
  }, [])

  const handleItemSelect = useCallback(
    (id: string) => {
      onItemSelect?.(id)
      setOpen(false)
    },
    [onItemSelect],
  )

  const isHorizontal = state.orientation === 'horizontal'

  return (
    <div ref={containerRef} className="relative flex items-center">
      <div
        className="relative flex items-center rounded-full transition-all duration-200"
        style={
          active
            ? {
                background: 'var(--primary-gradient)',
                boxShadow: 'var(--primary-shadow)',
              }
            : undefined
        }
      >
        <button
          type="button"
          onClick={handleClick}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          title={title}
          className={`
            flex items-center justify-center w-8 h-8 rounded-full transition-all duration-200 cursor-pointer
            ${active ? 'text-primary-foreground' : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'}
          `}
        >
          {children}
        </button>

        {items.length > 0 && (
          <button
            type="button"
            onClick={handleChevronClick}
            className={`flex items-center justify-center w-4 h-8 -ml-1 mr-1 cursor-pointer transition-colors ${
              active
                ? 'text-primary-foreground/60'
                : 'text-foreground-muted hover:text-foreground'
            }`}
          >
            <ChevronDown size={10} />
          </button>
        )}
      </div>

      {open && items.length > 0 && (
        <div
          className={
            isHorizontal
              ? 'absolute bottom-full left-0 mb-2'
              : 'absolute left-full top-0 ml-2'
          }
        >
          <Popover>
            {items.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleItemSelect(item.id)}
                  className={`
                    flex items-center gap-3 px-4 py-1.5 rounded-full w-full transition-all duration-200 cursor-pointer
                    ${
                      item.active
                        ? 'text-primary-foreground'
                        : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'
                    }
                  `}
                  style={
                    item.active
                      ? {
                          background: 'var(--primary-gradient)',
                          boxShadow: 'var(--primary-shadow)',
                        }
                      : undefined
                  }
                >
                  <Icon size={16} />
                  <span className="text-sm whitespace-nowrap">{item.label}</span>
                </button>
              )
            })}
          </Popover>
        </div>
      )}
    </div>
  )
}
