import type { OperationResult } from '@repo/workspace/operations';
import { MAX_PROTOTYPE_FLOW_NAME_LENGTH } from '@repo/engine/nodes';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { prototypeFlowStart } from './prototypeInteractionList';
import { isPrototypeScreen } from '@/features/editor/core/prototype/prototypeTypes';
import {
  commitPrototype,
  PROTOTYPE_LABEL,
  prototypeEditFailure,
} from './commitPrototype';

/**
 * Make a screen (a top-level frame) the start of a flow named `name`, or
 * rename the flow it already starts. One `Set flow start` undo step.
 */
export function setPrototypeFlowStart(
  input: { nodeId: string; name: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<void>> {
  return commitPrototype<void>(
    PROTOTYPE_LABEL.setFlowStart,
    input.nodeId,
    context,
    ({ node }) => {
      if (!isPrototypeScreen(node)) {
        return prototypeEditFailure(
          'not-a-screen',
          'Not saved: only a top-level frame can start a flow.',
        );
      }
      const flowStart = prototypeFlowStart(input.name);
      return flowStart
        ? { ok: true, flowStart, data: undefined }
        : prototypeEditFailure(
            'invalid-name',
            `Not saved: a flow name holds 1 to ${MAX_PROTOTYPE_FLOW_NAME_LENGTH} characters.`,
          );
    },
  );
}

/** Stop a screen starting a flow. One `Remove flow start` undo step. */
export function clearPrototypeFlowStart(
  input: { nodeId: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<void>> {
  return commitPrototype<void>(
    PROTOTYPE_LABEL.clearFlowStart,
    input.nodeId,
    context,
    () => ({ ok: true, flowStart: null, data: undefined }),
  );
}
