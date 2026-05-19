import { useEffect, useRef, type CSSProperties, type JSX, type ReactNode } from 'react';
import { useClickOutside, useKeyDown } from '@repo/shared/react';
import { cn } from '../utils/cn';
import { Portal } from '../overlays/Portal';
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
   * Click-outside / Escape dismissal still work.
   */
  focusTransparent?: boolean;
}

/**
 * Portal-based floating popover anchored to an element or rect. Dismisses on
 * outside click + Escape. `focusTransparent` lets the popover sit on top of a
 * focused input without interrupting typing.
 */
export function Popover({
  children,
  anchor,
  onClose,
  className,
  focusTransparent,
}: PopoverProps): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null);

  useClickOutside(ref, onClose, !focusTransparent);
  useKeyDown((e) => {
    if (e.key === 'Escape') onClose();
  });

  useEffect(() => {
    if (focusTransparent) return;
    ref.current?.focus();
  }, [focusTransparent]);

  const anchorRect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;

  const style: CSSProperties = {
    position: 'fixed',
    left: anchorRect.left,
    top: anchorRect.bottom + 4,
    zIndex: 50,
    ...(focusTransparent ? { pointerEvents: 'none' } : null),
  };

  return (
    <Portal>
      <Glass>
        <div
          ref={ref}
          data-popover-content
          tabIndex={focusTransparent ? -1 : 0}
          className={cn('relative flex flex-col gap-0.5 rounded-3xl p-1.5', className)}
          style={style}
        >
          {children}
        </div>
      </Glass>
    </Portal>
  );
}
