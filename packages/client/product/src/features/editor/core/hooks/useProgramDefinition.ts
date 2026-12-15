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
 * the reference, and therefore the consumer, untouched. A document awaiting
 * authority has no registry yet (the getter throws); the store attaches once
 * the same document finishes hydrating, unless it was unsubscribed first.
 */
function createProgramDefinitionStore(
  doc: WorkspaceDoc,
  id: string,
): ProgramDefinitionStore {
  let snapshot: ProgramDefinition | null = null;
  const attach = (listener: () => void): (() => void) => {
    const programs = doc.programs;
    snapshot = programs.get(id) ?? null;
    return programs.subscribe((changedIds) => {
      if (!changedIds.includes(id)) return;
      snapshot = programs.get(id) ?? null;
      listener();
    });
  };
  if (!doc.isAwaitingAuthority()) snapshot = doc.programs.get(id) ?? null;
  return {
    subscribe(listener) {
      if (!doc.isAwaitingAuthority()) return attach(listener);
      let active = true;
      let detach: (() => void) | null = null;
      void doc.whenHydrated().then(() => {
        if (!active) return;
        detach = attach(listener);
        listener();
      });
      return () => {
        active = false;
        detach?.();
      };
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

const AWAITING_VERSION = -1;

function createProgramRegistryVersionStore(doc: WorkspaceDoc) {
  return {
    subscribe(listener: () => void): () => void {
      if (!doc.isAwaitingAuthority()) return doc.programs.subscribe(listener);
      let detach: (() => void) | null = null;
      let active = true;
      doc.whenHydrated().then(() => {
        if (!active) return;
        detach = doc.programs.subscribe(listener);
        listener();
      });
      return () => {
        active = false;
        detach?.();
      };
    },
    getSnapshot: () =>
      doc.isAwaitingAuthority() ? AWAITING_VERSION : doc.programs.version,
  };
}

/** Moves with every change to the open document's program definitions. */
export function useProgramRegistryVersion(): number {
  const doc = useWorkspaceDoc();
  const store = useMemo(() => createProgramRegistryVersionStore(doc), [doc]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
