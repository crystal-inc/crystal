import { useProductCapability } from '@/features/product-access/useProductAccess';
import { useId } from 'react';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';

/** Measurement flag: the edit-endpoint propagation shape stays off in the product until the numbers are in. */
export function AutocompleteTab() {
  const id = useId();
  const { autocompletePropagation, setAutocompletePropagation } =
    useCanvasPreferences();
  const available = useProductCapability('crystal-ai');
  if (!available) return null;

  return (
    <div className='flex items-center justify-between gap-3 p-3 text-section-label'>
      <label htmlFor={id}>Propagation (edit endpoint)</label>
      <Toggle
        id={id}
        checked={autocompletePropagation}
        onChange={setAutocompletePropagation}
      />
    </div>
  );
}
