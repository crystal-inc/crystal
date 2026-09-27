import type { WorkspaceDoc } from '@repo/workspace';
import { isAgentOrigin } from '@/features/editor/core/workspace/agentOrigins';

const ofRun = (runId: string) => (origin: unknown) =>
  isAgentOrigin(origin) && origin.runId === runId;

/**
 * Undo the run's entries while they sit on top of the undo stack; stop at the
 * first entry that is not the run's, so an edit the user made on top of the
 * run is never undone with it. `remaining` counts the run's entries left below.
 */
export async function undoRun(
  doc: WorkspaceDoc,
  runId: string,
): Promise<{ undone: number; remaining: number }> {
  const undone = await doc.undo.undoWhile(ofRun(runId));
  return { undone, remaining: countRunUndoEntries(doc, runId) };
}

/** How many of the run's steps are on the document's undo stack. */
export function countRunUndoEntries(doc: WorkspaceDoc, runId: string): number {
  return doc.undo.countUndoEntries(ofRun(runId));
}
