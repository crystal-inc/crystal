import { removeNodesPreservingComponentInstances as removeEngineNodes } from '@repo/engine/operations';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../mutations';

export interface RemoveNodesPreservingComponentInstancesInput {
  readonly pageId: string;
  readonly nodeIds: readonly string[];
}

/** Apply one page-qualified source deletion through the current Workspace action. */
export function removeNodesPreservingComponentInstances(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: RemoveNodesPreservingComponentInstancesInput,
): void {
  removeEngineNodes({
    pageId: input.pageId,
    scenes: mutation,
    components: doc.componentIndex,
    nodeIds: input.nodeIds,
  });
}
