import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { withBehaviorEntryRemoved } from './behaviorEntryList';
import {
  behaviorEntryWarning,
  type BehaviorWarning,
} from './collectAggregatedBehavior';
import {
  behaviorEditFailure,
  commitBehaviorEntries,
} from './commitBehaviorEntries';

/** Remove one entry, addressed by its id, as one `Edit behavior` undo step. */
export function removeBehaviorEntry(
  input: { nodeId: string; entryId: string; expectedWarning?: BehaviorWarning },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<void>> {
  return commitBehaviorEntries<void>(
    input.nodeId,
    context,
    (entries, _, graph) => {
      const entry = entries.find((candidate) => candidate.id === input.entryId);
      if (!entry) {
        return behaviorEditFailure(
          'missing-entry',
          'Not saved: the behavior no longer exists.',
        );
      }
      if (input.expectedWarning) {
        const current = behaviorEntryWarning(entry, graph);
        if (current?.frameId !== input.expectedWarning.frameId) {
          return behaviorEditFailure(
            'changed-warning',
            'This behavior no longer has the displayed warning.',
          );
        }
      }
      return {
        ok: true,
        entries: withBehaviorEntryRemoved(entries, entry.id),
        data: undefined,
      };
    },
  );
}
