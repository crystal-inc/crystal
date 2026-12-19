import {
  useRef,
  type ReactNode,
  type JSX,
  type CSSProperties,
  type MutableRefObject,
} from 'react';
import { cn } from '../utils/cn';
import { PANEL_SURFACE_STYLE } from './panelSurface';
import {
  FloatingFocusManager,
  OverlayPortal,
  useDragBounds,
  useMergeRefs,
  useOverlay,
  type UseOverlayReturn,
} from '../overlays';

interface AnchorPoint {
  x: number;
  y: number;
}

/** The overlay subsystem's floating-element props, as spread onto a div. */
type FloatingProps = ReturnType<UseOverlayReturn['getFloatingProps']>;

interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** When provided, dialog opens at this position instead of centered. Dialog becomes draggable. */
  anchor?: AnchorPoint;
  /** Close when clicking outside the dialog. Default: false. */
  closeOnOutsideClick?: boolean;
  className?: string;
  backdropClassName?: string;
  /** Placement within the modal backdrop, retaining full-screen dismissal and focus trapping. */
  backdropStyle?: CSSProperties;
  /** Inline styles applied to the dialog surface. */
  style?: CSSProperties;
  /** `bare` drops the panel surface (fill, border, shadow) so the caller's
   *  `style` dresses the dialog on its own. Default: `panel`. */
  surface?: 'panel' | 'bare';
  /** Accessible name for the dialog (`aria-label`). Strongly recommended: a
   *  dialog with no name is announced as just "dialog". */
  ariaLabel?: string;
  children: ReactNode;
  /** Optional acquired trigger; the existing focus manager owns restoration and retirement. */
  returnFocus?: MutableRefObject<HTMLElement | null>;
  /** Preferred initial focus target inside the dialog. */
  initialFocus?: MutableRefObject<HTMLElement | null>;
}

const DRAG_HANDLE = '[data-dialog-header]';

/** Portal-based dialog on the plain panel surface, Escape-to-close.
 *  Pass `anchor` to open at a specific position and enable dragging.
 *
 *  Escape is the overlay subsystem's, not this component's. A dialog that must
 *  survive it says so in its own `onClose`: every guard in the app today (a
 *  capture mid-flight, a rename mutation still in the air) already reads that
 *  way, so the key and the ✕ are refused by one rule instead of two. */
export function Dialog({
  open,
  onClose,
  anchor,
  closeOnOutsideClick = false,
  className,
  backdropClassName,
  backdropStyle,
  style,
  surface = 'panel',
  ariaLabel,
  children,
  returnFocus,
  initialFocus,
}: DialogProps): JSX.Element | null {
  const { nodeId, setFloating, context, getFloatingProps } = useOverlay({
    open,
    onOpenChange: (next) => {
      if (!next) onClose();
    },
    // A dialog has nothing to anchor AGAINST (a centered one is centred by its
    // own backdrop and a dragged one is placed by the hand that moved it) so
    // `null` skips positioning entirely and no `autoUpdate` loop is started to
    // fight either of them. `floatingStyles` is deliberately not read.
    anchor: null,
    role: 'dialog',
    // Escape belongs to `useDismiss`, which listens on the DOCUMENT. That is
    // the whole point of routing through here: this component used to handle
    // the key on its own element, so the moment focus left the subtree (Save
    // unmounting the button that held it is enough) the key went to <body>
    // and a full-screen modal could no longer be put away.
    //
    // Outside-press stays ours. For a centered dialog the floating element IS
    // the full-screen backdrop, so nothing is ever pressed outside it and
    // Floating UI's own outside-press could never fire; the backdrop's
    // `onPointerDown` below is what `closeOnOutsideClick` means.
    dismiss: { escapeKey: true, outsidePress: false, canvasPress: !!anchor },
  });
  const floatingProps = getFloatingProps();

  if (!open) return null;

  const isAnchored = !!anchor;

  return (
    <OverlayPortal nodeId={nodeId}>
      {/* Centered dialogs are blocking modals (trap + inert siblings). The
          DRAGGABLE variant is a movable panel, NOT modal: `modal` would
          aria-hide sibling portals, including a ContextMenu opened from a row
          inside it. `modal={false}` keeps focus management without inerting. */}
      <FloatingFocusManager
        context={context}
        modal={!isAnchored}
        returnFocus={returnFocus}
        initialFocus={initialFocus}
      >
        {isAnchored ? (
          <DraggableContent
            anchor={anchor}
            className={className}
            contentStyle={style}
            ariaLabel={ariaLabel}
            setFloating={setFloating}
            floatingProps={floatingProps}
          >
            {children}
          </DraggableContent>
        ) : (
          <div
            ref={setFloating}
            {...floatingProps}
            role='dialog'
            data-dialog-backdrop
            aria-modal={true}
            aria-label={ariaLabel}
            style={backdropStyle}
            className={cn(
              'fixed inset-0 z-50 flex items-center justify-center',
              'bg-black/5 dark:bg-black/10',
              // Floating UI hides the previous modal or its portal when another opens.
              'aria-hidden:bg-transparent [[aria-hidden=true]_&]:bg-transparent',
              backdropClassName,
            )}
            onPointerDown={(e) => {
              if (closeOnOutsideClick && e.target === e.currentTarget)
                onClose();
            }}
          >
            <Surface className={className} style={style} surface={surface}>
              {children}
            </Surface>
          </div>
        )}
      </FloatingFocusManager>
    </OverlayPortal>
  );
}

function Surface({
  className,
  style,
  surface = 'panel',
  children,
}: {
  className?: string;
  style?: CSSProperties;
  surface?: 'panel' | 'bare';
  children: ReactNode;
}) {
  return (
    <div
      data-dialog-surface
      style={surface === 'panel' ? PANEL_SURFACE_STYLE : undefined}
      className={surface === 'panel' ? 'rounded-xl' : undefined}
    >
      <div className={cn('relative rounded-xl', className)} style={style}>
        {children}
      </div>
    </div>
  );
}

function DraggableContent({
  anchor,
  className,
  contentStyle,
  ariaLabel,
  setFloating,
  floatingProps,
  children,
}: {
  anchor: AnchorPoint;
  className?: string;
  contentStyle?: CSSProperties;
  ariaLabel?: string;
  /** Floating UI's floating-element callback ref (for the focus trap). */
  setFloating: (node: HTMLElement | null) => void;
  floatingProps: FloatingProps;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Owns drag-from-header AND keeps the modal on-screen: clamps on every move,
  // on window resize, and on mount/show, so the initial anchor position is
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
      {...floatingProps}
      role='dialog'
      aria-label={ariaLabel}
      className='fixed z-50'
      style={{ left: anchor.x, top: anchor.y }}
    >
      <Surface className={className} style={contentStyle}>
        {children}
      </Surface>
    </div>
  );
}
