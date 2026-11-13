import { useCallback, useRef } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import { resizeCursorValue } from '@repo/renderer/cursors';
import { Tooltip } from '@repo/ui-kit/overlays';
import { MAX_FOCUS_WIDTH } from '../core/focusWidth';
import { useFocusOverlayContext } from './FocusOverlayContext';
import { isFocusGlobalKey } from '../core/hooks/useFocusKeyboardGuard';

interface WidthDrag {
  readonly element: HTMLDivElement;
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly scale: number;
  readonly rotation: number;
  readonly previous: number | null;
}

/** Viewport chrome: resizing never writes to the authored scene. */
export function FocusResizeHandle() {
  const { state, actions } = useFocusOverlayContext();
  const active = useRef<WidthDrag | null>(null);
  const { setCustomWidth } = actions;
  const finish = useCallback(
    (cancelled: boolean) => {
      const drag = active.current;
      active.current = null;
      if (drag?.element.hasPointerCapture?.(drag.pointerId))
        drag.element.releasePointerCapture(drag.pointerId);
      if (cancelled && drag) setCustomWidth(drag.previous);
    },
    [setCustomWidth],
  );
  useWindowEvent('blur', () => finish(true));
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      return () => finish(true);
    },
    [finish],
  );
  const { rect } = state;
  if (!rect) return null;
  const angle = (rect.rotation * Math.PI) / 180;
  const handle = (
    <div
      ref={attach}
      role='separator'
      aria-label='Resize preview width'
      aria-orientation='vertical'
      aria-valuemin={1}
      aria-valuemax={MAX_FOCUS_WIDTH}
      aria-valuenow={rect.width}
      tabIndex={0}
      className='touch-none rounded-full select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground-muted'
      style={{
        position: state.positioning,
        left: rect.left + rect.width * rect.scale * Math.cos(angle),
        top: rect.top + rect.width * rect.scale * Math.sin(angle),
        width: 12,
        height: rect.height * rect.scale,
        transform: `rotate(${rect.rotation}deg) translateX(-50%)`,
        transformOrigin: '0 0',
        pointerEvents: state.panHold ? 'none' : 'auto',
        cursor: resizeCursorValue(angle),
        zIndex: 51,
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || active.current) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.focus();
        active.current = {
          element: event.currentTarget,
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          width: rect.width,
          scale: rect.scale,
          rotation: rect.rotation,
          previous: state.customWidth,
        };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        const drag = active.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if ((event.buttons & 1) === 0) {
          finish(false);
          return;
        }
        const radians = (drag.rotation * Math.PI) / 180;
        const distance =
          (event.clientX - drag.x) * Math.cos(radians) +
          (event.clientY - drag.y) * Math.sin(radians);
        setCustomWidth(drag.width + distance / drag.scale);
      }}
      onPointerUp={(event) => {
        if (active.current?.pointerId !== event.pointerId) return;
        finish(false);
      }}
      onPointerCancel={() => finish(true)}
      onLostPointerCapture={() => finish(true)}
      onKeyDown={(event) => {
        if (!isFocusGlobalKey(event)) event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (active.current) finish(true);
          else actions.exit();
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          setCustomWidth(
            rect.width +
              (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 10 : 1),
          );
        }
      }}
    >
      <span aria-hidden='true' className='absolute inset-0'>
        <span className='absolute left-1/2 top-1/2 h-12 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground-muted/50' />
      </span>
    </div>
  );

  return <Tooltip description='Drag to resize preview width'>{handle}</Tooltip>;
}
