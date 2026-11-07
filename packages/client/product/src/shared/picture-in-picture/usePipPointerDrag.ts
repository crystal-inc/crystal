import { useRef, type MouseEvent, type PointerEvent } from 'react';

type Position = { x: number; y: number };

export function usePipPointerDrag({
  start,
  move,
  drop,
}: {
  start(event: PointerEvent<HTMLElement>): Position | null;
  move(position: Position, origin: Position): void;
  drop?(): void;
}) {
  const drag = useRef<{
    id: number;
    pointer: Position;
    origin: Position;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.pointer.x;
    const dy = event.clientY - current.pointer.y;
    if (!current.moved && Math.hypot(dx, dy) < 4) return;
    current.moved = true;
    move(
      { x: current.origin.x + dx, y: current.origin.y + dy },
      current.origin,
    );
  };
  const cancel = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    drag.current = null;
    suppressClick.current = current.moved;
    if (!current.moved) return;
    move(current.origin, current.origin);
    drop?.();
  };

  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button !== 0 || drag.current || event.defaultPrevented) return;
      suppressClick.current = false;
      const origin = start(event);
      if (!origin) return;
      drag.current = {
        id: event.pointerId,
        origin,
        pointer: { x: event.clientX, y: event.clientY },
        moved: false,
      };
      // Keep a plain click targeted at the element originally pressed.
      if (event.target instanceof Element)
        event.target.setPointerCapture?.(event.pointerId);
    },
    onPointerMove,
    onPointerUp(event: PointerEvent<HTMLElement>) {
      const current = drag.current;
      if (!current || current.id !== event.pointerId) return;
      onPointerMove(event);
      drag.current = null;
      suppressClick.current = current.moved;
      if (current.moved) drop?.();
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (!suppressClick.current || event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
