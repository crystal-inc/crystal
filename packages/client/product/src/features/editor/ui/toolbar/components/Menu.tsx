import {
  useState,
  useCallback,
  createContext,
  use,
  Children,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from 'react'
import { FloatingPortal, useOverlay } from '@repo/ui-kit/overlays'
import { ChevronDown } from 'lucide-react'
import { Glass } from '@repo/ui-kit/containers/Glass'
import { cn } from '@repo/ui-kit/utils/cn'
import { useToolbarContext } from '../context/ToolbarContext'
import { useLongPress } from '../hooks/useLongPress'
import { SelectionBubble } from './SelectionBubble'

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
  const [triggerEl, setTriggerEl] = useState<HTMLDivElement | null>(null)

  const closeMenu = useCallback(() => setOpen(false), [])

  const { handleMouseDown, handleMouseUp, didLongPress } = useLongPress(
    useCallback(() => setOpen((prev) => !prev), []),
  )

  // Horizontal toolbar opens the menu above its trigger; vertical opens to the
  // right — matching the previous fixed-position behaviour.
  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open,
    onOpenChange: (o) => { if (!o) setOpen(false) },
    anchor: triggerEl,
    placement: state.orientation === 'horizontal' ? 'top-start' : 'right-start',
    role: 'menu',
  })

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
  const isUnifiedHorizontal = state.orientation === 'horizontal' && state.variant === 'default'
  const ownsSelection = isUnifiedHorizontal && active && state.selectionOwner === 'tool'

  return (
    <div className="relative flex items-center">
      {/* The selection wrapper spans both the primary trigger and chevron. */}
      <div
        ref={setTriggerEl}
        className="relative flex items-center rounded-full"
      >
        {ownsSelection ? <SelectionBubble /> : null}
        <div
          className={cn(
            'relative z-10 flex items-center transition-transform duration-200',
            active && !isCompact && !isUnifiedHorizontal && '-translate-y-0.5',
          )}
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
        {!isCompact && !isUnifiedHorizontal && (
          <span
            className={`absolute left-1/2 -translate-x-1/2 top-[calc(50%+10px)] w-1 h-1 rounded-full bg-primary pointer-events-none transition-all duration-150 ${
              active ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
            }`}
          />
        )}
      </div>

      {/* Dropdown — portaled to body so Glass backdrop-filter works against the canvas */}
      {open && (
        <FloatingPortal>
          <Glass>
            <div
              ref={setFloating}
              className="flex flex-col gap-0.5 rounded-3xl p-1.5"
              style={floatingStyles}
              {...getFloatingProps()}
            >
              <MenuContext value={{ closeMenu }}>
                {items}
              </MenuContext>
            </div>
          </Glass>
        </FloatingPortal>
      )}
    </div>
  )
}

// Export as compound
export const ToolbarMenu = Object.assign(ToolbarMenuRoot, {
  Trigger: MenuTrigger,
  Items: MenuItems,
})
