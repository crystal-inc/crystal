import type { WorkspaceDoc } from '@repo/workspace';
import { ySyncPluginKey } from 'y-prosemirror';

// A canonical document owns PM's tracked origin until its final mounted view
// releases it. Same-document views must not revoke one another's typing history.
const holders = new WeakMap<WorkspaceDoc, number>();
export function acquireTextHistoryOrigin(doc: WorkspaceDoc): () => void {
  const count = holders.get(doc) ?? 0;
  if (count === 0) doc.undo.addTrackedOrigin(ySyncPluginKey);
  holders.set(doc, count + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (holders.get(doc) ?? 1) - 1;
    if (remaining > 0) holders.set(doc, remaining);
    else {
      holders.delete(doc);
      doc.undo.removeTrackedOrigin(ySyncPluginKey);
    }
  };
}
