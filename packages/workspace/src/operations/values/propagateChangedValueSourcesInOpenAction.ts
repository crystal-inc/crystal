import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import { createWorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import type { PropertySourceResult } from '@repo/engine/tokens';
import {
  propagateChangedValueSources,
  type ValueSourcePropagationOptions,
  type ValueSourceResolutionSnapshot,
} from './propagateValueSources';

/**
 * Re-resolves every Property-source consumer whose Token dependency state changed
 * since `before`, for a writer that holds an open `doc.atomic` action but no
 * `WorkspaceActionRunner` action — a `.crystal` patch (agent, MCP, import).
 *
 * Writing a node's Theme override, a Token value or the Token Themes changes what
 * its bound properties resolve to; the UI's own operations re-materialize them in
 * the same action, and a patch must too, or the stored values keep showing the
 * previous Theme. Call it inside the caller's atomic so the writes land in the
 * same undo step; the mutation context it opens lives only for this call.
 */
export function propagateChangedValueSourcesInOpenAction(
  doc: WorkspaceDoc,
  before: ValueSourceResolutionSnapshot,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  const scope = createWorkspaceMutationContext(doc);
  try {
    return propagateChangedValueSources(doc, scope.context, before, options);
  } finally {
    scope.close();
  }
}
