import { useId } from 'react';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { useCanvasAccessibility } from '@/features/editor/core/hooks';
import { Properties } from '../index';

const ACCESSIBLE_NAME = 'Adapt canvas for screen readers';

export function CanvasAccessibilityPreference() {
  const inputId = useId();
  const { enabled, setEnabled } = useCanvasAccessibility();

  return (
    <div className='flex items-center justify-between gap-3'>
      <Properties.Label htmlFor={inputId} className='cursor-pointer'>
        {ACCESSIBLE_NAME}
      </Properties.Label>
      <Toggle id={inputId} checked={enabled} onChange={setEnabled} />
    </div>
  );
}
