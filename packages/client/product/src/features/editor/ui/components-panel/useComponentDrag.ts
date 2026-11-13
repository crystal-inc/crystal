import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

/** How far the pointer travels before a press becomes a drag, in CSS px. */
const DRAG_THRESHOLD_PX = 4;

/** Marks an element a component can be dropped on; its value is the target kind. */
export const DROP_TARGET_ATTRIBUTE = 'data-component-drop';
/** Set on the drop target under the pointer while a drag is over it. */
const DROP_OVER_ATTRIBUTE = 'data-drop-over';

/** Where a dragged component was released. */
export type ComponentDropTarget =
  | { readonly kind: 'folder'; readonly path: string }
  | { readonly kind: 'shared'; readonly scope: 'all-files' | 'project' }
  | {
      readonly kind: 'elsewhere';
      readonly clientX: number;
      readonly clientY: number;
    };

export interface ComponentDragGhost {
  readonly x: number;
  readonly y: number;
}

/**
 * Drag a component out of its row: onto a folder of the panel, or onto the
 * canvas. Pointer events rather than HTML5 drag and drop, which the desktop
 * app's webview does not deliver reliably. A press that never travels stays a
 * click; a drag swallows the click that follows its release; Escape cancels.
 */
export function useComponentDrag(
  onDrop: (target: ComponentDropTarget) => void,
) {
  const [ghost, setGhost] = useState<ComponentDragGhost | null>(null);
  const dragged = useRef(false);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const startX = event.clientX;
    const startY = event.clientY;
    dragged.current = false;
    let dragging = false;
    let over: Element | null = null;
    const hover = (next: Element | null) => {
      if (next === over) return;
      over?.removeAttribute(DROP_OVER_ATTRIBUTE);
      next?.setAttribute(DROP_OVER_ATTRIBUTE, '');
      over = next;
    };
    const targetAt = (x: number, y: number) =>
      document.elementFromPoint(x, y)?.closest(`[${DROP_TARGET_ATTRIBUTE}]`) ??
      null;
    const move = (moveEvent: PointerEvent) => {
      if (
        !dragging &&
        Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) <
          DRAG_THRESHOLD_PX
      )
        return;
      dragging = true;
      setGhost({ x: moveEvent.clientX, y: moveEvent.clientY });
      hover(targetAt(moveEvent.clientX, moveEvent.clientY));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', escape, true);
      hover(null);
      setGhost(null);
    };
    const up = (endEvent: PointerEvent) => {
      const wasDragging = dragging;
      const target = wasDragging
        ? targetAt(endEvent.clientX, endEvent.clientY)
        : null;
      stop();
      if (!wasDragging) return;
      dragged.current = true;
      onDrop(readDropTarget(target, endEvent.clientX, endEvent.clientY));
    };
    const cancel = () => {
      if (dragging) dragged.current = true;
      stop();
    };
    const escape = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== 'Escape' || !dragging) return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cancel();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', escape, true);
  };

  /** True once for the click a finished drag leaves behind. */
  const consumeDrag = () => {
    const was = dragged.current;
    dragged.current = false;
    return was;
  };

  return { ghost, onPointerDown, consumeDrag };
}

function readDropTarget(
  element: Element | null,
  clientX: number,
  clientY: number,
): ComponentDropTarget {
  const kind = element?.getAttribute(DROP_TARGET_ATTRIBUTE);
  if (kind === 'folder')
    return { kind, path: element!.getAttribute('data-folder-path') ?? '' };
  if (kind === 'shared')
    return {
      kind,
      scope:
        element!.getAttribute('data-share-scope') === 'project'
          ? 'project'
          : 'all-files',
    };
  return { kind: 'elsewhere', clientX, clientY };
}
