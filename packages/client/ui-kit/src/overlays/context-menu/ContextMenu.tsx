import {
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from 'react';
import { ChevronRight } from '../../icons';
import { useMountEffect } from '@repo/shared/react';
import {
  useFloating,
  useInteractions,
  useRole,
  useClick,
  useListNavigation,
  useTypeahead,
  useHover,
  safePolygon,
  useMergeRefs,
  FloatingPortal,
  FloatingFocusManager,
  FloatingList,
  useListItem,
  FloatingTree,
  FloatingNode,
  useFloatingTree,
  useFloatingNodeId,
  useFloatingParentNodeId,
  autoUpdate,
  type FloatingContext,
  type UseFloatingReturn,
} from '../floating';
import { overlayMiddleware } from '../overlayMiddleware';
import { useOverlayInteractions } from '../useOverlayInteractions';
import { FloatingContainer } from '../../containers/FloatingContainer';
import { menuItemClassName } from '../menuItemClassName';
import {
  MENU_SURFACE_PADDING_CLASS_NAME,
  MENU_ROW_RADIUS_CLASS_NAME,
  MENU_SURFACE_RADIUS,
} from '../menuSurfaceMetrics';
import { cn } from '../../utils/cn';

const SUBMENU_MIN_WIDTH = 200;
const AVAILABLE_MENU_ITEM_SELECTOR =
  '[role="menuitem"]:not(:disabled):not([aria-disabled="true"])';

/**
 * Hover grace before a submenu opens. Exported so a test asserting that a
 * submenu did NOT open can wait this out by name, retuning the delay then
 * retunes the wait instead of silently gutting the negative assertion.
 */
export const SUBMENU_HOVER_OPEN_DELAY_MS = 75;

/** Glass-surface styling shared by the root menu + every submenu panel. */
const MENU_SURFACE_STYLE: CSSProperties = {
  background: 'var(--glass-bg)',
  backdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
  WebkitBackdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
  border: '0.5px solid var(--glass-border)',
  boxShadow: 'var(--glass-shadow)',
};

/**
 * `glass` is the original translucent menu; `toolbar` the light chrome card;
 * `inverted` the dark card the editor's floating menus use (the zoom menu, a
 * floating `Select`).
 */
type MenuAppearance = 'glass' | 'toolbar' | 'inverted';
const MenuAppearanceCtx = createContext<MenuAppearance>('glass');

type GetProps = (
  userProps?: Record<string, unknown>,
) => Record<string, unknown>;

/** Which end of a menu's item list takes focus. */
type MenuItemFocusEnd = 'first' | 'last';

// ---------------------------------------------------------------------------
// Per-level menu context.
//
// One `MenuLevel` is created per menu node (the root menu + every `Sub`). It
// owns that level's `useFloating` + interaction prop-getters + list refs, and
// shares them with the level's reference part (Trigger / SubTrigger) and
// floating part (Content / SubContent), plus every Item registered inside it.
//
// A nested `Sub` reads the *enclosing* level via `MenuLevelCtx` (that is its
// parent) before creating its own level. That's how a `SubTrigger` registers
// as an item in the parent list while also being the reference that opens its
// own submenu (mirrors Floating UI's official nested-menu example).
// ---------------------------------------------------------------------------

interface MenuLevelValue {
  /** This level is the root menu (opened by right-click) vs a nested submenu. */
  isRoot: boolean;
  open: boolean;
  // Named `floating*` (not `refs` / `context`) so the React Compiler's
  // `react-hooks/refs` heuristic, which keys on those property names, doesn't
  // mistake Floating UI's stable handles for React refs read during render.
  floatingRefs: UseFloatingReturn['refs'];
  floatingContext: FloatingContext;
  floatingStyles: UseFloatingReturn['floatingStyles'];
  nodeId: string | undefined;
  getReferenceProps: GetProps;
  getFloatingProps: GetProps;
  getItemProps: GetProps;
  activeIndex: number | null;
  elementsRef: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  labelsRef: React.MutableRefObject<Array<string | null>>;
  /** Root-only: place the menu at the cursor point on right-click. */
  openAt?: (e: React.MouseEvent) => void;
  /**
   * Root-only: register the element of a `ButtonTrigger`, so dismiss can ignore
   * it. A setter rather than the ref itself: the level owns the ref and is the
   * only place that writes it.
   */
  setButtonTrigger?: (node: HTMLElement | null) => void;
  /**
   * Root-only: which end of the list should take focus when the panel next
   * mounts, or `null` for "leave focus alone". A keyboard-opened `ButtonTrigger`
   * records the intent here because the items do not exist yet at key-press
   * time: `Content` reads it back as the panel mounts.
   */
  openFocusEnd?: MenuItemFocusEnd | null;
  /** Root-only: record the focus intent above. */
  setOpenFocusEnd?: (end: MenuItemFocusEnd | null) => void;
}

const MenuLevelCtx = createContext<MenuLevelValue | null>(null);

function useMenuLevel(): MenuLevelValue {
  const ctx = use(MenuLevelCtx);
  if (!ctx)
    throw new Error(
      'ContextMenu compound components must be used within <ContextMenu>',
    );
  return ctx;
}

// Parent-level context: lets a SubTrigger reach the parent menu's item props
// (roving focus + list navigation) while it lives inside its own Sub's level.
const ParentLevelCtx = createContext<MenuLevelValue | null>(null);
function useParentLevel(): MenuLevelValue | null {
  return use(ParentLevelCtx);
}

/**
 * The engine behind one menu level. Wires up `useFloating` with a tree node id,
 * list navigation / typeahead, dismiss + role, and (for submenus) hover +
 * click open. Renders a `MenuLevelCtx` provider over `children` so this level's
 * reference + floating + items can consume the shared handles. The actual DOM
 * (trigger, portalled panel) is rendered by the compound parts.
 */
function MenuLevel({
  children,
  root = false,
  onDismiss,
}: {
  children: ReactNode;
  root?: boolean;
  /** Root-only: see `Root`'s `onDismiss`. */
  onDismiss?: () => void;
}): JSX.Element {
  const tree = useFloatingTree();
  const nodeId = useFloatingNodeId();
  const parentId = useFloatingParentNodeId();
  const isRoot = root;

  // The enclosing level (only meaningful for a Sub; it's the parent menu).
  const enclosingLevel = use(MenuLevelCtx);
  const parentLevel = isRoot ? null : enclosingLevel;

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [openFocusEnd, setOpenFocusEnd] = useState<MenuItemFocusEnd | null>(
    null,
  );

  const elementsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const labelsRef = useRef<Array<string | null>>([]);

  const handleOpenChange = useCallback(
    (next: boolean, event?: Event, reason?: string) => {
      if (!next && reason === 'escape-key') event?.stopPropagation();
      setOpen(next);
      if (!next) {
        setActiveIndex(null);
        setOpenFocusEnd(null);
        if (isRoot) onDismiss?.();
      }
      if (next && !isRoot && tree) {
        tree.events.emit('menuopen', { parentId, nodeId });
      }
    },
    [isRoot, parentId, nodeId, tree, onDismiss],
  );

  const floating = useFloating({
    nodeId,
    open,
    onOpenChange: handleOpenChange,
    placement: isRoot ? 'bottom-start' : 'right-start',
    middleware: overlayMiddleware(),
    whileElementsMounted: autoUpdate,
  });
  const { refs, context, floatingStyles } = floating;

  // Root menu positions against a virtual element at the cursor point. We store
  // the point and re-point on every right-click via `openAt`.
  const openAt = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const x = e.clientX;
      const y = e.clientY;
      refs.setPositionReference({
        getBoundingClientRect: () =>
          DOMRect.fromRect({ x, y, width: 0, height: 0 }),
      });
      setOpen(true);
    },
    [refs],
  );

  const listNavigation = useListNavigation(context, {
    listRef: elementsRef,
    activeIndex,
    nested: !isRoot,
    onNavigate: setActiveIndex,
  });
  const typeahead = useTypeahead(context, {
    listRef: labelsRef,
    activeIndex,
    onMatch: setActiveIndex,
  });
  // A ButtonTrigger is INSIDE the trigger area but OUTSIDE the floating panel,
  // so an outside-press dismiss would fire on pointerdown and the button's own
  // click would reopen the menu it just closed. Registering the element lets
  // dismiss skip it and leaves the toggle to the button.
  const buttonTriggerRef = useRef<HTMLElement | null>(null);
  const setButtonTrigger = useCallback((node: HTMLElement | null) => {
    buttonTriggerRef.current = node;
  }, []);
  const dismiss = useOverlayInteractions(context, nodeId, {
    outsidePress: (event) =>
      !buttonTriggerRef.current?.contains(event.target as Node),
    bubbles: { escapeKey: !isRoot, outsidePress: true },
    capture: { escapeKey: isRoot },
  });
  const role = useRole(context, { role: 'menu' });
  // Submenus open on hover (with a safe-polygon grace area) AND on click of
  // the SubTrigger. The root menu opens only via right-click (`openAt`).
  const hover = useHover(context, {
    enabled: !isRoot,
    delay: { open: SUBMENU_HOVER_OPEN_DELAY_MS },
    handleClose: safePolygon({ blockPointerEvents: true }),
  });
  const click = useClick(context, {
    enabled: !isRoot,
    toggle: false,
    ignoreMouse: false,
  });

  const interactions = useInteractions([
    listNavigation,
    typeahead,
    dismiss,
    role,
    hover,
    click,
  ]);

  const value = useMemo<MenuLevelValue>(
    () => ({
      isRoot,
      open,
      floatingRefs: refs,
      floatingContext: context,
      floatingStyles,
      nodeId,
      getReferenceProps: interactions.getReferenceProps,
      getFloatingProps: interactions.getFloatingProps,
      getItemProps: interactions.getItemProps,
      activeIndex,
      elementsRef,
      labelsRef,
      openAt: isRoot ? openAt : undefined,
      setButtonTrigger: isRoot ? setButtonTrigger : undefined,
      openFocusEnd: isRoot ? openFocusEnd : null,
      setOpenFocusEnd: isRoot ? setOpenFocusEnd : undefined,
    }),
    [
      isRoot,
      open,
      refs,
      context,
      floatingStyles,
      nodeId,
      interactions,
      activeIndex,
      openAt,
      setButtonTrigger,
      openFocusEnd,
    ],
  );

  // Tree coordination: collapse this level when an item is selected anywhere
  // (tree "click"), and close when a SIBLING submenu opens under the same
  // parent (only one branch open at a time). Mount-only subscription. `close`
  // is stable (state setters are), so the subscription never needs to re-run.
  const close = useCallback(() => {
    setOpen(false);
    setActiveIndex(null);
    setOpenFocusEnd(null);
  }, []);
  useTreeCoordination(tree, nodeId, parentId, close);

  return (
    <FloatingNode id={nodeId}>
      <ParentLevelCtx value={parentLevel}>
        <MenuLevelCtx value={value}>{children}</MenuLevelCtx>
      </ParentLevelCtx>
    </FloatingNode>
  );
}

/**
 * Mount-only subscription to the FloatingTree event emitter. `tree` / `nodeId`
 * / `parentId` are stable for the level's lifetime and `close` is a stable
 * `useCallback`, so a mount/unmount effect is the right shape (the project's
 * sanctioned `useMountEffect` escape hatch for pub-sub wiring).
 */
function useTreeCoordination(
  tree: ReturnType<typeof useFloatingTree>,
  nodeId: string | undefined,
  parentId: string | null,
  close: () => void,
): void {
  useMountEffect(() => {
    if (!tree) return;
    const onTreeClick = () => close();
    const onSubOpen = (event: {
      nodeId: string | undefined;
      parentId: string | null;
    }) => {
      if (event.nodeId !== nodeId && event.parentId === parentId) close();
    };
    tree.events.on('click', onTreeClick);
    tree.events.on('menuopen', onSubOpen);
    return () => {
      tree.events.off('click', onTreeClick);
      tree.events.off('menuopen', onSubOpen);
    };
  });
}

// ---------------------------------------------------------------------------
// Root: joins the enclosing overlay tree, or owns one when used standalone.
// ---------------------------------------------------------------------------

function Root({
  children,
  appearance = 'glass',
  onDismiss,
}: {
  children: ReactNode;
  appearance?: MenuAppearance;
  /**
   * The menu closed without a choice: Escape, or a press outside it. A chosen
   * item reports itself through its own `onSelect`. For a menu its owner
   * mounts only while it is open (`OpenAt`), so the owner can unmount it.
   */
  onDismiss?: () => void;
}): JSX.Element {
  const tree = useFloatingTree();
  const menu = (
    <MenuAppearanceCtx value={appearance}>
      <MenuLevel root onDismiss={onDismiss}>
        {children}
      </MenuLevel>
    </MenuAppearanceCtx>
  );
  return tree ? menu : <FloatingTree>{menu}</FloatingTree>;
}

// ---------------------------------------------------------------------------
// Trigger: the right-click surface for the root menu.
// ---------------------------------------------------------------------------

/**
 * Move DOM focus to the first / last non-disabled item of an ALREADY-OPEN
 * level. Reports whether an item took focus, so a caller can leave the key
 * event alone when the panel has nothing focusable in it.
 *
 * Shared by both triggers: the panel is portalled away from either of them, so
 * "step into the list" is the same job whichever opened it.
 */
function focusAvailableItem(
  level: MenuLevelValue,
  end: MenuItemFocusEnd,
): boolean {
  const availableItems = level.elementsRef.current.filter(
    (item): item is HTMLButtonElement => item !== null && !item.disabled,
  );
  const target =
    end === 'first'
      ? availableItems[0]
      : availableItems[availableItems.length - 1];
  if (!target) return false;
  target.focus();
  return true;
}

/** ArrowDown steps to the top of the list, ArrowUp to the bottom. */
function arrowFocusEnd(key: string): MenuItemFocusEnd | null {
  if (key === 'ArrowDown') return 'first';
  if (key === 'ArrowUp') return 'last';
  return null;
}

function Trigger({
  children,
  className,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}): JSX.Element {
  const level = useMenuLevel();
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const end = arrowFocusEnd(event.key);
    if (!level.open || !end) return;
    if (focusAvailableItem(level, end)) event.preventDefault();
  };

  return (
    <div
      className={className}
      style={style}
      onContextMenu={level.openAt}
      onKeyDown={handleKeyDown}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ButtonTrigger: the left-click surface for the root menu.
// ---------------------------------------------------------------------------

/**
 * A menu opened by a left click on a button: the three-dots affordance.
 *
 * A separate component rather than a mode on `Trigger`: the two anchor
 * differently (a cursor point versus the button itself) and respond to
 * different events, so one component with a flag would branch on it everywhere.
 */
function ButtonTrigger({
  children,
  label,
  className,
  disabled = false,
}: {
  children: ReactNode;
  label: string;
  className?: string;
  disabled?: boolean;
}): JSX.Element {
  const level = useMenuLevel();
  const { setButtonTrigger } = level;
  const setRef = useCallback(
    (node: HTMLButtonElement | null) => {
      setButtonTrigger?.(node);
    },
    [setButtonTrigger],
  );

  /** Anchor the menu to the button and open it, focusing `end` of the list. */
  const openMenu = (
    button: HTMLButtonElement,
    end: MenuItemFocusEnd | null,
  ) => {
    level.setOpenFocusEnd?.(end);
    level.floatingRefs.setPositionReference(button);
    level.floatingContext.onOpenChange(true);
  };

  return (
    <button
      type='button'
      ref={setRef}
      disabled={disabled}
      aria-haspopup='menu'
      aria-expanded={level.open}
      aria-label={label}
      className={className}
      onClick={(event) => {
        if (level.open) {
          level.floatingContext.onOpenChange(false);
          return;
        }
        // A click synthesized by Enter / Space (or by assistive tech) reports
        // `detail: 0`; a real pointer click reports 1. Only the keyboard should
        // pull focus into the menu: a mouse user keeps focus on the button.
        openMenu(event.currentTarget, event.detail === 0 ? 'first' : null);
      }}
      onKeyDown={(event) => {
        const end = arrowFocusEnd(event.key);
        if (!end) return;
        event.preventDefault();
        // Already open means it was opened by mouse, so focus is still on the
        // button and the items exist: step straight into them.
        if (level.open) focusAvailableItem(level, end);
        else openMenu(event.currentTarget, end);
      }}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// OpenAt — the root menu opened by a gesture rather than a click.
// ---------------------------------------------------------------------------

/**
 * Open the root menu at a client point as this mounts, focusing its first
 * item — a menu a gesture asks for (a connection dropped on empty canvas)
 * rather than a click on a trigger. Mount it only while the menu should be
 * open, and unmount it from the items' `onSelect` and the root's `onDismiss`.
 */
function OpenAt({ x, y }: { x: number; y: number }): null {
  const level = useMenuLevel();
  useMountEffect(() => {
    level.setOpenFocusEnd?.('first');
    level.floatingRefs.setPositionReference({
      getBoundingClientRect: () =>
        DOMRect.fromRect({ x, y, width: 0, height: 0 }),
    });
    level.floatingContext.onOpenChange(true);
  });
  return null;
}

/**
 * Resolve one end of the panel's available items as the panel mounts, so
 * `FloatingFocusManager` can take initial focus there. The query runs in the
 * callback ref, where the items are already in the DOM: no assumption about
 * when the FloatingList registers them.
 */
function useAvailableItemFocus(level: MenuLevelValue, end: MenuItemFocusEnd) {
  const itemRef = useRef<HTMLButtonElement | null>(null);
  const setFloating = useCallback(
    (node: HTMLElement | null) => {
      level.floatingRefs.setFloating(node);
      const items = node
        ? Array.from(
            node.querySelectorAll<HTMLButtonElement>(
              AVAILABLE_MENU_ITEM_SELECTOR,
            ),
          )
        : [];
      itemRef.current =
        (end === 'first' ? items[0] : items[items.length - 1]) ?? null;
    },
    [level.floatingRefs, end],
  );

  return { itemRef, setFloating };
}

// ---------------------------------------------------------------------------
// Content: the root menu panel (portalled, positioned at the cursor point).
// ---------------------------------------------------------------------------

function Content({
  children,
  initialFocus,
  className,
  matchTriggerWidth = false,
}: {
  children: ReactNode;
  className?: string;
  /** As wide as the button that opened it (a menu standing over its own row). */
  matchTriggerWidth?: boolean;
  /**
   * Native right-click preserves trigger focus by default. A
   * keyboard-triggered surface can focus its first available compound action
   * without depending on a leaf/list index.
   */
  initialFocus?: 'first-item';
}): JSX.Element | null {
  const level = useMenuLevel();
  const tree = useFloatingTree();
  const appearance = use(MenuAppearanceCtx);
  // An explicit `initialFocus` wins. Otherwise a keyboard-opened ButtonTrigger
  // says which end to focus, and anything else (right-click, mouse click on the
  // button) focuses nothing and leaves the caret where the user left it.
  const focusEnd: MenuItemFocusEnd | null =
    initialFocus === 'first-item' ? 'first' : (level.openFocusEnd ?? null);
  const { itemRef, setFloating } = useAvailableItemFocus(
    level,
    focusEnd ?? 'first',
  );

  if (!level.open) return null;

  // The button the menu is anchored to (a right-click anchors to a point instead).
  const reference = level.floatingRefs.reference.current;
  const anchorWidth = matchTriggerWidth
    ? (reference?.getBoundingClientRect().width ?? 0)
    : 0;
  const triggerWidth = anchorWidth > 0 ? anchorWidth : undefined;
  const floatingStyles =
    triggerWidth === undefined
      ? level.floatingStyles
      : {
          ...level.floatingStyles,
          width: triggerWidth,
          minWidth: triggerWidth,
        };

  const floatingProps = level.getFloatingProps({
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      tree?.events.emit('click', null);
    },
  });
  const items = (
    <FloatingList elementsRef={level.elementsRef} labelsRef={level.labelsRef}>
      {children}
    </FloatingList>
  );

  return (
    <FloatingPortal>
      <FloatingFocusManager
        context={level.floatingContext}
        modal={false}
        initialFocus={focusEnd ? itemRef : -1}
      >
        {appearance !== 'glass' ? (
          <FloatingContainer
            elementRef={setFloating}
            radius={MENU_SURFACE_RADIUS}
            tone={appearance === 'inverted' ? 'inverted' : 'light'}
            data-context-menu-content
            data-context-menu-portal=''
            className={cn(
              'z-50 flex min-w-40 flex-col gap-0.5 outline-none',
              surfacePaddingClass(appearance),
              className,
            )}
            style={floatingStyles}
            {...floatingProps}
          >
            {items}
          </FloatingContainer>
        ) : (
          <div
            ref={setFloating}
            data-context-menu-content
            data-context-menu-portal=''
            className={cn(
              'z-50 min-w-[160px] py-1 rounded-lg outline-none',
              className,
            )}
            style={{ ...floatingStyles, ...MENU_SURFACE_STYLE }}
            {...floatingProps}
          >
            {items}
          </div>
        )}
      </FloatingFocusManager>
    </FloatingPortal>
  );
}

// ---------------------------------------------------------------------------
// Menu row: the treatment every row in a menu wears, whether it selects
// something (`Item`) or opens a submenu (`SubTrigger`). The two differ in what
// they DO; a reader scanning the menu cannot tell them apart, so the look, the
// list registration and the disabled state are stated once here.
// ---------------------------------------------------------------------------

const MENU_ROW_BASE = cn(
  'flex w-full items-center px-3 py-1.5 text-label text-left outline-none',
  MENU_ROW_RADIUS_CLASS_NAME,
);
const MENU_ROW_DISABLED = 'text-foreground-muted cursor-default';
const MENU_ROW_ENABLED =
  'text-foreground hover:bg-foreground/8 focus:bg-foreground/8 cursor-default';
const MENU_ROW_DESTRUCTIVE =
  'text-red-400 hover:bg-foreground/8 focus:bg-foreground/8 cursor-default';
/** Lit because list navigation is on it, or, for a trigger, because the
 *  submenu it owns is open. A disabled row is never lit. */
const MENU_ROW_HIGHLIGHTED = 'bg-foreground/8';

/** The inverted card's padding is the zoom menu's; the light card keeps its own. */
function surfacePaddingClass(appearance: MenuAppearance): string {
  return appearance === 'inverted' ? 'p-1.5' : MENU_SURFACE_PADDING_CLASS_NAME;
}

/** Rows on the inverted card: the same row a floating `Select` option wears. */
const INVERTED_ROW_BASE = cn(
  'flex w-full min-h-8 items-center gap-2 px-2.5 py-1.5 text-left text-section-label font-medium text-app-inverted-foreground outline-none transition-colors cursor-default',
  MENU_ROW_RADIUS_CLASS_NAME,
);
const INVERTED_ROW_ENABLED =
  'hover:bg-app-inverted-foreground/10 focus-visible:bg-app-inverted-foreground/10';
const INVERTED_ROW_DISABLED = 'opacity-40';
const INVERTED_ROW_HIGHLIGHTED = 'bg-app-inverted-foreground/10';

function menuRowClass(options: {
  disabled?: boolean;
  destructive?: boolean;
  highlighted: boolean;
  appearance: MenuAppearance;
}): string {
  if (options.appearance === 'inverted') {
    return cn(
      INVERTED_ROW_BASE,
      options.disabled ? INVERTED_ROW_DISABLED : INVERTED_ROW_ENABLED,
      options.destructive && !options.disabled && 'text-red-400',
      !options.disabled && options.highlighted && INVERTED_ROW_HIGHLIGHTED,
    );
  }
  if (options.appearance === 'toolbar') {
    return cn(
      menuItemClassName(
        options.disabled ? 'disabled' : 'interactive',
        undefined,
        {
          density: 'comfortable',
          selectionSurface: 'toolbar',
        },
      ),
      !options.disabled &&
        options.highlighted &&
        'bg-app-control-hover text-foreground',
      options.destructive && !options.disabled && 'text-red-400',
    );
  }
  return cn(
    MENU_ROW_BASE,
    options.disabled
      ? MENU_ROW_DISABLED
      : options.destructive
        ? MENU_ROW_DESTRUCTIVE
        : MENU_ROW_ENABLED,
    !options.disabled && options.highlighted && MENU_ROW_HIGHLIGHTED,
  );
}

/**
 * Register a row with the menu it is an item OF, and report whether list
 * navigation is currently on it.
 *
 * `owningLevel` differs between the two rows and is the reason this is a
 * parameter: an `Item` belongs to the level it renders in, while a `SubTrigger`
 * renders inside the level it OPENS and belongs to the one around it.
 */
function useMenuRow(
  owningLevel: MenuLevelValue | null,
  children: ReactNode,
  disabled: boolean | undefined,
): { ref: (node: HTMLElement | null) => void; isActive: boolean } {
  // A composed child leaves the row without a typeahead label; see `ItemProps`.
  const label = typeof children === 'string' ? children : undefined;
  // `null` keeps a disabled row out of typeahead and list navigation.
  const { ref, index } = useListItem({ label: disabled ? null : label });
  return { ref, isActive: owningLevel?.activeIndex === index };
}

/** The two attributes a disabled row carries: the DOM one that stops the
 *  click, and the data one styling and tests read it by. */
function disabledRowProps(disabled: boolean | undefined) {
  return { 'data-disabled': disabled || undefined, disabled };
}

// ---------------------------------------------------------------------------
// Item: a selectable leaf. Registers with its level's FloatingList.
// ---------------------------------------------------------------------------

interface ItemProps {
  /**
   * Keep this a string. The typeahead label is derived from
   * `typeof children === 'string'`, so a composed child element would silently
   * disable menu typeahead, which is why icons and shortcuts have their own slots.
   */
  children: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /**
   * A keyboard-shortcut hint painted at the trailing edge of the row. Purely
   * decorative: it is hidden from the accessibility tree so the row keeps being
   * called by its command name, and so a screen reader doesn't read the
   * modifier glyphs out as text.
   */
  shortcut?: ReactNode;
  /** Decorative glyph, excluded from the accessible name and typeahead label. */
  icon?: ReactNode;
}

function Item({
  children,
  onSelect,
  destructive,
  disabled,
  shortcut,
  icon,
}: ItemProps): JSX.Element {
  const level = useMenuLevel();
  const tree = useFloatingTree();
  const appearance = use(MenuAppearanceCtx);
  // An Item belongs to the level it renders in.
  const { ref, isActive } = useMenuRow(level, children, disabled);

  return (
    <button
      type='button'
      ref={ref}
      role='menuitem'
      {...disabledRowProps(disabled)}
      className={menuRowClass({
        disabled,
        destructive,
        highlighted: isActive,
        appearance,
      })}
      tabIndex={isActive ? 0 : -1}
      {...level.getItemProps({
        onClick: () => {
          if (disabled) return;
          onSelect();
          // Collapse the entire tree: the "click" event fans out to every
          // level's coordination handler.
          tree?.events.emit('click', null);
        },
      })}
    >
      {icon && (
        <span
          aria-hidden='true'
          className='flex size-3.5 shrink-0 items-center justify-center [&>svg]:size-full'
        >
          {icon}
        </span>
      )}
      {children}
      {shortcut !== undefined && (
        <span
          className={
            appearance === 'toolbar'
              ? 'ml-auto'
              : appearance === 'inverted'
                ? 'ml-auto pl-6 text-app-inverted-foreground/50'
                : 'ml-auto pl-6 text-foreground-muted'
          }
          aria-hidden
        >
          {shortcut}
        </span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Separator.
// ---------------------------------------------------------------------------

function Separator(): JSX.Element {
  return <div className='my-1 h-px bg-foreground/8' role='separator' />;
}

// ---------------------------------------------------------------------------
// Sub / SubTrigger / SubContent: a nested menu level.
// ---------------------------------------------------------------------------

function Sub({ children }: { children: ReactNode }): JSX.Element {
  // Each Sub is its own MenuLevel: useFloatingNodeId() (inside MenuLevel) picks
  // up the parent via the surrounding FloatingNode, so the level renders as a
  // submenu (hover + click open, right placement). MenuLevel also re-provides
  // the enclosing level under ParentLevelCtx so SubTrigger can register in it.
  return <MenuLevel>{children}</MenuLevel>;
}

function SubTrigger({
  children,
  disabled,
}: {
  children: ReactNode;
  /** Nothing inside to offer: the row is shown, greyed and unopenable. */
  disabled?: boolean;
}): JSX.Element {
  const level = useMenuLevel(); // this Sub's own level (the submenu it opens)
  const appearance = use(MenuAppearanceCtx);
  const parentLevel = useParentLevel(); // the menu this trigger is an item of
  // A SubTrigger renders inside the level it OPENS but belongs to the one
  // around it, so the parent is what decides whether navigation is on this row.
  const { ref: listItemRef, isActive } = useMenuRow(
    parentLevel,
    children,
    disabled,
  );

  // A disabled trigger is not this level's floating reference at all. Both
  // halves of "opens the submenu" have to go: `useClick` arrives through the
  // reference PROPS, but `useHover` attaches its mouseenter listeners straight
  // to the reference ELEMENT, so withholding the props alone would leave a
  // greyed row that still opens on hover. `useMergeRefs` skips null entries,
  // and the array keeps its length so its ref-callback deps stay stable.
  const ref = useMergeRefs([
    disabled ? null : level.floatingRefs.setReference,
    listItemRef,
  ]);

  // Compose the parent's item props (roving focus, list nav) with this level's
  // reference props (click to open its submenu).
  const referenceProps = disabled ? {} : level.getReferenceProps();
  const mergedProps = parentLevel
    ? parentLevel.getItemProps(referenceProps)
    : referenceProps;

  return (
    <button
      type='button'
      ref={ref}
      role='menuitem'
      aria-haspopup='menu'
      aria-expanded={disabled ? undefined : level.open}
      {...disabledRowProps(disabled)}
      tabIndex={isActive ? 0 : -1}
      // A trigger also stays lit while the submenu it owns is open, and reserves
      // the trailing edge for its chevron.
      className={cn(
        menuRowClass({
          disabled,
          highlighted: isActive || level.open,
          appearance,
        }),
        'justify-between',
      )}
      {...mergedProps}
    >
      <span>{children}</span>
      <ChevronRight size={12} className='ml-2 opacity-60' aria-hidden />
    </button>
  );
}

function SubContent({ children }: { children: ReactNode }): JSX.Element | null {
  const level = useMenuLevel();
  const appearance = use(MenuAppearanceCtx);
  const { itemRef, setFloating } = useAvailableItemFocus(level, 'first');

  if (!level.open) return null;

  return (
    <FloatingPortal>
      <FloatingFocusManager
        context={level.floatingContext}
        modal={false}
        initialFocus={itemRef}
      >
        {appearance !== 'glass' ? (
          <FloatingContainer
            elementRef={setFloating}
            radius={MENU_SURFACE_RADIUS}
            tone={appearance === 'inverted' ? 'inverted' : 'light'}
            role='menu'
            data-context-menu-portal=''
            className={cn(
              'z-50 flex min-w-[200px] flex-col gap-0.5 outline-none',
              surfacePaddingClass(appearance),
            )}
            style={level.floatingStyles}
            {...level.getFloatingProps()}
          >
            <FloatingList
              elementsRef={level.elementsRef}
              labelsRef={level.labelsRef}
            >
              {children}
            </FloatingList>
          </FloatingContainer>
        ) : (
          <div
            ref={setFloating}
            role='menu'
            data-context-menu-portal=''
            className='z-50 py-1 rounded-lg outline-none'
            style={{
              ...level.floatingStyles,
              minWidth: SUBMENU_MIN_WIDTH,
              ...MENU_SURFACE_STYLE,
            }}
            {...level.getFloatingProps()}
          >
            <FloatingList
              elementsRef={level.elementsRef}
              labelsRef={level.labelsRef}
            >
              {children}
            </FloatingList>
          </div>
        )}
      </FloatingFocusManager>
    </FloatingPortal>
  );
}

// ---------------------------------------------------------------------------
// Export.
// ---------------------------------------------------------------------------

export const ContextMenu = Object.assign(Root, {
  Trigger,
  ButtonTrigger,
  OpenAt,
  Content,
  Item,
  Separator,
  Sub,
  SubTrigger,
  SubContent,
});
