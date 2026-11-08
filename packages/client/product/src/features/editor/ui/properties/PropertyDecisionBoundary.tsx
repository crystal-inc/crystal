import type { ReactNode } from 'react';
import type { PanelPropertyAvailability } from './propertyPanelRegistry';

const REASON_LABEL = {
  unsupported: 'Not available for this selection',
  'restricted-by-instance': 'Controlled by the main component',
  locked: 'Unlock the selection to edit this property',
  'read-only': 'This document is read-only',
  'mixed-selection': 'Not editable for the entire selection',
} as const;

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
  const reason = disabled
    ? REASON_LABEL[availability.decision.reason]
    : undefined;
  return (
    <fieldset
      disabled={disabled}
      aria-disabled={disabled || undefined}
      title={reason}
      // `contents` keeps the controls in their grid, but a box-less element
      // paints nothing — so its own opacity dims nothing. The disabled look is
      // drawn on the controls it holds.
      className='contents [&:disabled>*]:cursor-not-allowed [&:disabled>*]:opacity-50'
    >
      {children}
    </fieldset>
  );
}
