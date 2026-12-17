import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { isPrototypeScreen } from '@/features/editor/core/prototype/prototypeTypes';
import { listPrototypeFlows } from '@/features/editor/core/prototype/prototypeFlow';
import { nextPrototypeFlowName } from './nextPrototypeFlowName';
import {
  commitPrototype,
  PROTOTYPE_LABEL,
  prototypeEditFailure,
} from './commitPrototype';

/**
 * Make a screen start a new flow named after the page's next free `Flow N`,
 * read in the same commit that writes it. A screen already starting a flow
 * keeps its name. One `Set flow start` undo step; answers the flow's name.
 */
export function startPrototypeFlow(
  input: { nodeId: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ name: string }>> {
  return commitPrototype(
    PROTOTYPE_LABEL.setFlowStart,
    input.nodeId,
    context,
    ({ node, graph, flowStart }) => {
      if (!isPrototypeScreen(node)) {
        return prototypeEditFailure(
          'not-a-screen',
          'Not saved: only a top-level frame can start a flow.',
        );
      }
      if (flowStart) return { ok: true, data: { name: flowStart.name } };
      const name = nextPrototypeFlowName(
        listPrototypeFlows(graph).map((flow) => flow.name),
      );
      return { ok: true, flowStart: { name }, data: { name } };
    },
  );
}
