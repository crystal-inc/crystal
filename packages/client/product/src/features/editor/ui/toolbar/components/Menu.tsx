import {
  useState,
  useCallback,
  useId,
  createContext,
  use,
  Children,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from 'react';
import { OverlayPortal, Tooltip, useOverlay } from '@repo/ui-kit/overlays';
import { ChevronDown } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { cn } from '@repo/ui-kit/utils/cn';
import { formatShortcutKeys } from '@/shared/utils/keyboard';
import { useToolbarContext } from '../context/ToolbarContext';
import { useLongPress } from '../hooks/useLongPress';
import { SelectionBubble } from './SelectionBubble';
import {
  TOOLBAR_MENU_GAP,
  TOOLBAR_SURFACE_PADDING_CLASS_NAME,
  TOOLBAR_SURFACE_RADIUS,
  TOOLBAR_SURFACE_VERTICAL_INSET,
  toolbarControlGeometryClassName,
} from '../metrics';

// --- Menu Context (for children in dropdown mode) ---

interface MenuContextValue {
  closeMenu: () => void;
}

const MenuContext = createContext<MenuContextValue | null>(null);

/** Returns menu context when inside a ToolbarMenu dropdown, null otherwise. */
export function useMenuContext(): MenuContextValue | null {
  return use(MenuContext);
}

// --- Slot markers ---

/** Slot marker for the menu trigger icon. */
function MenuTrigger({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/** Slot marker for dropdown menu items. */
function MenuItems({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

// --- Menu Component ---

export interface ToolbarMenuProps {
  active?: boolean;
  onPrimaryClick?: () => void;
  /** Accessible name of the tool this menu selects — e.g. `'Move'`. It also
   *  derives distinct names for the chevron (`'Move menu'`) and the opened
   *  sub-tool list (`'Move options'`). */
  label?: string;
  shortcut?: string[];
  children: ReactNode;
  className?: string;
}

/** Extract Trigger and Items slots from children */
function extractSlots(children: ReactNode): {
  trigger: ReactNode;
  items: ReactNode;
} {
  let trigger: ReactNode = null;
  let items: ReactNode = null;

  Children.forEach(children, (child) => {
    if (isValidElement(child)) {
      if (child.type === MenuTrigger) {
        trigger = (child as ReactElement<{ children: ReactNode }>).props
          .children;
      } else if (child.type === MenuItems) {
        items = (child as ReactElement<{ children: ReactNode }>).props.children;
      }
    }
  });

  return { trigger, items };
}

/** Split button with click action and long-press/chevron dropdown. */
function ToolbarMenuRoot({
  active = false,
  onPrimaryClick,
  label,
  shortcut,
  children,
  className,
}: ToolbarMenuProps) {
  const {
    state,
    actions: { setOpenMenuId },
  } = useToolbarContext();
  const menuId = useId();
  const [triggerEl, setTriggerEl] = useState<HTMLDivElement | null>(null);
  const open = state.openMenuId === menuId;
  const isCompact = state.variant === 'compact';
  const isUnifiedHorizontal =
    state.orientation === 'horizontal' && state.variant === 'default';

  const toolbarSurface = isUnifiedHorizontal
    ? (triggerEl?.closest<HTMLElement>('[data-floating-container]') ?? null)
    : null;
  const menuRoot = triggerEl?.parentElement ?? null;
  const alignsToolbarStart =
    toolbarSurface !== null && toolbarSurface.firstElementChild === menuRoot;
  const alignsToolbarEnd =
    toolbarSurface !== null && toolbarSurface.lastElementChild === menuRoot;
  const alignsToolbarEdge = alignsToolbarStart || alignsToolbarEnd;
  const overlayAnchor = alignsToolbarEdge ? toolbarSurface : triggerEl;
  const overlayGap = isUnifiedHorizontal
    ? TOOLBAR_MENU_GAP +
      (alignsToolbarEdge ? 0 : TOOLBAR_SURFACE_VERTICAL_INSET)
    : undefined;
  const overlayPlacement =
    state.orientation !== 'horizontal'
      ? 'right-start'
      : alignsToolbarEnd
        ? 'top-end'
        : 'top-start';
  const overlayAlignment = alignsToolbarStart
    ? 'surface-start'
    : alignsToolbarEnd
      ? 'surface-end'
      : 'trigger-start';

  const closeMenu = useCallback(() => setOpenMenuId(null), [setOpenMenuId]);

  const { handleMouseDown, handleMouseUp, didLongPress } = useLongPress(
    useCallback(
      () => setOpenMenuId(open ? null : menuId),
      [menuId, open, setOpenMenuId],
    ),
  );

  // Horizontal toolbar opens the menu above its trigger; vertical opens to the
  // right — matching the previous fixed-position behaviour.
  const { nodeId, setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open,
    onOpenChange: (o) => {
      if (!o) closeMenu();
    },
    anchor: overlayAnchor,
    placement: overlayPlacement,
    role: 'menu',
    gap: overlayGap,
  });

  const handleClick = () => {
    if (didLongPress.current) return;
    closeMenu();
    onPrimaryClick?.();
  };

  const handleChevronClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenMenuId(open ? null : menuId);
  };

  const { trigger, items } = extractSlots(children);
  const ownsSelection =
    isUnifiedHorizontal && active && state.selectionOwner === 'tool';
  const menuLabel = label ? `${label} menu` : undefined;
  const primaryButton = (
    <button
      type='button'
      aria-label={label}
      aria-pressed={label ? active : undefined}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onClick={handleClick}
      className={cn(
        'flex items-center justify-center transition-[width,height,color,background-color] duration-300 cursor-pointer',
        isUnifiedHorizontal ? 'rounded-lg' : 'rounded-full',
        toolbarControlGeometryClassName(isCompact, isUnifiedHorizontal),
        active
          ? isUnifiedHorizontal
            ? 'text-white'
            : 'text-primary [&_svg]:fill-current'
          : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground',
        className,
      )}
    >
      {trigger}
    </button>
  );
  const chevronButton = (
    <button
      type='button'
      aria-label={menuLabel}
      aria-haspopup='menu'
      aria-expanded={open}
      onClick={handleChevronClick}
      className={cn(
        'flex items-center justify-center -ml-1 mr-0.5 cursor-pointer transition-[width,height,color] duration-300',
        isCompact
          ? 'h-5 w-3.5'
          : isUnifiedHorizontal
            ? 'h-10 w-[18px]'
            : 'h-8 w-3.5',
        active
          ? isUnifiedHorizontal
            ? 'text-white'
            : 'text-primary/60'
          : 'text-foreground-muted hover:text-foreground',
      )}
    >
      <ChevronDown size={isCompact ? 9 : 10} />
    </button>
  );

  return (
    <div className='relative flex items-center'>
      <div
        ref={setTriggerEl}
        className={cn(
          'relative flex items-center',
          isUnifiedHorizontal ? 'rounded-lg' : 'rounded-full',
        )}
      >
        {ownsSelection ? <SelectionBubble /> : null}
        <div
          className={cn(
            'relative z-10 flex items-center transition-transform duration-200',
            active && !isCompact && !isUnifiedHorizontal && '-translate-y-0.5',
          )}
        >
          <Tooltip
            text={open ? '' : (label ?? '')}
            shortcut={
              !open && shortcut ? formatShortcutKeys(shortcut) : undefined
            }
          >
            {primaryButton}
          </Tooltip>
          <Tooltip text={open ? '' : (menuLabel ?? '')}>
            {chevronButton}
          </Tooltip>
        </div>
        {!isCompact && !isUnifiedHorizontal && (
          <span
            className={`absolute left-1/2 -translate-x-1/2 top-[calc(50%+10px)] w-1 h-1 rounded-full bg-primary pointer-events-none transition-[opacity,transform] duration-150 ${
              active ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
            }`}
          />
        )}
      </div>

      {/* Dropdown — portaled to body and rendered on the shared opaque app surface. */}
      {open && (
        <OverlayPortal nodeId={nodeId}>
          <div
            ref={setFloating}
            className='z-50 outline-none'
            style={{
              ...floatingStyles,
              borderRadius: TOOLBAR_SURFACE_RADIUS,
              boxShadow: 'var(--floating-shadow)',
            }}
            {...getFloatingProps()}
            aria-label={label ? `${label} options` : undefined}
            data-toolbar-menu-align={overlayAlignment}
            data-toolbar-menu-gap={overlayGap}
          >
            <FloatingContainer
              elevated={false}
              radius={TOOLBAR_SURFACE_RADIUS}
              data-toolbar-menu-surface
              className={cn(
                'flex min-w-40 flex-col gap-0.5',
                TOOLBAR_SURFACE_PADDING_CLASS_NAME,
              )}
            >
              <MenuContext value={{ closeMenu }}>{items}</MenuContext>
            </FloatingContainer>
          </div>
        </OverlayPortal>
      )}
    </div>
  );
}

// Export as compound
export const ToolbarMenu = Object.assign(ToolbarMenuRoot, {
  Trigger: MenuTrigger,
  Items: MenuItems,
});
