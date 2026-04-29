import { useRef, type ReactNode, type JSX, type PointerEvent as ReactPointerEvent, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../utils/cn';
import { Glass } from './Glass';
import { useAnchorPosition } from '../hooks/useAnchorPosition';

interface AnchorPoint {
  x: number;
  y: number;
}

interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** When provided, dialog opens at this position instead of centered. Dialog becomes draggable. */
  anchor?: AnchorPoint;
  /** Close when clicking outside the dialog. Default: false. */
  closeOnOutsideClick?: boolean;
  /**
   * Apply glass-morphism background + blur. Default: true. Set to `false`
   * for nested/secondary dialogs that should render as a plain solid
   * surface over a glass parent.
   */
  glass?: boolean;
  /** Surface alpha override (only when `glass` is true) — see `Glass`. */
  opacity?: number;
  className?: string;
  children: ReactNode;
}

const DRAG_HANDLE = '[data-dialog-header]';

const plainStyle: CSSProperties = {
  background: 'var(--panel-bg, #1e1e1e)',
  border: '0.5px solid var(--panel-separator)',
  boxShadow: '0 8px 32px rgba(0, 0, 0, 0.3)',
};

/** Portal-based dialog with glass morphism styling, Escape-to-close.
 *  Pass `anchor` to open at a specific position and enable dragging. */
export function Dialog({ open, onClose, anchor, closeOnOutsideClick = false, glass = true, opacity, className, children }: DialogProps): JSX.Element | null {
  if (!open) return null;

  const isAnchored = !!anchor;
  const content = <div className={cn('relative rounded-xl', className)}>{children}</div>;
  const wrapped = glass ? <Glass opacity={opacity}>{content}</Glass> : <div style={plainStyle} className="rounded-xl">{content}</div>;

  return createPortal(
    <div
      className={cn(
        'fixed z-50',
        isAnchored ? 'inset-0 pointer-events-none' : 'inset-0 flex items-center justify-center',
      )}
      onPointerDown={(e) => {
        if (closeOnOutsideClick && e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
      tabIndex={-1}
      ref={(el) => {
        // Focus the overlay so Escape works without a prior click — but
        // only when nothing inside the dialog already owns focus. Without
        // this guard the ref callback (which fires on every render) steals
        // focus from any input mid-typing, truncating input to a single
        // character per re-render.
        if (!el || el.contains(el.ownerDocument.activeElement)) return;
        el.focus();
      }}
    >
      {isAnchored ? (
        <DraggableContent anchor={anchor} className={className} glass={glass} opacity={opacity}>
          {children}
        </DraggableContent>
      ) : (
        wrapped
      )}
    </div>,
    document.body,
  );
}

function DraggableContent({
  anchor,
  className,
  glass = true,
  opacity,
  children,
}: {
  anchor: AnchorPoint;
  className?: string;
  glass?: boolean;
  opacity?: number;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useAnchorPosition(anchor, true);
  const dragStart = useRef<{ px: number; py: number; startLeft: number; startTop: number } | null>(null);

  function handlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    // Only drag from header, but not from interactive elements inside it
    if (!target.closest(DRAG_HANDLE)) return;
    if (target.closest('button, input, select, textarea, a')) return;
    const el = containerRef.current;
    if (!el) return;

    e.preventDefault();
    dragStart.current = {
      px: e.clientX,
      py: e.clientY,
      startLeft: parseFloat(el.style.left) || 0,
      startTop: parseFloat(el.style.top) || 0,
    };
    el.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!dragStart.current || !containerRef.current) return;
    const dx = e.clientX - dragStart.current.px;
    const dy = e.clientY - dragStart.current.py;
    containerRef.current.style.left = `${dragStart.current.startLeft + dx}px`;
    containerRef.current.style.top = `${dragStart.current.startTop + dy}px`;
  }

  function handlePointerUp() {
    dragStart.current = null;
  }

  return (
    <div
      ref={(el) => {
        containerRef.current = el;
        anchorRef(el);
      }}
      className="fixed pointer-events-auto"
      style={{
        left: anchor.x,
        top: anchor.y,
        visibility: 'hidden',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {glass ? (
        <Glass opacity={opacity}>
          <div className={cn('relative rounded-xl', className)}>{children}</div>
        </Glass>
      ) : (
        <div style={plainStyle} className="rounded-xl">
          <div className={cn('relative rounded-xl', className)}>{children}</div>
        </div>
      )}
    </div>
  );
}
