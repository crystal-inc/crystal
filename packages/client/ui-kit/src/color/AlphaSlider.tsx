import { useRef, useCallback } from 'react';
import { hsvaToRgba, rgbaToCss, type HSVA, type RGBA } from '@repo/paint';
import { cn } from '../utils/cn';
import { CHECKERBOARD_STYLE } from './checkerboard';
import { COLOR_PERCENT_SCALE } from './metrics';
import { sliderValueFromKey } from './sliderKeyboard';
import {
  COLOR_SLIDER_FOCUS_CLASS_NAME,
  COLOR_SLIDER_THUMB_CLASS_NAME,
} from './styles';
import { usePointerOwnership } from './usePointerOwnership';

const ALPHA_KEYBOARD_STEP = 0.01;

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
  const { onInteractionStart, onInteractionEnd, onInteractionCancel } = props;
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

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      const next = sliderValueFromKey(event.key, value, {
        min: 0,
        max: 1,
        step: ALPHA_KEYBOARD_STEP,
      });
      if (next === null) return;

      event.preventDefault();
      if (next === value) return;
      onInteractionStart?.();
      if ('value' in props) props.onChange(next);
      else props.onChange({ ...props.hsva, a: next });
      onInteractionEnd?.();
    },
    [onInteractionEnd, onInteractionStart, props, value],
  );

  return (
    <div className='relative h-3 w-full cursor-pointer rounded-full ring-1 ring-inset ring-foreground/10'>
      <div
        className='absolute inset-0 rounded-full'
        style={CHECKERBOARD_STYLE}
      />
      <div
        ref={barRef}
        role='slider'
        tabIndex={0}
        aria-label='Opacity'
        aria-orientation='horizontal'
        aria-valuemin={0}
        aria-valuemax={COLOR_PERCENT_SCALE}
        aria-valuenow={Math.round(value * COLOR_PERCENT_SCALE)}
        className={cn(
          'absolute inset-0 rounded-full',
          COLOR_SLIDER_FOCUS_CLASS_NAME,
        )}
        style={{
          background: `linear-gradient(to right, transparent, ${opaqueColor})`,
          touchAction: 'none',
        }}
        onKeyDown={handleKeyDown}
        {...pointer}
      >
        <div
          className={COLOR_SLIDER_THUMB_CLASS_NAME}
          style={{
            left: `clamp(7px, ${value * COLOR_PERCENT_SCALE}%, calc(100% - 7px))`,
          }}
        />
      </div>
    </div>
  );
}
