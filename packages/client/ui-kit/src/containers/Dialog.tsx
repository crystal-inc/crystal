// Forwards Floating UI's `setFloating` callback ref (needed so
// `FloatingFocusManager` can scope its focus trap to the dialog) and merges it
// with the drag container ref. These are callback refs, never `.current` reads
// for rendering, but the React Compiler's `react-hooks/refs` heuristic mis-flags
// the forwarding — same false-positive class as ContextMenu's `FloatingList`
// ref props. Suppressed file-wide:
/* eslint-disable react-hooks/refs */
import { useRef, type ReactNode, type JSX, type CSSProperties } from 'react';
import { cn } from '../utils/cn';
import { Glass } from './Glass';
import {
  FloatingFocusManager,
  FloatingPortal,
  useDragBounds,
  useFloating,
  useMergeRefs,
} from '../overlays';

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
  /** Inline styles applied to the dialog surface. */
  style?: CSSProperties;
  /** Accessible name for the dialog (`aria-label`). Strongly recommended — a
   *  dialog with no name is announced as just "dialog". */
  ariaLabel?: string;
  children: ReactNode;
}

const DRAG_HANDLE = '[data-dialog-header]';

const plainStyle: CSSProperties = {
  background: 'var(--panel-bg, #1e1e1e)',
  border: '0.5px solid var(--panel-border)',
  boxShadow: 'var(--panel-shadow)',
};

/** Portal-based dialog with glass morphism styling, Escape-to-close.
 *  Pass `anchor` to open at a specific position and enable dragging. */
export function Dialog({
  open,
  onClose,
  anchor,
  closeOnOutsideClick = false,
  glass = true,
  opacity,
  className,
  style,
  ariaLabel,
  children,
}: DialogProps): JSX.Element | null {
  // `useFloating` here is ONLY a source for the `FloatingContext` + the
  // `setFloating` callback ref that `FloatingFocusManager` needs to scope its
  // focus trap — no `whileElementsMounted`, no positioning/autoUpdate loop (a
  // free-dragged or centered modal positions itself; Floating UI must not fight
  // that). The floating element MUST carry `setFloating` or the trap is inert.
  const floating = useFloating({
    open,
    onOpenChange: (o) => {
      if (!o) onClose();
    },
  });
  const setFloating = floating.refs.setFloating;

  if (!open) return null;

  const isAnchored = !!anchor;

  return (
    <FloatingPortal>
      {/* Centered dialogs are blocking modals (trap + inert siblings). The
          DRAGGABLE variant is a movable panel, NOT modal — `modal` would
          aria-hide sibling portals, including a ContextMenu opened from a row
          inside it. `modal={false}` keeps focus management without inerting. */}
      <FloatingFocusManager context={floating.context} modal={!isAnchored}>
        {isAnchored ? (
          <DraggableContent
            anchor={anchor}
            onClose={onClose}
            className={className}
            contentStyle={style}
            glass={glass}
            opacity={opacity}
            ariaLabel={ariaLabel}
            setFloating={setFloating}
          >
            {children}
          </DraggableContent>
        ) : (
          <div
            ref={setFloating}
            role='dialog'
            aria-modal={true}
            aria-label={ariaLabel}
            className='fixed inset-0 z-50 flex items-center justify-center'
            onPointerDown={(e) => {
              if (closeOnOutsideClick && e.target === e.currentTarget)
                onClose();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
              }
            }}
          >
            <Surface
              glass={glass}
              opacity={opacity}
              className={className}
              style={style}
            >
              {children}
            </Surface>
          </div>
        )}
      </FloatingFocusManager>
    </FloatingPortal>
  );
}

function Surface({
  glass,
  opacity,
  className,
  style,
  children,
}: {
  glass: boolean;
  opacity?: number;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const content = (
    <div className={cn('relative rounded-xl', className)} style={style}>
      {children}
    </div>
  );
  return glass ? (
    <Glass opacity={opacity}>{content}</Glass>
  ) : (
    <div style={plainStyle} className='rounded-xl'>
      {content}
    </div>
  );
}

function DraggableContent({
  anchor,
  onClose,
  className,
  contentStyle,
  glass = true,
  opacity,
  ariaLabel,
  setFloating,
  children,
}: {
  anchor: AnchorPoint;
  onClose: () => void;
  className?: string;
  contentStyle?: CSSProperties;
  glass?: boolean;
  opacity?: number;
  ariaLabel?: string;
  /** Floating UI's floating-element callback ref (for the focus trap). */
  setFloating: (node: HTMLElement | null) => void;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Owns drag-from-header AND keeps the modal on-screen: clamps on every move,
  // on window resize, and on mount/show — so the initial anchor position is
  // pulled into view and the modal can never be dragged fully off-screen.
  useDragBounds({
    targetRef: containerRef,
    handleSelector: DRAG_HANDLE,
    active: true,
  });
  // The container is both the drag target (containerRef) and Floating UI's
  // floating element (setFloating, for the focus trap).
  const ref = useMergeRefs([containerRef, setFloating]);

  return (
    <div
      ref={ref}
      role='dialog'
      aria-label={ariaLabel}
      className='fixed z-50'
      style={{ left: anchor.x, top: anchor.y }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <Surface
        glass={glass}
        opacity={opacity}
        className={className}
        style={contentStyle}
      >
        {children}
      </Surface>
    </div>
  );
}
