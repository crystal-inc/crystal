import { useState, useRef, type ReactNode, type JSX, type PointerEvent as ReactPointerEvent } from 'react';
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
  className?: string;
  children: ReactNode;
}

const INTERACTIVE = 'button, input, select, textarea, [data-menu-item], a';

/** Portal-based dialog with glass morphism styling, Escape-to-close, and click-outside-to-close.
 *  Pass `anchor` to open at a specific position and enable dragging. */
export function Dialog({ open, onClose, anchor, className, children }: DialogProps): JSX.Element | null {
  if (!open) return null;

  const isAnchored = !!anchor;

  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-50',
        !isAnchored && 'flex items-center justify-center',
      )}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
      tabIndex={-1}
      ref={(el) => el?.focus()}
    >
      {isAnchored ? (
        <DraggableContent anchor={anchor} className={className}>
          {children}
        </DraggableContent>
      ) : (
        <Glass>
          <div className={cn('relative rounded-xl p-4', className)}>{children}</div>
        </Glass>
      )}
    </div>,
    document.body,
  );
}

function DraggableContent({
  anchor,
  className,
  children,
}: {
  anchor: AnchorPoint;
  className?: string;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useAnchorPosition(anchor, true);
  const dragStart = useRef<{ px: number; py: number; startLeft: number; startTop: number } | null>(null);

  function handlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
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
      className="fixed"
      style={{
        left: anchor.x,
        top: anchor.y,
        visibility: 'hidden',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      <Glass>
        <div className={cn('relative rounded-xl p-4', className)}>{children}</div>
      </Glass>
    </div>
  );
}
