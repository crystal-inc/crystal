import { useId } from 'react';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { useCanvasAccessibility } from '@/features/editor/core/hooks';

const ACCESSIBLE_NAME = 'Adapt canvas for screen readers';

export function CanvasAccessibilityPreference() {
  const inputId = useId();
  const { enabled, setEnabled } = useCanvasAccessibility();

  return (
    <div className="flex items-center justify-between gap-3 text-section-label text-foreground-secondary">
      <label htmlFor={inputId}>{ACCESSIBLE_NAME}</label>
      <Toggle id={inputId} checked={enabled} onChange={setEnabled} />
    </div>
  );
}
