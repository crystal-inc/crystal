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
import { Portal } from '@repo/ui-kit/overlays'
import { ChevronDown } from 'lucide-react'
import { Glass } from '@repo/ui-kit/containers/Glass'
import { cn } from '@repo/ui-kit/utils/cn'
import { useClickOutside } from '@repo/shared/react'
import { useToolbarContext } from '../context/ToolbarContext'
import { useLongPress } from '../hooks/useLongPress'
import { useDropdownPosition } from '../hooks/useDropdownPosition'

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
  const dropdownRef = useRef<HTMLDivElement>(null)

  const closeMenu = useCallback(() => setOpen(false), [])
  useClickOutside(dropdownRef, closeMenu, open)

  const { handleMouseDown, handleMouseUp, didLongPress } = useLongPress(
    useCallback(() => setOpen((prev) => !prev), []),
  )

  const { triggerRef, getDropdownStyle } = useDropdownPosition(state.orientation)

  const handleClick = useCallback(() => {
    if (didLongPress.current) return
    onPrimaryClick?.()
  }, [onPrimaryClick, didLongPress])

  const handleChevronClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    setOpen((prev) => !prev)
  }, [])

  const { trigger, items } = extractSlots(children)
  const isCompact = state.variant === 'compact'

  return (
    <div className="relative flex items-center">
      {/* Trigger — icon+chevron lift on active + dot indicator below the group. */}
      <div
        ref={triggerRef}
        className="relative flex items-center rounded-full"
      >
        <div
          className={`flex items-center transition-transform duration-200 ${active && !isCompact ? '-translate-y-0.5' : ''}`}
        >
          <button
            type="button"
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
            onClick={handleClick}
            className={cn(
              'flex items-center justify-center rounded-full transition-[width,height,color,background-color] duration-300 cursor-pointer',
              isCompact ? 'w-8 h-5 [&_svg]:!w-3.5 [&_svg]:!h-3.5' : 'w-8 h-8',
              active ? 'text-primary [&_svg]:fill-current' : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground',
              className,
            )}
          >
            {trigger}
          </button>

          <button
            type="button"
            onClick={handleChevronClick}
            className={cn(
              'flex items-center justify-center -ml-1 mr-1 cursor-pointer transition-[width,height,color] duration-300',
              isCompact ? 'w-4 h-5' : 'w-4 h-8',
              active ? 'text-primary/60' : 'text-foreground-muted hover:text-foreground',
            )}
          >
            <ChevronDown size={isCompact ? 9 : 10} />
          </button>
        </div>
        {!isCompact && (
          <span
            className={`absolute left-1/2 -translate-x-1/2 top-[calc(50%+10px)] w-1 h-1 rounded-full bg-primary pointer-events-none transition-all duration-150 ${
              active ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
            }`}
          />
        )}
      </div>

      {/* Dropdown — portaled to body so Glass backdrop-filter works against the canvas */}
      {open && (
        <Portal>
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
          </Glass>
        </Portal>
      )}
    </div>
  )
}

// Export as compound
export const ToolbarMenu = Object.assign(ToolbarMenuRoot, {
  Trigger: MenuTrigger,
  Items: MenuItems,
})
