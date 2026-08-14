import { ContextMenu } from '@repo/ui-kit/overlays';
import { useInstanceMenu } from '../context/InstanceMenuContext';

/**
 * "Reset instance" — put back everything this instance says differently.
 *
 * Greyed rather than hidden when there is nothing to reset: the row is a
 * standing statement about the instance, and a menu that changes shape between
 * two instances reads as a feature that comes and goes.
 */
export function ResetAllItem() {
  const { actions, meta } = useInstanceMenu();
  return (
    <ContextMenu.Item onSelect={actions.resetAll} disabled={!meta.hasOverrides}>
      {meta.resetLabel}
    </ContextMenu.Item>
  );
}
