import type { ReactNode, Ref } from 'react';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { LabelSlotButton } from '@repo/ui-kit/inputs/LabelSlotButton';
import type { FieldTokenBinding } from './useFieldTokenBinding';

interface TokenLabelSlotProps {
  readonly binding: FieldTokenBinding;
  /** The binding's `triggerRef`: where its create editor returns focus. */
  readonly triggerRef: Ref<HTMLButtonElement>;
  /** The property's name, as the readout `Token binding: <field>` says it. */
  readonly fieldLabel: string;
  /** What the slot shows at rest: the field's label, or a muted glyph. */
  readonly idle: ReactNode;
  /** A tab stop of its own — only where the slot is the field's keyboard route. */
  readonly focusable?: boolean;
  readonly className?: string;
}

/** A field's label slot as its binding control, for fields outside `Input`. */
export function TokenLabelSlot({
  binding,
  triggerRef,
  fieldLabel,
  idle,
  focusable,
  className,
}: TokenLabelSlotProps) {
  const bound = binding.boundPath;
  return (
    <LabelSlotButton
      ref={triggerRef}
      ariaLabel={`Token binding: ${fieldLabel}`}
      value={bound ?? 'unbound'}
      idle={idle}
      active={<SelectPoint3d aria-hidden='true' size={12} strokeWidth={1.5} />}
      pinned={bound !== null}
      focusable={focusable}
      title={
        bound === null ? 'Bind token' : binding.fromComposite ? `From style ${bound}` : bound
      }
      className={className}
      onClick={(event) => binding.openPicker(event.currentTarget.getBoundingClientRect())}
    />
  );
}
