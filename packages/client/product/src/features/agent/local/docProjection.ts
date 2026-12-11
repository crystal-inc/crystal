import { CrystalProjection } from '@repo/crystal-format';
import type { WorkspaceDoc } from '@repo/workspace';

interface Entry {
  projection: CrystalProjection;
  refs: number;
}

/**
 * One live projection per open document, shared by every holder. Owner: the document (weak key);
 * the last `release` destroys the projection and drops the entry.
 */
const entries = new WeakMap<WorkspaceDoc, Entry>();

export function acquireProjection(doc: WorkspaceDoc): {
  projection: CrystalProjection;
  release(): void;
} {
  let entry = entries.get(doc);
  if (!entry) {
    entry = { projection: CrystalProjection.attach(doc), refs: 0 };
    entries.set(doc, entry);
  }
  entry.refs += 1;
  const held = entry;
  let released = false;
  return {
    projection: held.projection,
    release() {
      if (released) return;
      released = true;
      held.refs -= 1;
      if (held.refs === 0 && entries.get(doc) === held) {
        entries.delete(doc);
        held.projection.destroy();
      }
    },
  };
}
