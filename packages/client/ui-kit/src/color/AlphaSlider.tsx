import { useRef, useCallback } from 'react';
import {
  hsvaToRgba,
  rgbaToCss,
  type HSVA,
  type RGBA,
} from '@repo/paint';
import { CHECKERBOARD_STYLE } from './checkerboard';
import { usePointerOwnership } from './usePointerOwnership';

interface AlphaSliderProps {
  value: number;
  color: RGBA;
  onChange: (value: number) => void;
  /** Fired when a drag/click begins (before the first `onChange`) — lets a
   *  consumer open a batch-on-release write session so the whole gesture is one
   *  undo entry. Purely a callback out; this component holds no session state. */
  onInteractionStart?: () => void;
  /** Fired when the drag/click ends (pointer up / cancel). */
  onInteractionEnd?: () => void;
  onInteractionCancel?: () => void;
}

/** Compatibility for the gradient editor while its migration stays outside
 * this task's exact file scope. New consumers use the controlled scalar API. */
interface LegacyAlphaSliderProps {
  hsva: HSVA;
  onChange: (hsva: HSVA) => void;
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;
  onInteractionCancel?: () => void;
}

export function AlphaSlider(props: AlphaSliderProps | LegacyAlphaSliderProps) {
  const value = 'value' in props ? props.value : props.hsva.a;
  const color =
    'color' in props ? props.color : hsvaToRgba({ ...props.hsva, a: 1 });
  const {
    onInteractionStart,
    onInteractionEnd,
    onInteractionCancel,
  } = props;
  const barRef = useRef<HTMLDivElement>(null);

  const handlePointer = useCallback(
    (e: React.PointerEvent) => {
      const bar = barRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      const next = Math.max(
        0,
        Math.min(1, (e.clientX - rect.left) / rect.width),
      );
      if ('value' in props) {
        props.onChange(next);
      } else {
        props.onChange({ ...props.hsva, a: next });
      }
    },
    [props],
  );

  const opaqueColor = rgbaToCss({ ...color, a: 1 });
  const pointer = usePointerOwnership({
    onStart: onInteractionStart,
    onUpdate: handlePointer,
    onCommit: onInteractionEnd,
    onCancel: onInteractionCancel,
  });

  return (
    <div className='relative h-3 w-full cursor-pointer rounded-full ring-1 ring-inset ring-foreground/10'>
      <div
        className='absolute inset-0 rounded-full'
        style={CHECKERBOARD_STYLE}
      />
      <div
        ref={barRef}
        role='slider'
        aria-label='Opacity'
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
        className='absolute inset-0 rounded-full'
        style={{
          background: `linear-gradient(to right, transparent, ${opaqueColor})`,
          touchAction: 'none',
        }}
        {...pointer}
      >
        <div
          className='pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.3)]'
          style={{
            left: `clamp(7px, ${value * 100}%, calc(100% - 7px))`,
          }}
        />
      </div>
    </div>
  );
}
