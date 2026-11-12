import { useMemo, useSyncExternalStore } from 'react';
import type { ProgramDefinition } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';

interface ProgramDefinitionStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ProgramDefinition | null;
}

const EMPTY_STORE: ProgramDefinitionStore = {
  subscribe: () => () => {},
  getSnapshot: () => null,
};

/**
 * One program's snapshot, cached per (doc, id). It is replaced only when the
 * registry reports this id as changed, so every other upsert or remove leaves
 * the reference — and therefore the consumer — untouched.
 */
function createProgramDefinitionStore(
  doc: WorkspaceDoc,
  id: string,
): ProgramDefinitionStore {
  // A document awaiting authority has no registry yet (the getter throws).
  if (doc.isAwaitingAuthority()) return EMPTY_STORE;
  const programs = doc.programs;
  let snapshot: ProgramDefinition | null = programs.get(id) ?? null;
  return {
    subscribe(listener) {
      return programs.subscribe((changedIds) => {
        if (!changedIds.includes(id)) return;
        snapshot = programs.get(id) ?? null;
        listener();
      });
    },
    getSnapshot: () => snapshot,
  };
}

/** The open document's definition of one program, or `null` when absent. */
export function useProgramDefinition(
  programId: string | null,
): ProgramDefinition | null {
  const doc = useWorkspaceDoc();
  const store = useMemo(
    () =>
      programId === null
        ? EMPTY_STORE
        : createProgramDefinitionStore(doc, programId),
    [doc, programId],
  );
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
