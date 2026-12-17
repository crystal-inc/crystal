import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { withPrototypeInteractionRemoved } from './prototypeInteractionList';
import {
  commitPrototype,
  PROTOTYPE_LABEL,
  prototypeEditFailure,
} from './commitPrototype';

/** Remove one interaction, addressed by its id, as one `Remove interaction` undo step. */
export function removePrototypeInteraction(
  input: { nodeId: string; interactionId: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<void>> {
  return commitPrototype<void>(
    PROTOTYPE_LABEL.removeInteraction,
    input.nodeId,
    context,
    ({ interactions }) =>
      interactions.some(({ id }) => id === input.interactionId)
        ? {
            ok: true,
            interactions: withPrototypeInteractionRemoved(
              interactions,
              input.interactionId,
            ),
            data: undefined,
          }
        : prototypeEditFailure(
            'missing-interaction',
            'Not saved: the interaction no longer exists.',
          ),
  );
}
