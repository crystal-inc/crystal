import type { ReactNode } from 'react';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';

/**
 * A colour and its opacity in one field: the colour from the left, the opacity
 * closing the row on the right. The row draws the surface, so both slots come
 * without one of their own.
 */
export function ColorOpacityRow({
  color,
  opacity,
}: {
  readonly color: ReactNode;
  readonly opacity: ReactNode;
}) {
  return (
    <InputRow className='min-w-0'>
      <div className='flex min-w-0 flex-1 items-center gap-1.5'>{color}</div>
      {opacity}
    </InputRow>
  );
}

/** The opacity slot's number field: no surface, its value against the end. */
export const ROW_OPACITY_INPUT = {
  variant: 'inline',
  valueAlign: 'end',
  className: 'w-10 shrink-0 gap-0 px-0',
} as const;
