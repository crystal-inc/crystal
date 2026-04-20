import type { ReactNode } from 'react';
import { useDraggable } from '@repo/ui-kit/list/drag';

interface DraggableSetRowProps {
  setId: string;
  insertLineBefore: boolean;
  insertLineAfter: boolean;
  children: ReactNode;
}

/**
 * Drag wrapper around a set row. Registers the row with `DragManager` via
 * `useDraggable`, exposes `data-set-id` for hit-testing by
 * `SetDragController`, and renders drop-indicator lines above/below on the
 * active intent.
 */
export function DraggableSetRow({
  setId,
  insertLineBefore,
  insertLineAfter,
  children,
}: DraggableSetRowProps) {
  const { ref, isDragging } = useDraggable(setId);

  return (
    <div
      ref={ref}
      data-set-id={setId}
      className={`relative ${isDragging ? 'opacity-40' : ''}`}
    >
      {insertLineBefore && <DropLine position="top" />}
      {children}
      {insertLineAfter && <DropLine position="bottom" />}
    </div>
  );
}

function DropLine({ position }: { position: 'top' | 'bottom' }) {
  return (
    <div
      className={`absolute h-0.5 left-1 right-1 pointer-events-none ${
        position === 'top' ? '-top-px' : '-bottom-px'
      }`}
    >
      <div className="absolute inset-0 bg-primary rounded-full" />
      <div className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full border-2 border-primary bg-transparent" />
    </div>
  );
}
