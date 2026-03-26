import {
  useState,
  useRef,
  useCallback,
  createContext,
  use,
  Children,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from 'react'
import { ChevronDown } from 'lucide-react'
import { Popover } from '@repo/ui-kit/containers/Popover'
import { useClickOutside } from '@/shared/hooks/useClickOutside'
import { useToolbarContext } from '../context/ToolbarContext'

const LONG_PRESS_MS = 300

// --- Menu Context (for children in dropdown mode) ---

interface MenuContextValue {
  closeMenu: () => void
}

const MenuContext = createContext<MenuContextValue | null>(null)

export function useMenuContext(): MenuContextValue | null {
  return use(MenuContext)
}

// --- Slot markers ---

function MenuTrigger({ children }: { children: ReactNode }) {
  return <>{children}</>
}

function MenuItems({ children }: { children: ReactNode }) {
  return <>{children}</>
}

// --- Menu Component ---

interface ToolbarMenuProps {
  active?: boolean
  onPrimaryClick?: () => void
  children: ReactNode
}

/** Extract Trigger and Items slots from children */
function extractSlots(children: ReactNode): { trigger: ReactNode; items: ReactNode } {
  let trigger: ReactNode = null
  let items: ReactNode = null

  Children.forEach(children, (child) => {
    if (isValidElement(child)) {
      if (child.type === MenuTrigger) {
        trigger = (child as ReactElement<{ children: ReactNode }>).props.children
      } else if (child.type === MenuItems) {
        items = (child as ReactElement<{ children: ReactNode }>).props.children
      }
    }
  })

  return { trigger, items }
}

function ToolbarMenuRoot({ active = false, onPrimaryClick, children }: ToolbarMenuProps) {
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

  const { trigger, items } = extractSlots(children)
  const isHorizontal = state.orientation === 'horizontal'

  return (
    <div ref={containerRef} className="relative flex items-center">
      {/* Trigger */}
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
        <div
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onClick={handleClick}
          className={`
            flex items-center justify-center w-8 h-8 rounded-full transition-all duration-200 cursor-pointer
            ${active ? 'text-primary-foreground' : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'}
          `}
        >
          {trigger}
        </div>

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
      </div>

      {/* Dropdown */}
      {open && (
        <div
          className={
            isHorizontal
              ? 'absolute bottom-full left-0 mb-2'
              : 'absolute left-full top-0 ml-2'
          }
        >
          <Popover className="bg-[var(--bg)]">
            <MenuContext value={{ closeMenu }}>
              {items}
            </MenuContext>
          </Popover>
        </div>
      )}
    </div>
  )
}

// Export as compound
export const ToolbarMenu = Object.assign(ToolbarMenuRoot, {
  Trigger: MenuTrigger,
  Items: MenuItems,
})
