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
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import { Glass } from '@repo/ui-kit/containers/Glass'
import { cn } from '@repo/ui-kit/utils/cn'
import { useClickOutside } from '@/shared/hooks/useClickOutside'
import { useToolbarContext } from '../context/ToolbarContext'

const LONG_PRESS_MS = 300

// --- Menu Context (for children in dropdown mode) ---

interface MenuContextValue {
  closeMenu: () => void
}

const MenuContext = createContext<MenuContextValue | null>(null)

/** Returns menu context when inside a ToolbarMenu dropdown, null otherwise. */
export function useMenuContext(): MenuContextValue | null {
  return use(MenuContext)
}

// --- Slot markers ---

/** Slot marker for the menu trigger icon. */
function MenuTrigger({ children }: { children: ReactNode }) {
  return <>{children}</>
}

/** Slot marker for dropdown menu items. */
function MenuItems({ children }: { children: ReactNode }) {
  return <>{children}</>
}

// --- Menu Component ---

interface ToolbarMenuProps {
  active?: boolean
  onPrimaryClick?: () => void
  children: ReactNode
  className?: string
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

/** Split button with click action and long-press/chevron dropdown. */
function ToolbarMenuRoot({ active = false, onPrimaryClick, children, className }: ToolbarMenuProps) {
  const { state } = useToolbarContext()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLDivElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(null)
  const didLongPress = useRef(false)

  const closeMenu = useCallback(() => setOpen(false), [])
  useClickOutside(dropdownRef, closeMenu, open)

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

  // Calculate dropdown position from trigger's bounding rect
  const getDropdownStyle = (): React.CSSProperties => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return { position: 'fixed' }

    if (isHorizontal) {
      return {
        position: 'fixed',
        left: rect.left,
        bottom: window.innerHeight - rect.top + 8,
        zIndex: 60,
      }
    }
    return {
      position: 'fixed',
      left: rect.right + 8,
      top: rect.top,
      zIndex: 60,
    }
  }

  return (
    <div className="relative flex items-center">
      {/* Trigger */}
      <div
        ref={triggerRef}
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
          className={cn(
            'flex items-center justify-center w-8 h-8 rounded-full transition-all duration-200 cursor-pointer',
            active ? 'text-primary-foreground' : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground',
            className,
          )}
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

      {/* Dropdown — portaled to body so Glass backdrop-filter works against the canvas */}
      {open && createPortal(
        <Glass>
          <div
            ref={dropdownRef}
            className="flex flex-col gap-0.5 rounded-3xl p-1.5"
            style={getDropdownStyle()}
          >
            <MenuContext value={{ closeMenu }}>
              {items}
            </MenuContext>
          </div>
        </Glass>,
        document.body,
      )}
    </div>
  )
}

// Export as compound
export const ToolbarMenu = Object.assign(ToolbarMenuRoot, {
  Trigger: MenuTrigger,
  Items: MenuItems,
})
