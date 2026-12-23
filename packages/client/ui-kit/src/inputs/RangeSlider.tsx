import type { ComponentPropsWithoutRef, CSSProperties, JSX } from 'react';
import { cn } from '../utils/cn';

interface RangeSliderProps extends Omit<
  ComponentPropsWithoutRef<'input'>,
  'type' | 'value' | 'min' | 'max' | 'onChange'
> {
  value: number;
  min: number;
  max: number;
  onChange(value: number): void;
}

/**
 * A value picked along a line: a raised knob on a sunken track, black up to the knob.
 * The browser's own range input, so the keyboard and a screen reader drive it as one.
 */
export function RangeSlider({
  value,
  min,
  max,
  onChange,
  className,
  style,
  ...props
}: RangeSliderProps): JSX.Element {
  const share = max > min ? (value - min) / (max - min) : 0;
  const filled: CSSProperties & Record<'--range-filled', string> = {
    ...style,
    '--range-filled': `${Math.min(1, Math.max(0, share)) * 100}%`,
  };
  return (
    <input
      {...props}
      type='range'
      min={min}
      max={max}
      value={value}
      onChange={(event) => onChange(Number(event.currentTarget.value))}
      style={filled}
      className={cn('range-slider', className)}
    />
  );
}
