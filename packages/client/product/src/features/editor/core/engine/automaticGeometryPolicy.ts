import { getCurrentCanvasEngine } from './currentCanvasEngine';
import { getCurrentDoc } from './currentDoc';

const suspensions = new Map<string, Set<symbol>>();

/** Only background geometry persistence is suspended; user edits remain writable. */
export function canCommitAutomaticGeometry(documentId: string): boolean {
  return !suspensions.has(documentId);
}

/** Application-owned lease, independent of canvas views or transport connections. */
export function suspendAutomaticGeometry(documentId: string): () => void {
  const owners = suspensions.get(documentId) ?? new Set<symbol>();
  const owner = Symbol(documentId);
  owners.add(owner);
  suspensions.set(documentId, owners);
  return () => {
    if (!owners.delete(owner) || owners.size > 0) return;
    suspensions.delete(documentId);
    // No graph mutation accompanies release. Wake the engine so its deferred
    // geometry pass runs even if the document version is unchanged.
    if (getCurrentDoc()?.id === documentId) {
      getCurrentCanvasEngine()?.resync();
    }
  };
}
