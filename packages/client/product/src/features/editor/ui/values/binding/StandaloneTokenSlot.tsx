import type { BindingTarget, TokenValue } from '@repo/engine/tokens';
import { FieldTokenOverlays } from './FieldTokenOverlays';
import {
  FieldTokenTrigger,
  type FieldTokenTriggerPlacement,
  type FieldTokenTriggerSurface,
} from './FieldTokenTrigger';
import { useFieldTokenBinding } from './useFieldTokenBinding';

interface StandaloneTokenSlotProps {
  readonly nodeId: string | undefined;
  readonly target: BindingTarget;
  readonly fieldLabel: string;
  readonly currentValue: TokenValue | null;
  readonly placement: FieldTokenTriggerPlacement;
  readonly surface?: FieldTokenTriggerSurface;
  readonly className?: string;
}

/**
 * The Token trigger and picker for a select or toggle group. There is no pill
 * and no field to type `{` into, so the trigger stays shown (pinned) while the
 * Property is bound and is a tab stop throughout; unbound, it is revealed by
 * hovering the enclosing `group/field`.
 */
export function StandaloneTokenSlot({
  nodeId,
  target,
  fieldLabel,
  currentValue,
  placement,
  surface,
  className,
}: StandaloneTokenSlotProps) {
  const field = useFieldTokenBinding({ nodeId, target, currentValue });
  if (!nodeId) return null;
  return (
    <>
      <FieldTokenTrigger
        binding={field}
        triggerRef={field.triggerRef}
        fieldLabel={fieldLabel}
        pinned={field.boundPath !== null}
        placement={placement}
        surface={surface}
        className={className}
      />
      <FieldTokenOverlays
        binding={field}
        accepts={{ kind: 'binding', target }}
        sceneTarget={{ kind: 'node', nodeId }}
      />
    </>
  );
}
