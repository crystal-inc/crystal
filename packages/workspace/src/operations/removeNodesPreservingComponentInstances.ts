import { removeNodesPreservingComponentInstances as removeEngineNodes } from '@repo/engine/operations';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../mutations';
import { settleComponentSourceScope } from './values/componentSourceScope';
import type { ValueSourcePropagationOptions } from './values/propagateValueSources';

export interface RemoveNodesPreservingComponentInstancesInput {
  readonly pageId: string;
  readonly nodeIds: readonly string[];
}

/**
 * Apply one page-qualified source deletion through the current Workspace
 * action, and settle the layers whose source the removal's repairs changed.
 */
export function removeNodesPreservingComponentInstances(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: RemoveNodesPreservingComponentInstancesInput,
  options: ValueSourcePropagationOptions = {},
): void {
  const { sourceChangedNodes } = removeEngineNodes({
    pageId: input.pageId,
    scenes: mutation,
    components: doc.componentIndex,
    nodeIds: input.nodeIds,
  });
  // A repair can leave a layer unwritable (an override naming a removed
  // variant): that binding is diagnosed rather than refusing the removal.
  settleComponentSourceScope(doc, mutation, sourceChangedNodes, { ...options, unwritable: 'diagnose' });
}
