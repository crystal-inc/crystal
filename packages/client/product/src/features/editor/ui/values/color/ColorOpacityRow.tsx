import type { ReactNode } from 'react';

/** Color and its alpha readout occupy separate adjacent input surfaces. */
export function ColorOpacityRow({
  color,
  opacity,
}: {
  readonly color: ReactNode;
  readonly opacity: ReactNode;
}) {
  return (
    <div className='flex min-w-0 gap-1'>
      {color}
      {opacity}
    </div>
  );
}
