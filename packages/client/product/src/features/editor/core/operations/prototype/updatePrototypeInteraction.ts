import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import {
  withPrototypeInteractionUpdated,
  type PrototypeInteractionPatch,
} from './prototypeInteractionList';
import {
  commitPrototype,
  PROTOTYPE_LABEL,
  prototypeEditFailure,
} from './commitPrototype';

/** Replace the trigger and/or action of one interaction, as one `Edit interaction` undo step. */
export function updatePrototypeInteraction(
  input: {
    nodeId: string;
    interactionId: string;
    patch: PrototypeInteractionPatch;
  },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<void>> {
  return commitPrototype<void>(
    PROTOTYPE_LABEL.editInteraction,
    input.nodeId,
    context,
    ({ interactions }) => {
      const next = withPrototypeInteractionUpdated(
        interactions,
        input.interactionId,
        input.patch,
      );
      return next
        ? { ok: true, interactions: next, data: undefined }
        : prototypeEditFailure(
            'missing-interaction',
            'Not saved: the interaction no longer exists.',
          );
    },
  );
}
