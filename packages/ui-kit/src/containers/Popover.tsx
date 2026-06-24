import { type CSSProperties, type JSX, type ReactNode } from 'react';
import { cn } from '../utils/cn';
import { FloatingFocusManager, FloatingPortal, useOverlay } from '../overlays';
import { Glass } from './Glass';

interface PopoverProps {
  children: ReactNode;
  /** Element or rect the popover positions itself against. */
  anchor: HTMLElement | DOMRect;
  /** Called on outside click or Escape. */
  onClose: () => void;
  className?: string;
  /**
   * When true the popover is pointer-transparent and never grabs focus, so the
   * element behind it (typically the anchor input) keeps focus + interactivity.
   * Escape still dismisses; outside-press does NOT (so clicks on the anchor
   * input itself don't tear the popover down).
   */
  focusTransparent?: boolean;
}

/**
 * Floating popover anchored to an element or rect, positioned + dismissed
 * through the shared `useOverlay` (Floating UI) subsystem. Dismisses on outside
 * press + Escape. `focusTransparent` lets the popover sit on top of a focused
 * input without interrupting typing — it skips the focus trap, disables
 * outside-press dismissal, and renders pointer-transparent.
 */
export function Popover({
  children,
  anchor,
  onClose,
  className,
  focusTransparent,
}: PopoverProps): JSX.Element {
  const { setFloating, floatingStyles, context, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: (o) => {
      if (!o) onClose();
    },
    anchor,
    placement: 'bottom-start',
    role: 'dialog',
    dismiss: focusTransparent ? { outsidePress: false } : { outsidePress: true },
  });

  const style: CSSProperties = {
    ...floatingStyles,
    zIndex: 50,
    ...(focusTransparent ? { pointerEvents: 'none' } : null),
  };

  const content = (
    <Glass>
      <div
        ref={setFloating}
        data-popover-content
        tabIndex={focusTransparent ? -1 : 0}
        className={cn('relative flex flex-col gap-0.5 rounded-3xl p-1.5', className)}
        style={style}
        {...getFloatingProps()}
      >
        {children}
      </div>
    </Glass>
  );

  return (
    <FloatingPortal>
      {focusTransparent ? (
        content
      ) : (
        <FloatingFocusManager context={context} modal={false}>
          {content}
        </FloatingFocusManager>
      )}
    </FloatingPortal>
  );
}
