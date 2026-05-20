/**
 * Returns a labeled atomic runner for multi-selection edits.
 *
 * Sections that mutate the scene graph as part of a single user action
 * (align, distribute, paste, …) call this once to wrap the entire batch
 * in `doc.atomic(label, fn)` — yielding one undo entry regardless
 * of how many nodes the action touched.
 *
 * Sync writes work as-is; the unawaited Promise is reported via `.catch`
 * so a thrown error surfaces in the console instead of bubbling.
 */

import { useCallback } from 'react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

export function useEditSelection(): (label: string, fn: () => void) => void {
  const doc = useWorkspaceDoc();
  return useCallback(
    (label, fn) => {
      doc.atomic(label, fn).catch((e: unknown) => console.error(`${label} failed:`, e));
    },
    [doc],
  );
}
