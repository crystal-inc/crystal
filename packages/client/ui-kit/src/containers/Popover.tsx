import { type CSSProperties, type JSX, type ReactNode } from 'react';
import { cn } from '../utils/cn';
import {
  capHeightOnly,
  FloatingFocusManager,
  MenuCard,
  OverlayPortal,
  useOverlay,
  type Placement,
} from '../overlays';

interface PopoverProps {
  'aria-label'?: string;
  children: ReactNode;
  /** Element or rect the popover positions itself against. */
  anchor: HTMLElement | DOMRect;
  /** Called on outside click or Escape. */
  onClose: () => void;
  className?: string;
  placement?: Placement;
  gap?: number;
  /**
   * `'card'` (default) lays the content on the floating card every menu has;
   * `className` is the card's. `'bare'` positions ONLY, for a child that brings
   * its own surface; `className` is then the positioned element's.
   */
  surface?: 'card' | 'bare';
  /**
   * When true the popover is pointer-transparent and never grabs focus, so the
   * element behind it (typically the anchor input) keeps focus + interactivity.
   * Escape still dismisses; outside-press does NOT (so clicks on the anchor
   * input itself don't tear the popover down).
   */
  focusTransparent?: boolean;
  /** The overlay's stacking layer; defaults to 50. Raise it when the anchor sits in chrome that
   *  itself stacks above 50, so the popover is not drawn beneath its own anchor. */
  zIndex?: number;
}

/**
 * Floating popover anchored to an element or rect, positioned + dismissed
 * through the shared `useOverlay` (Floating UI) subsystem. Dismisses on outside
 * press + Escape. `focusTransparent` lets the popover sit on top of a focused
 * input without interrupting typing. It skips the focus trap, disables
 * outside-press dismissal, and renders pointer-transparent.
 */
export function Popover({
  children,
  anchor,
  onClose,
  className,
  placement = 'bottom-start',
  gap,
  surface = 'card',
  focusTransparent,
  zIndex,
  'aria-label': ariaLabel,
}: PopoverProps): JSX.Element {
  const { nodeId, setFloating, floatingStyles, context, getFloatingProps } =
    useOverlay({
      open: true,
      onOpenChange: (o) => {
        if (!o) onClose();
      },
      anchor,
      placement,
      gap,
      ...(surface === 'card' ? { applySize: capHeightOnly } : {}),
      role: 'dialog',
      dismiss: focusTransparent
        ? { outsidePress: false }
        : { outsidePress: true },
    });

  const style: CSSProperties = {
    ...floatingStyles,
    zIndex: zIndex ?? 50,
    ...(focusTransparent ? { pointerEvents: 'none' } : null),
  };

  const content = (
    <div
      ref={setFloating}
      data-popover-content
      tabIndex={focusTransparent ? -1 : 0}
      className={cn(
        'relative flex flex-col outline-none',
        surface === 'bare' && className,
      )}
      style={style}
      {...getFloatingProps()}
      aria-label={ariaLabel}
    >
      {surface === 'card' ? (
        <MenuCard className={className}>{children}</MenuCard>
      ) : (
        children
      )}
    </div>
  );

  return (
    <OverlayPortal nodeId={nodeId}>
      {focusTransparent ? (
        content
      ) : (
        <FloatingFocusManager context={context} modal={false}>
          {content}
        </FloatingFocusManager>
      )}
    </OverlayPortal>
  );
}
