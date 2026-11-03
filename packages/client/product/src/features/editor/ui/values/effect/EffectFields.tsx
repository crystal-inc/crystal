import type { ReactNode } from 'react';
import type { EffectType } from '@repo/paint';
import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';

export type EffectFieldKey =
  | 'color'
  | 'offsetX'
  | 'offsetY'
  | 'radius'
  | 'spread';

/** The shared field layout; callers supply scene-bound or token-source controls. */
export function EffectFields({
  type,
  renderField,
}: {
  readonly type: EffectType;
  readonly renderField: (field: EffectFieldKey) => ReactNode;
}) {
  if (type === 'blur' || type === 'backgroundBlur')
    return renderField('radius');
  return (
    <div className='flex flex-col gap-1.5'>
      {renderField('color')}
      <PropertyGrid className='gap-1.5'>
        {renderField('offsetX')}
        {renderField('offsetY')}
        {renderField('radius')}
        {renderField('spread')}
      </PropertyGrid>
    </div>
  );
}
