import type { ReactNode } from 'react';
import { Tooltip } from '@repo/ui-kit/overlays';
import type { PanelPropertyAvailability } from './propertyPanelRegistry';

const REASON_LABEL = {
  unsupported: 'Not available for this selection',
  'restricted-by-instance': 'Controlled by the main component',
  locked: 'Unlock the selection to edit this property',
  'read-only': 'This document is read-only',
  'mixed-selection': 'Not editable for the entire selection',
} as const;

function getFieldsetAnchor(fieldset: Element, event?: Event): Element | null {
  // The disabled fieldset is display:contents, so position the reason by the
  // rendered control under the pointer instead of the fieldset's empty box.
  const target =
    event instanceof MouseEvent
      ? fieldset.ownerDocument.elementFromPoint?.(event.clientX, event.clientY)
      : null;
  if (target && target !== fieldset && fieldset.contains(target)) {
    const control = target.closest('button, input, textarea, select');
    return control && fieldset.contains(control) ? control : target;
  }
  return fieldset.firstElementChild;
}

/**
 * One generic projection from an Engine edit decision to native UI state.
 * Unsupported controls are absent; supported restrictions stay visible and
 * native descendants become non-interactive as one accessible fieldset.
 */
export function PropertyDecisionBoundary({
  availability,
  children,
}: {
  availability: PanelPropertyAvailability;
  children: ReactNode;
}) {
  if (!availability.supported) return null;
  const disabled = !availability.decision.enabled;
  const reason = disabled ? REASON_LABEL[availability.decision.reason] : '';
  return (
    <Tooltip description={reason} getAnchor={getFieldsetAnchor} size='compact'>
      <fieldset
        disabled={disabled}
        aria-disabled={disabled || undefined}
        data-tooltip-suppress-descendants={disabled ? '' : undefined}
        // `contents` keeps the controls in their grid, but a box-less element
        // paints nothing — so its own opacity dims nothing. The disabled look is
        // drawn on the controls it holds.
        className='contents [&:disabled>*]:cursor-not-allowed [&:disabled>*]:opacity-50'
      >
        {children}
      </fieldset>
    </Tooltip>
  );
}
