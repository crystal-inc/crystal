import type { OperationResult } from '@repo/workspace/operations';
import { MAX_PROTOTYPE_INTERACTIONS_PER_NODE } from '@repo/engine/nodes';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import {
  createDefaultInteraction,
  withPrototypeInteractionAdded,
} from './prototypeInteractionList';
import {
  commitPrototype,
  PROTOTYPE_LABEL,
  prototypeEditFailure,
} from './commitPrototype';

/**
 * Append one click interaction to a layer: navigating to `frameId` when given,
 * else going back. One `Add interaction` undo step.
 */
export function addPrototypeInteraction(
  input: { nodeId: string; frameId: string | null },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ interactionId: string }>> {
  return commitPrototype(
    PROTOTYPE_LABEL.addInteraction,
    input.nodeId,
    context,
    ({ interactions }) => {
      const interaction = createDefaultInteraction(input.frameId);
      const next = withPrototypeInteractionAdded(interactions, interaction);
      return next
        ? {
            ok: true,
            interactions: next,
            data: { interactionId: interaction.id },
          }
        : prototypeEditFailure(
            'interaction-limit',
            `Not added: a layer holds at most ${MAX_PROTOTYPE_INTERACTIONS_PER_NODE} interactions.`,
          );
    },
  );
}
