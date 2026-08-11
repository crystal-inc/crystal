import { useCallback, useRef } from 'react';
import {
  createColorStop,
  rgbaToCss,
  type ColorStop,
  type RGBA,
} from '@repo/paint';
import { cn } from '../utils/cn';
import { COLOR_PERCENT_SCALE } from './metrics';
import { sliderValueFromKey } from './sliderKeyboard';
import { COLOR_SLIDER_FOCUS_CLASS_NAME } from './styles';
import { usePointerOwnership } from './usePointerOwnership';

const GRADIENT_STOP_KEYBOARD_STEP = 0.01;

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
    .map(
      (stop) =>
        `${rgbaToCss(stop.color)} ${stop.position * COLOR_PERCENT_SCALE}%`,
    )
    .join(', ');

  const moveStop = useCallback(
    (stopId: string, position: number) => {
      const next = stops
        .map((stop) => (stop.id === stopId ? { ...stop, position } : stop))
        .sort((a, b) => a.position - b.position);
      onChange(next);
    },
    [onChange, stops],
  );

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
      moveStop(id, position);
    },
    [moveStop],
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

  const addStop = useCallback(
    (position: number) => {
      const color: RGBA = { r: 0.5, g: 0.5, b: 0.5, a: 1 };
      const stop = createColorStop({ position, color });
      onChange([...stops, stop].sort((a, b) => a.position - b.position));
      onSelectStop(stop.id);
    },
    [onChange, onSelectStop, stops],
  );

  const handleBarClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const bar = barRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      const pointerPosition = (event.clientX - rect.left) / rect.width;
      const position = event.detail === 0 ? 0.5 : pointerPosition;
      addStop(Math.max(0, Math.min(1, position)));
    },
    [addStop],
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

  const handleStopKeyDown = useCallback(
    (stop: ColorStop, event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        removeStop(stop.id);
        return;
      }

      const next = sliderValueFromKey(event.key, stop.position, {
        min: 0,
        max: 1,
        step: GRADIENT_STOP_KEYBOARD_STEP,
      });
      if (next === null) return;

      event.preventDefault();
      if (next === stop.position) return;
      onSelectStop(stop.id);
      onInteractionStart?.();
      moveStop(stop.id, next);
      onInteractionEnd?.();
    },
    [moveStop, onInteractionEnd, onInteractionStart, onSelectStop, removeStop],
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
    >
      <button
        type='button'
        aria-label='Add gradient stop'
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-md',
          COLOR_SLIDER_FOCUS_CLASS_NAME,
        )}
        onClick={handleBarClick}
      />
      {stops.map((stop, index) => (
        <div
          key={stop.id}
          data-gradient-stop-id={stop.id}
          role='slider'
          tabIndex={stop.id === selectedId ? 0 : -1}
          aria-label={`Gradient stop ${index + 1}`}
          aria-orientation='horizontal'
          aria-valuemin={0}
          aria-valuemax={COLOR_PERCENT_SCALE}
          aria-valuenow={Math.round(stop.position * COLOR_PERCENT_SCALE)}
          aria-valuetext={`${Math.round(stop.position * COLOR_PERCENT_SCALE)}%`}
          className={cn(
            'absolute top-1/2 z-10 h-5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-[4px] border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.15)]',
            COLOR_SLIDER_FOCUS_CLASS_NAME,
            stop.id === selectedId ? 'border-white' : 'border-foreground-muted',
          )}
          style={{
            left: `${stop.position * COLOR_PERCENT_SCALE}%`,
            backgroundColor: rgbaToCss(stop.color),
            touchAction: 'none',
          }}
          onKeyDown={(event) => handleStopKeyDown(stop, event)}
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
