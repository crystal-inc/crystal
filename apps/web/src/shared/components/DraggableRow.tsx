import type { ReactNode } from 'react';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';

interface DraggableRowProps {
  /** Stable id registered with `DragManager` (page id, set id, layer id, …). */
  id: string;
  /**
   * Custom data-* attribute placed on the wrapper for drag-controller hit
   * testing (e.g. `'data-layer-id'`, `'data-page-id'`, `'data-set-id'`).
   * Read by the per-feature DragController in the active gesture.
   */
  dataAttribute: string;
  /**
   * Optional indent level for the drop indicator (layer tree). When set,
   * drop lines push in by `depth * 16 + 8` px on the left to align with
   * the row's nested visual indentation.
   */
  depth?: number;
  /** Extra wrapper class names — typically margins (e.g. page rows use `mx-2`). */
  className?: string;
  insertLineBefore?: boolean;
  insertLineAfter?: boolean;
  children: ReactNode;
}

/**
 * Shared draggable wrapper used by every list-row drag UX in the app:
 * layer tree rows, page rows, variable-set rows. All three previously had
 * near-identical clones; this single component subsumes them.
 *
 * Renders a wrapper `<div>` that:
 *  - registers with `useDraggable(id)` and exposes a `data-*` attribute
 *    the active drag controller hit-tests against,
 *  - dims to 40% opacity while THIS row (or its drag group) is being
 *    dragged,
 *  - draws a drop-indicator line above/below on demand.
 *
 * Not memo-wrapped — `children` is a fresh JSX element each parent
 * render, which defeats `React.memo`'s shallow compare. Lists where
 * skipping unchanged rows matters (layer tree) wrap this in a
 * scalar-props façade and memo at THAT layer.
 */
export function DraggableRow({
  id,
  dataAttribute,
  depth,
  className,
  insertLineBefore,
  insertLineAfter,
  children,
}: DraggableRowProps) {
  const { ref, isDragging, isGroupMember } = useDraggable(id);

  return (
    <div
      ref={ref}
      {...{ [dataAttribute]: id }}
      className={cn('relative', (isDragging || isGroupMember) && 'opacity-40', className)}
    >
      {insertLineBefore && <DropLine position="top" depth={depth} />}
      {children}
      {insertLineAfter && <DropLine position="bottom" depth={depth} />}
    </div>
  );
}

interface DropLineProps {
  position: 'top' | 'bottom';
  /** Indent in tree-row units. Omit for flat lists (pages, sets). */
  depth?: number;
}

function DropLine({ position, depth }: DropLineProps) {
  const hasDepth = depth !== undefined;
  return (
    <div
      className={cn(
        'absolute h-0.5 pointer-events-none',
        hasDepth ? 'left-0 right-0' : 'left-2 right-2',
        position === 'top' ? '-top-px' : '-bottom-px',
      )}
      style={hasDepth ? { marginLeft: depth * 16 + 8, marginRight: 8 } : undefined}
    >
      <div className="absolute inset-0 bg-primary rounded-full" />
      <div className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full border-2 border-primary bg-transparent" />
    </div>
  );
}
