import { useProductCapability } from '@/features/product-access/useProductAccess';
import { useId } from 'react';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';

const ACCESSIBLE_NAME = 'Canvas autocomplete';

/** Per-user: suggestions appear as ghosts after an edit; Tab accepts, Escape dismisses. */
export function CanvasAutocompletePreference() {
  const inputId = useId();
  const { autocomplete, setAutocomplete } = useCanvasPreferences();

  const available = useProductCapability('crystal-ai');
  if (!available) return null;

  return (
    <div className='flex items-center justify-between gap-3 text-section-label text-foreground-secondary'>
      <label htmlFor={inputId}>{ACCESSIBLE_NAME}</label>
      <Toggle
        id={inputId}
        checked={autocomplete === 'on'}
        onChange={(checked) => setAutocomplete(checked ? 'on' : 'off')}
      />
    </div>
  );
}
