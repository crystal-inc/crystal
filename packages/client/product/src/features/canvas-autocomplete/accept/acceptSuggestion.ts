import {
  applyPatch,
  type ApplyRejection,
  type CrystalPatch,
} from '@repo/crystal-format';
import { AtomicError, type WorkspaceDoc } from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { AUTOCOMPLETE_ACTION_LABEL } from '../editHistory/editHistoryBuffer';
import type { Suggestion } from '../types';

export type AcceptOutcome =
  | {
      readonly kind: 'applied';
      readonly applied: number;
      readonly rejected: readonly ApplyRejection[];
      readonly createdIds: readonly string[];
    }
  | { readonly kind: 'stale' }
  | { readonly kind: 'rejected'; readonly rejected: readonly ApplyRejection[] };

interface AcceptInput {
  readonly doc: WorkspaceDoc;
  /** One or more suggestions built against the same revision (Shift+Tab accepts the visible queue). */
  readonly suggestions: readonly Suggestion[];
  readonly currentRevision: () => number;
}

/**
 * One labelled workspace action. `applyPatch` opens its own `atomic`, which is a reentrant
 * no-op inside the runner's, so undo, action observers and persistence see exactly one entry.
 * If the revision moved between the request and Tab, nothing is written and no entry appears:
 * the check runs inside the action, after any queued action has landed, and an action whose
 * body produced no tracked writes leaves no undo item.
 */
export async function acceptSuggestions(
  input: AcceptInput,
): Promise<AcceptOutcome> {
  const [first] = input.suggestions;
  if (!first) return { kind: 'rejected', rejected: [] };
  const rollback = new Error('Autocomplete patch rejected');
  let rejected: readonly ApplyRejection[] = [];
  try {
    return await runWorkspaceAction(
      input.doc,
      AUTOCOMPLETE_ACTION_LABEL,
      async (): Promise<AcceptOutcome> => {
        if (
          input.suggestions.some((s) => s.revision !== input.currentRevision())
        )
          return { kind: 'stale' };
        const patch: CrystalPatch = input.suggestions.flatMap(
          (s) => s.completion.patch,
        );
        const result = await applyPatch(input.doc, patch, {
          label: AUTOCOMPLETE_ACTION_LABEL,
          authority: { kind: 'user' },
        });
        if (result.rejected.length > 0 || result.applied !== patch.length) {
          rejected = result.rejected;
          throw rollback;
        }
        const graph = input.doc.getPage(first.pageId)?.sceneGraph;
        const createdIds = input.suggestions
          .flatMap((s) => s.completion.addedIds)
          .filter((id) => graph?.getNode(id) !== undefined);
        return {
          kind: 'applied',
          applied: result.applied,
          rejected: [],
          createdIds,
        };
      },
    );
  } catch (error) {
    if (
      error instanceof AtomicError &&
      error.cause === rollback &&
      error.rolledBack
    )
      return { kind: 'rejected', rejected };
    throw error;
  }
}
