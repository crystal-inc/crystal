import type { WorkspaceJournal } from './types';
import type { WorkspaceStorageNamespace } from './WorkspaceStorageNamespace';
import { JournalPersistence } from './JournalPersistence';
export function createJournalWorkspaceStorage(
  input: Omit<WorkspaceStorageNamespace, 'forDocument'> & {
    journal: WorkspaceJournal;
  },
): WorkspaceStorageNamespace {
  return {
    libraryId: input.libraryId,
    forDocument(workspaceId, openingUpdateLimit) {
      return {
        poolKey: JSON.stringify(['library', input.libraryId, workspaceId]),
        create: (_name, doc) =>
          new JournalPersistence(
            input.journal,
            workspaceId,
            doc,
            openingUpdateLimit,
          ),
      };
    },
    reserve: (id, attempt) => input.reserve(id, attempt),
    inspect: (reservation) => input.inspect(reservation),
    restartReserved: (reservation) => input.restartReserved(reservation),
    markPopulated: (reservation) => input.markPopulated(reservation),
    markPublished: (reservation) => input.markPublished(reservation),
    releaseOwned: (reservation) => input.releaseOwned(reservation),
  };
}
