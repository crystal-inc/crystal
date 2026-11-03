import type { ReactNode } from 'react';
import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';

export type TypographyFieldKey =
  | 'fontFamily'
  | 'fontWeight'
  | 'fontSize'
  | 'lineHeight'
  | 'letterSpacing';

/** One compact layout for scene-bound and authored typography controls. */
export function TypographyFields({
  fields,
}: {
  readonly fields: Record<TypographyFieldKey, ReactNode>;
}) {
  return (
    <div className='flex flex-col gap-1.5'>
      {fields.fontFamily}
      <PropertyGrid className='gap-1.5'>
        {fields.fontWeight}
        {fields.fontSize}
      </PropertyGrid>
      <PropertyGrid className='gap-1.5'>
        {fields.lineHeight}
        {fields.letterSpacing}
      </PropertyGrid>
    </div>
  );
}
