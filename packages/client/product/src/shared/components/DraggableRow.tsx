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
   * Optional left indent for the drop indicator, in pixels — where the row's
   * own content starts (the layer tree passes `layerRowIndent(depth)`), so the
   * line begins under the row it will land beside rather than under the box.
   *
   * The number rather than a depth: how a tree turns depth into pixels is the
   * tree's rule, and a shared row wrapper restating it is a second copy that
   * only looks right until one of them changes. Omit for flat lists (pages,
   * sets), which take the same inset on both sides.
   */
  indent?: number;
  /** Extra wrapper class names — typically margins (e.g. page rows use `mx-2`). */
  className?: string;
  insertLineBefore?: boolean;
  insertLineAfter?: boolean;
  children: ReactNode;
}

/**
 * Shared draggable wrapper used by every list-row drag UX in the app:
 * layer tree rows, page rows, token-set rows. All three previously had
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
  indent,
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
      className={cn(
        'relative',
        (isDragging || isGroupMember) && 'opacity-40',
        className,
      )}
    >
      {insertLineBefore && <DropLine position='top' indent={indent} />}
      {children}
      {insertLineAfter && <DropLine position='bottom' indent={indent} />}
    </div>
  );
}

interface DropLineProps {
  position: 'top' | 'bottom';
  /** Left indent in pixels. Omit for flat lists (pages, sets). */
  indent?: number;
}

/**
 * The drop indicator. Drawn in `--foreground` rather than `--primary`: a list
 * row is already tinted by selection and hover, and the accent blue read as one
 * more state among those instead of as the line the pointer is placing. The
 * foreground token inverts with the theme, so it stays the highest-contrast
 * mark on the panel in both.
 */
function DropLine({ position, indent }: DropLineProps) {
  const indented = indent !== undefined;
  return (
    <div
      className={cn(
        'absolute h-0.5 pointer-events-none',
        indented ? 'left-0 right-0' : 'left-2 right-2',
        position === 'top' ? '-top-px' : '-bottom-px',
      )}
      style={indented ? { marginLeft: indent, marginRight: 8 } : undefined}
    >
      <div className='absolute inset-0 bg-foreground rounded-full' />
      <div className='absolute -left-1 -top-[3px] w-2 h-2 rounded-full border-2 border-foreground bg-transparent' />
    </div>
  );
}
