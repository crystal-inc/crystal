import type { ReactNode } from 'react';
import type { BindingTarget, TokenValue } from '@repo/engine/tokens';
import { FieldTokenOverlays } from './FieldTokenOverlays';
import { TokenLabelSlot } from './TokenLabelSlot';
import { useFieldTokenBinding } from './useFieldTokenBinding';

interface StandaloneTokenSlotProps {
  readonly nodeId: string | undefined;
  readonly target: BindingTarget;
  readonly fieldLabel: string;
  readonly idle: ReactNode;
  readonly currentValue: TokenValue | null;
  readonly className?: string;
}

/**
 * A binding slot for a select or toggle group: the slot and its picker. It is
 * a tab stop, because unlike a text field's label slot there is no field to
 * type `{` into — the slot is the only keyboard route to binding.
 */
export function StandaloneTokenSlot({
  nodeId,
  target,
  fieldLabel,
  idle,
  currentValue,
  className,
}: StandaloneTokenSlotProps) {
  const field = useFieldTokenBinding({ nodeId, target, currentValue });
  if (!nodeId) return <>{idle}</>;
  return (
    <>
      <TokenLabelSlot
        binding={field}
        triggerRef={field.triggerRef}
        fieldLabel={fieldLabel}
        idle={idle}
        focusable
        className={className}
      />
      <FieldTokenOverlays
        binding={field}
        accepts={{ kind: 'binding', target }}
        sceneTarget={{ kind: 'node', nodeId }}
        currentSource={field.binding?.source}
        onSourceCommit={field.setSource}
      />
    </>
  );
}
