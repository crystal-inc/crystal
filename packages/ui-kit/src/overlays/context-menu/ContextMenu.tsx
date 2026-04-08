import {
  createContext,
  use,
  useEffect,
  useRef,
  type ReactNode,
  type JSX,
} from 'react';
import { Portal } from '../Portal';
import { useContextMenu } from './useContextMenu';
import { cn } from '../../utils/cn';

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
  const posRef = useRef<{ left: number; top: number }>({ left: state.x, top: state.y });

  useEffect(() => {
    if (!state.isOpen || !meta.menuRef.current) return;
    const menu = meta.menuRef.current;
    const rect = menu.getBoundingClientRect();
    let left = state.x;
    let top = state.y;

    if (left + rect.width > window.innerWidth) {
      left = state.x - rect.width;
    }
    if (top + rect.height > window.innerHeight) {
      top = state.y - rect.height;
    }
    left = Math.max(0, left);
    top = Math.max(0, top);

    posRef.current = { left, top };
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }, [state.isOpen, state.x, state.y, meta.menuRef]);

  if (!state.isOpen) return null;

  return (
    <Portal>
      <div
        ref={meta.menuRef}
        className="fixed z-50 min-w-[160px] py-1 rounded-lg"
        style={{
          left: state.x,
          top: state.y,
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

// --- Export ---

export const ContextMenu = Object.assign(Root, {
  Trigger,
  Content,
  Item,
  Separator,
});
