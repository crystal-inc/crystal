import type { ReactNode } from 'react';
import type { ConstraintValue } from '@repo/engine/nodes';
import { ConstraintsMiniIcon } from './icons/ConstraintsMiniIcon';
import { PanelToggleButton } from '../components/PanelToggleButton';

/** Reveal the existing constraints editor without keeping its controls in the main inspector. */
export function ConstraintsToggleButton({
  open,
  onToggle,
  horizontal,
  vertical,
}: {
  open: boolean;
  onToggle: () => void;
  horizontal: ConstraintValue | undefined;
  vertical: ConstraintValue | undefined;
}): ReactNode {
  return (
    <PanelToggleButton
      onClick={onToggle}
      label='Toggle constraints'
      active={open}
      icon={
        <ConstraintsMiniIcon
          horizontal={horizontal}
          vertical={vertical}
          size={14}
        />
      }
    />
  );
}
