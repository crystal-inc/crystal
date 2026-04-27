import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type JSX,
} from 'react';
import { ChevronRight } from 'lucide-react';
import { Portal } from '../Portal';
import { useContextMenu } from './useContextMenu';
import { useAnchorPosition } from '../../hooks/useAnchorPosition';
import { cn } from '../../utils/cn';

const SUBMENU_MIN_WIDTH = 200;

interface ContextMenuContextValue {
  state: {
    isOpen: boolean;
    x: number;
    y: number;
  };
  actions: {
    open: (e: React.MouseEvent) => void;
    close: () => void;
  };
  meta: {
    menuRef: React.RefObject<HTMLDivElement | null>;
  };
}

const Ctx = createContext<ContextMenuContextValue | null>(null);

function useCtx() {
  const ctx = use(Ctx);
  if (!ctx) throw new Error('ContextMenu compound components must be used within <ContextMenu>');
  return ctx;
}

// --- Root ---

function Root({ children }: { children: ReactNode }): JSX.Element {
  const { state, menuRef, open, close } = useContextMenu();
  return (
    <Ctx value={{ state, actions: { open, close }, meta: { menuRef } }}>
      {children}
    </Ctx>
  );
}

// --- Trigger ---

function Trigger({ children }: { children: ReactNode }): JSX.Element {
  const { actions } = useCtx();
  return (
    <div onContextMenu={actions.open}>
      {children}
    </div>
  );
}

// --- Content ---

function Content({ children }: { children: ReactNode }): JSX.Element | null {
  const { state, actions, meta } = useCtx();
  const anchor = state.isOpen ? { x: state.x, y: state.y } : undefined;
  const anchorRef = useAnchorPosition(anchor, state.isOpen, meta.menuRef);

  if (!state.isOpen) return null;

  return (
    <Portal>
      <div
        ref={anchorRef}
        className="fixed z-50 min-w-[160px] py-1 rounded-lg"
        style={{
          left: state.x,
          top: state.y,
          visibility: 'hidden',
          background: 'var(--glass-bg)',
          backdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
          WebkitBackdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
          border: '0.5px solid var(--glass-border)',
          boxShadow: 'var(--glass-shadow)',
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          actions.close();
        }}
      >
        {children}
      </div>
    </Portal>
  );
}

// --- Item ---

interface ItemProps {
  children: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
}

function Item({ children, onSelect, destructive, disabled }: ItemProps): JSX.Element {
  const { actions } = useCtx();
  return (
    <button
      type="button"
      data-menu-item
      data-disabled={disabled || undefined}
      disabled={disabled}
      className={cn(
        'flex w-full items-center px-3 py-1.5 text-[11px] text-left outline-none',
        disabled
          ? 'text-foreground-muted cursor-default'
          : destructive
            ? 'text-red-400 hover:bg-foreground/8 focus:bg-foreground/8 cursor-default'
            : 'text-foreground hover:bg-foreground/8 focus:bg-foreground/8 cursor-default',
      )}
      onClick={() => {
        if (disabled) return;
        onSelect();
        actions.close();
      }}
      tabIndex={-1}
    >
      {children}
    </button>
  );
}

// --- Separator ---

function Separator(): JSX.Element {
  return <div className="my-1 h-px bg-foreground/8" />;
}

// --- Sub / SubTrigger / SubContent ---

interface SubContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}

const SubCtx = createContext<SubContextValue | null>(null);

function useSubCtx() {
  const ctx = use(SubCtx);
  if (!ctx)
    throw new Error('ContextMenu.SubTrigger / SubContent must be used within <ContextMenu.Sub>');
  return ctx;
}

function Sub({ children }: { children: ReactNode }): JSX.Element {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  return <SubCtx value={{ open, setOpen, triggerRef }}>{children}</SubCtx>;
}

const SUBMENU_HOVER_OPEN_DELAY_MS = 150;

function SubTrigger({ children }: { children: ReactNode }): JSX.Element {
  const sub = useSubCtx();
  const hoverTimerRef = useRef<number | null>(null);

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  // Cancel any pending open if SubTrigger unmounts mid-hover.
  useEffect(() => clearHoverTimer, []);

  return (
    <button
      ref={sub.triggerRef}
      type="button"
      data-menu-item
      data-submenu-trigger
      className={cn(
        'flex w-full items-center justify-between px-3 py-1.5 text-[11px] text-left outline-none',
        'text-foreground hover:bg-foreground/8 focus:bg-foreground/8 cursor-default',
      )}
      onClick={(e) => {
        e.preventDefault();
        clearHoverTimer();
        sub.setOpen(!sub.open);
      }}
      onMouseEnter={() => {
        clearHoverTimer();
        hoverTimerRef.current = window.setTimeout(() => {
          hoverTimerRef.current = null;
          sub.setOpen(true);
        }, SUBMENU_HOVER_OPEN_DELAY_MS);
      }}
      onMouseLeave={clearHoverTimer}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          // Don't let this bubble to the window-level root handler (which
          // would treat it as a no-op but still consume the event).
          e.preventDefault();
          e.stopPropagation();
          clearHoverTimer();
          sub.setOpen(true);
        }
      }}
      tabIndex={-1}
    >
      <span>{children}</span>
      <ChevronRight size={12} className="ml-2 opacity-60" aria-hidden />
    </button>
  );
}

function SubContent({ children }: { children: ReactNode }): JSX.Element | null {
  const sub = useSubCtx();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Compute portal position from the trigger's bounding rect. Default opens
  // to the right of the trigger; flips to the left if the right edge would
  // overflow the viewport.
  useLayoutEffect(() => {
    if (!sub.open) {
      setPos(null);
      return;
    }
    const updatePos = () => {
      const trigger = sub.triggerRef.current;
      if (!trigger) return;
      const r = trigger.getBoundingClientRect();
      let left = r.right;
      const top = r.top;
      if (left + SUBMENU_MIN_WIDTH > window.innerWidth) {
        left = r.left - SUBMENU_MIN_WIDTH;
      }
      setPos({ left, top });
    };
    updatePos();
  }, [sub.open, sub.triggerRef]);

  // Recompute on viewport resize while the submenu is open.
  useEffect(() => {
    if (!sub.open) return;
    const updatePos = () => {
      const trigger = sub.triggerRef.current;
      if (!trigger) return;
      const r = trigger.getBoundingClientRect();
      let left = r.right;
      const top = r.top;
      if (left + SUBMENU_MIN_WIDTH > window.innerWidth) {
        left = r.left - SUBMENU_MIN_WIDTH;
      }
      setPos({ left, top });
    };
    window.addEventListener('resize', updatePos);
    return () => window.removeEventListener('resize', updatePos);
  }, [sub.open, sub.triggerRef]);

  // After opening, move focus to the first non-disabled item inside the
  // submenu so ArrowDown / ArrowUp cycle within it via the existing
  // window-level handler (which scopes off menuRef and finds the focused
  // item via document.activeElement-relative logic).
  useEffect(() => {
    if (!sub.open) return;
    const first = contentRef.current?.querySelector(
      '[data-menu-item]:not([data-disabled])',
    ) as HTMLElement | null;
    first?.focus();
  }, [sub.open]);

  if (!sub.open || !pos) return null;
  return (
    <Portal>
      <div
        ref={contentRef}
        role="menu"
        data-submenu-content
        data-context-menu-portal=""
        className="fixed z-50 py-1 rounded-lg"
        style={{
          left: pos.left,
          top: pos.top,
          minWidth: SUBMENU_MIN_WIDTH,
          background: 'var(--glass-bg)',
          backdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
          WebkitBackdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
          border: '0.5px solid var(--glass-border)',
          boxShadow: 'var(--glass-shadow)',
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') {
            // Close the submenu and return focus to the parent SubTrigger.
            // Stop propagation so the root window-level handler doesn't react.
            e.preventDefault();
            e.stopPropagation();
            sub.setOpen(false);
            sub.triggerRef.current?.focus();
          }
          // Escape: intentionally NOT stopped — the root window-level handler
          // in useContextMenu closes the whole menu.
        }}
      >
        {children}
      </div>
    </Portal>
  );
}

// --- Export ---

export const ContextMenu = Object.assign(Root, {
  Trigger,
  Content,
  Item,
  Separator,
  Sub,
  SubTrigger,
  SubContent,
});
