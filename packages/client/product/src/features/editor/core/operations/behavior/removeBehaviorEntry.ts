import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { withBehaviorEntryRemoved } from './behaviorEntryList';
import {
  behaviorEditFailure,
  commitBehaviorEntries,
} from './commitBehaviorEntries';

/** Remove one entry, addressed by its id, as one `Edit behavior` undo step. */
export function removeBehaviorEntry(
  input: { nodeId: string; entryId: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<void>> {
  return commitBehaviorEntries<void>(input.nodeId, context, (entries) =>
    entries.some((entry) => entry.id === input.entryId)
      ? {
          ok: true,
          entries: withBehaviorEntryRemoved(entries, input.entryId),
          data: undefined,
        }
      : behaviorEditFailure(
          'missing-entry',
          'Not saved: the behavior no longer exists.',
        ),
  );
}
