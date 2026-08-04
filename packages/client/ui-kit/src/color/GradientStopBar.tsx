import { useCallback, useRef } from 'react';
import {
  createColorStop,
  rgbaToCss,
  type ColorStop,
  type RGBA,
} from '@repo/paint';
import { usePointerOwnership } from './usePointerOwnership';

interface GradientStopBarProps {
  stops: ColorStop[];
  selectedId: string;
  onChange: (stops: ColorStop[]) => void;
  onSelectStop: (id: string) => void;
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;
  onInteractionCancel?: () => void;
}

export function GradientStopBar({
  stops,
  selectedId,
  onChange,
  onSelectStop,
  onInteractionStart,
  onInteractionEnd,
  onInteractionCancel,
}: GradientStopBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const draggingId = useRef<string | null>(null);
  const gradientCss = stops
    .map((stop) => `${rgbaToCss(stop.color)} ${stop.position * 100}%`)
    .join(', ');

  const updateDraggedStop = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const id = draggingId.current;
      const bar = barRef.current;
      if (!id || !bar) return;
      const rect = bar.getBoundingClientRect();
      const position = Math.max(
        0,
        Math.min(1, (event.clientX - rect.left) / rect.width),
      );
      const next = stops
        .map((stop) => (stop.id === id ? { ...stop, position } : stop))
        .sort((a, b) => a.position - b.position);
      onChange(next);
    },
    [stops, onChange],
  );

  const finish = useCallback(() => {
    draggingId.current = null;
    onInteractionEnd?.();
  }, [onInteractionEnd]);
  const cancel = useCallback(() => {
    draggingId.current = null;
    onInteractionCancel?.();
  }, [onInteractionCancel]);
  const pointer = usePointerOwnership({
    onStart: onInteractionStart,
    onUpdate: updateDraggedStop,
    onCommit: finish,
    onCancel: cancel,
    updateOnStart: false,
  });

  const beginStopDrag = useCallback(
    (stopId: string, event: React.PointerEvent<HTMLElement>) => {
      draggingId.current = stopId;
      onSelectStop(stopId);
      pointer.onPointerDown(event);
    },
    [onSelectStop, pointer],
  );

  const handleBarClick = useCallback(
    (event: React.MouseEvent) => {
      const bar = barRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      const position = Math.max(
        0,
        Math.min(1, (event.clientX - rect.left) / rect.width),
      );
      const color: RGBA = { r: 0.5, g: 0.5, b: 0.5, a: 1 };
      const stop = createColorStop({ position, color });
      onChange([...stops, stop].sort((a, b) => a.position - b.position));
      onSelectStop(stop.id);
    },
    [stops, onChange, onSelectStop],
  );

  const removeStop = useCallback(
    (stopId: string) => {
      if (stops.length <= 2) return;
      const index = stops.findIndex((stop) => stop.id === stopId);
      if (index < 0) return;
      const next = stops.filter((stop) => stop.id !== stopId);
      onChange(next);
      onSelectStop(next[Math.min(index, next.length - 1)]!.id);
    },
    [stops, onChange, onSelectStop],
  );

  return (
    <div
      ref={barRef}
      data-testid='gradient-stop-bar'
      className='relative h-7 w-full cursor-pointer rounded-md ring-1 ring-inset ring-foreground/10'
      style={{
        background: `linear-gradient(to right, ${gradientCss})`,
        touchAction: 'none',
      }}
      onClick={handleBarClick}
    >
      {stops.map((stop) => (
        <div
          key={stop.id}
          data-gradient-stop-id={stop.id}
          className={`absolute top-1/2 h-5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-[4px] border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.15)] ${
            stop.id === selectedId ? 'border-white' : 'border-foreground-muted'
          }`}
          style={{
            left: `${stop.position * 100}%`,
            backgroundColor: rgbaToCss(stop.color),
            touchAction: 'none',
          }}
          onPointerDown={(event) => beginStopDrag(stop.id, event)}
          onPointerMove={pointer.onPointerMove}
          onPointerUp={pointer.onPointerUp}
          onPointerCancel={pointer.onPointerCancel}
          onLostPointerCapture={pointer.onLostPointerCapture}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => {
            event.stopPropagation();
            removeStop(stop.id);
          }}
        />
      ))}
    </div>
  );
}
