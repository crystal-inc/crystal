import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import {
  withBehaviorEntryUpdated,
  type BehaviorEntryPatch,
} from './behaviorEntryList';
import {
  behaviorEditFailure,
  commitBehaviorEntries,
} from './commitBehaviorEntries';

/** Change fields of one entry, addressed by its id, as one `Edit behavior` undo step. */
export function updateBehaviorEntry(
  input: { nodeId: string; entryId: string; patch: BehaviorEntryPatch },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<void>> {
  return commitBehaviorEntries<void>(input.nodeId, context, (entries) => {
    if (!entries.some((entry) => entry.id === input.entryId)) {
      return behaviorEditFailure(
        'missing-entry',
        `Behavior ${input.entryId} not found`,
      );
    }
    const next = withBehaviorEntryUpdated(entries, input.entryId, input.patch);
    return next
      ? { ok: true, entries: next, data: undefined }
      : behaviorEditFailure(
          'invalid-behavior-entry',
          'The behavior change is not valid',
        );
  });
}
