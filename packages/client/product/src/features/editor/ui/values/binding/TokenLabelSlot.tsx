import type { ReactNode } from 'react';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { LabelSlotButton } from '@repo/ui-kit/inputs/LabelSlotButton';
import type { FieldTokenBinding } from './useFieldTokenBinding';

interface TokenLabelSlotProps {
  readonly binding: FieldTokenBinding;
  /** The property's name, as the readout `Token binding: <field>` says it. */
  readonly fieldLabel: string;
  /** What the slot shows at rest: the field's label, or a muted glyph. */
  readonly idle: ReactNode;
  readonly className?: string;
}

/** A field's label slot as its binding control, for fields outside `Input`. */
export function TokenLabelSlot({ binding, fieldLabel, idle, className }: TokenLabelSlotProps) {
  const bound = binding.boundPath;
  return (
    <LabelSlotButton
      ariaLabel={`Token binding: ${fieldLabel}`}
      value={bound ?? 'unbound'}
      idle={idle}
      active={<SelectPoint3d aria-hidden='true' size={12} strokeWidth={1.5} />}
      pinned={bound !== null}
      title={
        bound === null ? 'Bind token' : binding.fromComposite ? `From style ${bound}` : bound
      }
      className={className}
      onClick={(event) => binding.openPicker(event.currentTarget.getBoundingClientRect())}
    />
  );
}
