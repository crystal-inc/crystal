import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
  type JSX,
} from 'react';
import { Portal } from '../Portal';
import { useContextMenu } from './useContextMenu';
import { cn } from '../../utils/cn';

interface ContextMenuContext {
  isOpen: boolean;
  x: number;
  y: number;
  open: (e: React.MouseEvent) => void;
  close: () => void;
  menuRef: React.RefObject<HTMLDivElement | null>;
}

const Ctx = createContext<ContextMenuContext | null>(null);

function useCtx() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('ContextMenu compound components must be used within <ContextMenu>');
  return ctx;
}

// --- Root ---

function Root({ children }: { children: ReactNode }): JSX.Element {
  const { state, menuRef, open, close } = useContextMenu();
  return (
    <Ctx value={{ isOpen: state.isOpen, x: state.x, y: state.y, open, close, menuRef }}>
      {children}
    </Ctx>
  );
}

// --- Trigger ---

function Trigger({ children }: { children: ReactNode }): JSX.Element {
  const { open } = useCtx();
  return (
    <div onContextMenu={open}>
      {children}
    </div>
  );
}

// --- Content ---

function Content({ children }: { children: ReactNode }): JSX.Element | null {
  const { isOpen, x, y, menuRef, close } = useCtx();
  const posRef = useRef<{ left: number; top: number }>({ left: x, top: y });

  useEffect(() => {
    if (!isOpen || !menuRef.current) return;
    const menu = menuRef.current;
    const rect = menu.getBoundingClientRect();
    let left = x;
    let top = y;

    if (left + rect.width > window.innerWidth) {
      left = x - rect.width;
    }
    if (top + rect.height > window.innerHeight) {
      top = y - rect.height;
    }
    left = Math.max(0, left);
    top = Math.max(0, top);

    posRef.current = { left, top };
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }, [isOpen, x, y, menuRef]);

  if (!isOpen) return null;

  return (
    <Portal>
      <div
        ref={menuRef}
        className="fixed z-50 min-w-[160px] py-1 rounded-lg"
        style={{
          left: x,
          top: y,
          background: 'var(--glass-bg)',
          backdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
          WebkitBackdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
          border: '0.5px solid var(--glass-border)',
          boxShadow: 'var(--glass-shadow)',
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          close();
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
  const { close } = useCtx();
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
        close();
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
