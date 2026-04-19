import { type ReactNode, type JSX } from 'react';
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
  /** When provided, dialog opens at this position instead of centered. Repositions to stay in viewport. */
  anchor?: AnchorPoint;
  className?: string;
  children: ReactNode;
}

/** Portal-based dialog with glass morphism styling, Escape-to-close, and click-outside-to-close.
 *  Pass `anchor` to open at a specific position (like a context menu) instead of centered. */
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
        <AnchoredContent anchor={anchor} open={open} className={className}>
          {children}
        </AnchoredContent>
      ) : (
        <Glass>
          <div className={cn('relative rounded-xl p-4', className)}>{children}</div>
        </Glass>
      )}
    </div>,
    document.body,
  );
}

function AnchoredContent({
  anchor,
  open,
  className,
  children,
}: {
  anchor: AnchorPoint;
  open: boolean;
  className?: string;
  children: ReactNode;
}) {
  const { ref, pos } = useAnchorPosition(anchor, open);

  return (
    <div
      ref={ref}
      className="fixed"
      style={{
        left: pos?.left ?? anchor.x,
        top: pos?.top ?? anchor.y,
        visibility: pos ? 'visible' : 'hidden',
      }}
    >
      <Glass>
        <div className={cn('relative rounded-xl p-4', className)}>{children}</div>
      </Glass>
    </div>
  );
}
