import type { OperationResult } from '@repo/workspace/operations';
import {
  createBehaviorEntry,
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  type BehaviorKind,
} from '@repo/engine/nodes';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { withBehaviorEntryAdded } from './behaviorEntryList';
import {
  behaviorEditFailure,
  commitBehaviorEntries,
} from './commitBehaviorEntries';

/**
 * Add one empty, enabled entry (`custom` unless a kind is given) at the end of
 * a node's behavior, as one `Edit behavior` undo step.
 */
export function addBehaviorEntry(
  input: { nodeId: string; kind?: BehaviorKind },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ entryId: string }>> {
  return commitBehaviorEntries(input.nodeId, context, (entries) => {
    const entry = createBehaviorEntry({ kind: input.kind ?? 'custom' });
    const next = withBehaviorEntryAdded(entries, entry);
    return next
      ? { ok: true, entries: next, data: { entryId: entry.id } }
      : behaviorEditFailure(
          'behavior-limit',
          `Not added: a layer holds at most ${MAX_BEHAVIOR_ENTRIES_PER_NODE} behaviors.`,
        );
  });
}
