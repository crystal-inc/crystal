import type { ReactNode } from 'react';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';

/** For the number field inside a `FieldWithEnd`, which draws the box around both. */
export const FIELD_WITH_END_INPUT = {
  variant: 'inline',
  className: 'min-w-0 px-0',
} as const;

/**
 * A field that ends in a control of its own: the menu of its modes, or the
 * toggle that splits it into more fields. The control takes no column beside
 * the field, so fields with one and without one are equally wide.
 */
export function FieldWithEnd({
  end,
  children,
}: {
  end: ReactNode;
  children: ReactNode;
}) {
  return (
    <InputRow className='min-w-0 gap-0 has-[[data-field-end]_[aria-pressed]]:pr-0.5'>
      <div className='min-w-0 flex-1'>{children}</div>
      {/* 20px buttons with 14px icons, 2px off the 24px field's edges. */}
      <div
        data-field-end=''
        className='flex shrink-0 items-center gap-0.5 [--panel-gutter:20px]'
      >
        {end}
      </div>
    </InputRow>
  );
}
